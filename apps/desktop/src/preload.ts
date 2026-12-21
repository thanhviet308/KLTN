import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('pingpongDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: '1.0.0',
  setUnreadCount(count: number) {
    ipcRenderer.send('pingpong:unread-count', Number(count) || 0);
  },
  flashWindow() {
    ipcRenderer.send('pingpong:flash-window');
  },
  notifyMessage(user: string, id: string, title: string) {
    ipcRenderer.send('pingpong:message', user, id, title);
  },
  onNotificationClick(listener: (user: string, id: string) => void) {
    const handler = (
      _event: Electron.IpcRendererEvent,
      user: string,
      id: string,
    ) => listener(user, id);
    ipcRenderer.on('pingpong:open-message', handler);
    return () => ipcRenderer.removeListener('pingpong:open-message', handler);
  },
  endIncomingCall() {
    ipcRenderer.send('pingpong:end-call');
  },
  clearNotifications() {
    ipcRenderer.send('pingpong:clear-notifications');
  },
  revealForIncomingCall() {
    ipcRenderer.send('pingpong:incoming-call');
  },
  reconnect() {
    ipcRenderer.send('pingpong:reconnect');
  },
});
