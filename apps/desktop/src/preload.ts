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
  revealForIncomingCall(call: unknown) {
    ipcRenderer.send('pingpong:incoming-call', call);
  },
  onIncomingAction(
    listener: (id: string, action: 'accept' | 'reject') => void,
  ) {
    const handler = (
      _event: Electron.IpcRendererEvent,
      id: string,
      action: 'accept' | 'reject',
    ) => listener(id, action);
    ipcRenderer.on('pingpong:answer-call', handler);
    return () => {
      ipcRenderer.removeListener('pingpong:answer-call', handler);
    };
  },
  reconnect() {
    ipcRenderer.send('pingpong:reconnect');
  },
});
