import { ipcRenderer } from 'electron';

window.addEventListener('DOMContentLoaded', () => {
  const avatar = document.querySelector('img')!;
  avatar.onerror = () => {
    avatar.hidden = true;
  };
  ipcRenderer.on('call:display', (_event, { title, avatar: url, video }) => {
    document.getElementById('title')!.textContent = title;
    document.getElementById('initial')!.textContent = Array.from(
      String(title),
    )[0].toUpperCase();
    document.getElementById('kind')!.textContent = video
      ? 'Cuộc gọi video đến'
      : 'Cuộc gọi thoại đến';
    avatar.hidden = !url;
    if (url) avatar.src = 'https://pingpongapi.id.vn/api/v1' + url;
  });
  document.querySelectorAll('button').forEach((button) => {
    button.onclick = () => ipcRenderer.send('call:respond', button.id);
  });
});
