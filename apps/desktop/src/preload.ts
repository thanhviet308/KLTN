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
  revealForIncomingCall() {
    ipcRenderer.send('pingpong:incoming-call');
  },
  reconnect() {
    ipcRenderer.send('pingpong:reconnect');
  },
});
