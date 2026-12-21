import { BrowserWindow, ipcMain, screen } from 'electron';
import * as path from 'node:path';

interface Invitation {
  id: string;
  title: string;
  avatar?: string;
  video: boolean;
  expiresAt: number;
}

function invitation(raw: unknown): Invitation | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { id, title, avatar, video, expiresAt } = raw as Partial<Invitation>;
  if (
    typeof id !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(id) ||
    typeof title !== 'string' ||
    typeof video !== 'boolean' ||
    typeof expiresAt !== 'number' ||
    !Number.isFinite(expiresAt)
  )
    return;
  return {
    id,
    video,
    expiresAt,
    title: title.trim().slice(0, 100) || 'PingPong',
    avatar:
      typeof avatar === 'string' &&
      /^\/users\/avatars\/[a-f0-9-]{36}$/i.test(avatar)
        ? avatar
        : undefined,
  };
}

export function incomingCalls(main: BrowserWindow, reveal: () => void) {
  let popup: BrowserWindow | undefined;
  let call: Invitation | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function hide() {
    const win = popup;
    popup = undefined;
    if (win && !win.isDestroyed()) win.destroy();
  }

  function clear() {
    call = undefined;
    clearTimeout(timer);
    hide();
    if (!main.isDestroyed()) main.flashFrame(false);
  }

  function show() {
    if (!call || call.expiresAt <= Date.now() || main.isFocused() || popup)
      return;
    const area = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    ).workArea;
    const width = Math.min(364, area.width - 24);
    const height = 192;
    const win = new BrowserWindow({
      width,
      height,
      x: area.x + area.width - width - 12,
      y: area.y + area.height - height - 12,
      title: 'PingPong',
      frame: false,
      resizable: false,
      skipTaskbar: true,
      show: false,
      alwaysOnTop: true,
      backgroundColor: '#102a30',
      webPreferences: {
        preload: path.join(__dirname, 'incoming-preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        partition: 'pingpong-incoming',
      },
    });
    popup = win;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    const fallback = () => {
      if (popup !== win) return;
      hide();
      reveal();
    };
    win.webContents.once('render-process-gone', fallback);
    win.webContents.once('preload-error', fallback);
    win.once('closed', () => {
      if (popup === win) popup = undefined;
    });
    void win
      .loadFile(path.join(__dirname, 'incoming.html'))
      .then(() => {
        if (popup !== win || !call || call.expiresAt <= Date.now()) return;
        win.webContents.send('call:display', call);
        win.showInactive();
      })
      .catch(fallback);
  }

  function respond(event: Electron.IpcMainEvent, action: unknown) {
    if (
      !popup ||
      event.sender !== popup.webContents ||
      event.senderFrame !== popup.webContents.mainFrame ||
      !call ||
      call.expiresAt <= Date.now() ||
      (action !== 'accept' && action !== 'reject')
    )
      return;
    const id = call.id;
    clear();
    main.webContents.send('pingpong:answer-call', id, action);
    if (action === 'accept') reveal();
  }
  ipcMain.on('call:respond', respond);
  main.on('focus', hide);
  main.on('blur', show);
  main.on('hide', show);
  main.webContents.on(
    'did-start-navigation',
    (_e, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) clear();
    },
  );
  main.webContents.on('render-process-gone', clear);
  main.once('closed', () => {
    ipcMain.removeListener('call:respond', respond);
    clear();
  });
  return {
    clear,
    ring(raw: unknown) {
      const next = invitation(raw);
      if (!next) {
        // Older web bundles only send the reveal event.
        if (raw === undefined) reveal();
        return;
      }
      if (next.expiresAt <= Date.now()) return;
      if (call?.id !== next.id) clear();
      call = next;
      clearTimeout(timer);
      timer = setTimeout(clear, Math.min(next.expiresAt - Date.now(), 120000));
      if (!main.isFocused()) main.flashFrame(true);
      if (popup) popup.webContents.send('call:display', call);
      else show();
    },
  };
}
