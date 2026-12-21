import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  session,
  shell,
  Tray,
} from 'electron';

const APP_ID = 'vn.id.pingpong.desktop';
const PROD_URL = 'https://www.pingpong.id.vn';
const LOCAL_DEV_URL = 'http://localhost:4173';

// Ensure cross-origin SameSite=None; Secure refresh cookies between
// www.pingpong.id.vn and pingpongapi.id.vn persist across restarts.
app.commandLine.appendSwitch(
  'disable-features',
  'TrackingProtection3pcd,ThirdPartyStoragePartitioning',
);

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
}

interface PersistedDesktopState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
  closeToTray: boolean;
  trayHintShown?: boolean;
}

function resolveTargetUrl(): string {
  const fromEnv = process.env.PINGPONG_DESKTOP_URL?.trim();
  if (fromEnv) return fromEnv;
  if (process.argv.includes('--dev')) return LOCAL_DEV_URL;
  return PROD_URL;
}

function resolveAssetPath(fileName: string): string {
  const candidates = [
    path.resolve(__dirname, '../assets', fileName),
    path.resolve(process.resourcesPath, 'assets', fileName),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

function stateFilePath(): string {
  return path.join(app.getPath('userData'), 'desktop-state.json');
}

function loadState(): PersistedDesktopState {
  try {
    const raw = fs.readFileSync(stateFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedDesktopState>;
    return {
      width:
        typeof parsed.width === 'number' && parsed.width >= 800
          ? parsed.width
          : 1280,
      height:
        typeof parsed.height === 'number' && parsed.height >= 600
          ? parsed.height
          : 820,
      x: typeof parsed.x === 'number' ? parsed.x : undefined,
      y: typeof parsed.y === 'number' ? parsed.y : undefined,
      maximized: Boolean(parsed.maximized),
      closeToTray: parsed.closeToTray !== false,
      trayHintShown: Boolean(parsed.trayHintShown),
    };
  } catch {
    return { width: 1280, height: 820, closeToTray: true };
  }
}

function saveState(next: PersistedDesktopState): void {
  try {
    fs.mkdirSync(path.dirname(stateFilePath()), { recursive: true });
    fs.writeFileSync(stateFilePath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Ignore transient disk write failures.
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isTrustedAppOrigin(rawUrl: string, targetOrigin: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (parsed.origin === targetOrigin) return true;
    if (
      parsed.hostname === 'www.pingpong.id.vn' ||
      parsed.hostname === 'pingpong.id.vn' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function resolveVisibleWindowPosition(saved: PersistedDesktopState): {
  x?: number;
  y?: number;
} {
  if (
    typeof saved.x !== 'number' ||
    typeof saved.y !== 'number' ||
    !Number.isFinite(saved.x) ||
    !Number.isFinite(saved.y)
  ) {
    return {};
  }
  const savedX = saved.x;
  const savedY = saved.y;
  const winRight = savedX + saved.width;
  const winBottom = savedY + saved.height;
  const minVisible = 80;
  const isVisibleOnAnyDisplay = screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    const overlapX =
      Math.min(winRight, area.x + area.width) - Math.max(savedX, area.x);
    const overlapY =
      Math.min(winBottom, area.y + area.height) - Math.max(savedY, area.y);
    return (
      overlapX >= minVisible &&
      overlapY >= minVisible &&
      savedY >= area.y - 20 &&
      savedY <= area.y + area.height - 40
    );
  });
  return isVisibleOnAnyDisplay ? { x: savedX, y: savedY } : {};
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let unreadCount = 0;
let state: PersistedDesktopState = {
  width: 1280,
  height: 820,
  closeToTray: true,
};
const targetUrl = resolveTargetUrl();
const targetOrigin = (() => {
  try {
    return new URL(targetUrl).origin;
  } catch {
    return PROD_URL;
  }
})();

function updateBadgeAndTray(): void {
  const tooltip =
    unreadCount > 0
      ? `PingPong — ${unreadCount} tin nhắn chưa đọc`
      : 'PingPong Desktop';
  tray?.setToolTip(tooltip);

  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (process.platform === 'win32') {
    if (unreadCount > 0) {
      const badgeImg = nativeImage.createFromPath(
        resolveAssetPath('badge.png'),
      );
      if (!badgeImg.isEmpty()) {
        mainWindow.setOverlayIcon(badgeImg, `${unreadCount} tin nhắn chưa đọc`);
      }
    } else {
      mainWindow.setOverlayIcon(null, '');
    }
  } else if (process.platform === 'darwin') {
    app.dock?.setBadge(
      unreadCount > 0 ? (unreadCount > 99 ? '99+' : String(unreadCount)) : '',
    );
  }
}

function showAndFocusWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function buildTrayMenu(): Menu {
  return Menu.buildFromTemplate([
    {
      label:
        unreadCount > 0
          ? `Mở PingPong (${unreadCount} chưa đọc)`
          : 'Mở PingPong',
      click: () => showAndFocusWindow(),
    },
    {
      label: 'Tải lại ứng dụng',
      click: () => {
        showAndFocusWindow();
        void mainWindow?.loadURL(targetUrl);
      },
    },
    ...(process.platform === 'win32' &&
    app.isPackaged &&
    !process.env.PORTABLE_EXECUTABLE_FILE
      ? [
          {
            label: 'Khởi động cùng Windows',
            type: 'checkbox' as const,
            checked: app.getLoginItemSettings({ args: ['--tray'] }).openAtLogin,
            click: (item: Electron.MenuItem) =>
              app.setLoginItemSettings({
                openAtLogin: item.checked,
                args: ['--tray'],
              }),
          },
        ]
      : []),
    { type: 'separator' },
    {
      label: 'Thu nhỏ xuống khay hệ thống khi bấm Đóng (X)',
      type: 'checkbox',
      checked: state.closeToTray,
      click: (item) => {
        state = { ...state, closeToTray: item.checked };
        saveState(state);
      },
    },
    { type: 'separator' },
    {
      label: 'Thoát hoàn toàn PingPong',
      accelerator: 'CmdOrCtrl+Q',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function setupTray(): void {
  const iconPath = resolveAssetPath(
    process.platform === 'win32' ? 'icon.ico' : 'tray.png',
  );
  const icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) return;

  tray = new Tray(icon);
  tray.setContextMenu(buildTrayMenu());
  updateBadgeAndTray();

  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
    } else {
      showAndFocusWindow();
    }
  });
  tray.on('double-click', () => showAndFocusWindow());
}

function setupApplicationMenu(): void {
  if (process.platform === 'darwin') {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'PingPong',
        submenu: [
          { role: 'about', label: 'Về PingPong Desktop' },
          { type: 'separator' },
          { role: 'hide', label: 'Ẩn PingPong' },
          { role: 'hideOthers', label: 'Ẩn cửa sổ khác' },
          { type: 'separator' },
          {
            label: 'Thoát PingPong',
            accelerator: 'Command+Q',
            click: () => {
              isQuitting = true;
              app.quit();
            },
          },
        ],
      },
      { role: 'editMenu', label: 'Chỉnh sửa' },
      { role: 'viewMenu', label: 'Hiển thị' },
      { role: 'windowMenu', label: 'Cửa sổ' },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    Menu.setApplicationMenu(null);
  }
}

function configurePermissions(): void {
  const allowedPermissions = new Set([
    'media',
    'geolocation',
    'notifications',
    'clipboard-read',
    'clipboard-sanitized-write',
    'fullscreen',
  ]);

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const originOk = isTrustedAppOrigin(webContents.getURL(), targetOrigin);
      callback(originOk && allowedPermissions.has(permission));
    },
  );

  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      void desktopCapturer
        .getSources({ types: ['screen', 'window'] })
        .then((sources) => {
          const primary = sources[0];
          if (primary) {
            callback({ video: primary });
          } else {
            callback({});
          }
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );
}

function createMainWindow(): void {
  state = loadState();
  const winIconPath = resolveAssetPath(
    process.platform === 'win32' ? 'icon.ico' : 'icon.png',
  );

  const position = resolveVisibleWindowPosition(state);
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    ...(position.x !== undefined && position.y !== undefined
      ? { x: position.x, y: position.y }
      : {}),
    minWidth: 420,
    minHeight: 600,
    title: 'PingPong',
    backgroundColor: '#faf7f0',
    icon: winIconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  const baseUa = mainWindow.webContents.getUserAgent();
  mainWindow.webContents.setUserAgent(
    `${baseUa} PingPongDesktop/${app.getVersion()}`,
  );

  if (state.maximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    if (!tray || !process.argv.includes('--tray')) mainWindow?.show();
  });

  const persistBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMax = mainWindow.isMaximized();
    const bounds = isMax
      ? mainWindow.getNormalBounds()
      : mainWindow.getBounds();
    state = {
      ...state,
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      maximized: isMax,
    };
    saveState(state);
  };

  mainWindow.on('resize', persistBounds);
  mainWindow.on('move', persistBounds);

  mainWindow.on('close', (event) => {
    persistBounds();
    if (!isQuitting && state.closeToTray && tray) {
      event.preventDefault();
      mainWindow?.hide();
      if (!state.trayHintShown && Notification.isSupported()) {
        state = { ...state, trayHintShown: true };
        saveState(state);
        new Notification({
          title: 'PingPong vẫn đang chạy ngầm',
          body: 'Ứng dụng đã thu nhỏ xuống khay hệ thống để bạn không bỏ lỡ tin nhắn và cuộc gọi.',
          silent: true,
        }).show();
      }
    }
  });

  // Handle popups: allow blank print windows (for A4 Admin PDF reports & invoices),
  // and open external links in the user's default system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (
      !url ||
      url === 'about:blank' ||
      url.startsWith('blob:') ||
      url.startsWith('data:')
    ) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 960,
          height: 760,
          autoHideMenuBar: false,
          title: 'PingPong — Xem trước & In biểu mẫu',
          icon: winIconPath,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (isTrustedAppOrigin(url, targetOrigin)) {
      return { action: 'allow' };
    }
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (
      url.startsWith('file://') ||
      url.startsWith('blob:') ||
      url.startsWith('data:')
    ) {
      return;
    }
    if (!isTrustedAppOrigin(url, targetOrigin)) {
      event.preventDefault();
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    }
  });

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // Ignore ERR_ABORTED
      if (validatedURL.startsWith('file://')) return;
      const splashPath = path.join(__dirname, 'splash.html');
      void mainWindow?.loadFile(splashPath, {
        query: { offline: '1', target: targetUrl },
      });
    },
  );

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if ((input.control || input.meta) && input.key.toLowerCase() === 'r') {
      event.preventDefault();
      if (mainWindow?.webContents.getURL().startsWith('file://')) {
        void mainWindow.loadURL(targetUrl);
      } else {
        mainWindow?.webContents.reload();
      }
    } else if (input.key === 'F11') {
      event.preventDefault();
      mainWindow?.setFullScreen(!mainWindow.isFullScreen());
    } else if (
      process.argv.includes('--dev') &&
      (input.control || input.meta) &&
      input.shift &&
      input.key.toLowerCase() === 'i'
    ) {
      mainWindow?.webContents.toggleDevTools();
    }
  });

  const splashPath = path.join(__dirname, 'splash.html');
  void mainWindow
    .loadFile(splashPath, { query: { target: targetUrl } })
    .then(() => {
      void mainWindow?.loadURL(targetUrl);
    });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showAndFocusWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  ipcMain.on('pingpong:unread-count', (_event, rawCount: unknown) => {
    const next = Math.max(0, Math.floor(Number(rawCount) || 0));
    if (next !== unreadCount) {
      unreadCount = next;
      updateBadgeAndTray();
      if (tray) tray.setContextMenu(buildTrayMenu());
    }
  });

  ipcMain.on('pingpong:flash-window', () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
      mainWindow.flashFrame(true);
    }
  });

  const messages = new Map<string, Notification>();
  let incoming: Notification | undefined;
  const trusted = (event: Electron.IpcMainEvent) =>
    !!mainWindow &&
    event.sender === mainWindow.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame &&
    isTrustedAppOrigin(event.senderFrame.url, targetOrigin);
  ipcMain.on(
    'pingpong:message',
    (event, user: unknown, id: unknown, title: unknown) => {
      if (
        !trusted(event) ||
        !Notification.isSupported() ||
        mainWindow?.isFocused() ||
        typeof user !== 'string' ||
        typeof id !== 'string' ||
        typeof title !== 'string' ||
        ![user, id].every((v) => /^[a-f0-9-]{36}$/i.test(v))
      )
        return;
      const notice = new Notification({
        title: title.slice(0, 100),
        body: 'Bạn có tin nhắn mới',
        silent: true,
      });
      messages.get(id)?.close();
      messages.set(id, notice);
      notice.on('click', () => {
        showAndFocusWindow();
        mainWindow?.webContents.send('pingpong:open-message', user, id);
      });
      notice.on('close', () => {
        if (messages.get(id) === notice) messages.delete(id);
      });
      notice.show();
    },
  );
  function closeCall() {
    incoming?.close();
    incoming = undefined;
    mainWindow?.flashFrame(false);
  }
  ipcMain.on('pingpong:end-call', (event) => {
    if (trusted(event)) closeCall();
  });
  ipcMain.on('pingpong:clear-notifications', (event) => {
    if (!trusted(event)) return;
    closeCall();
    for (const notice of messages.values()) notice.close();
    messages.clear();
  });
  ipcMain.on('pingpong:incoming-call', (event) => {
    if (!trusted(event)) return;
    closeCall();
    if (!mainWindow?.isFocused() && Notification.isSupported()) {
      incoming = new Notification({
        title: 'PingPong',
        body: 'Có cuộc gọi đến. Mở PingPong để trả lời.',
        silent: true,
      });
      incoming.on('click', showAndFocusWindow);
      incoming.show();
    }
    showAndFocusWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.flashFrame(true);
    }
  });

  ipcMain.on('pingpong:reconnect', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadURL(targetUrl);
    }
  });

  void app.whenReady().then(() => {
    setupApplicationMenu();
    configurePermissions();
    createMainWindow();
    setupTray();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      } else {
        showAndFocusWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
