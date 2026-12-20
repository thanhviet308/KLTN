import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isDesktopApp, onSessionClear } from './lib/api';
import { isStandalone, syncBadge } from './lib/pwa';
import './styles/tokens.css';
import './styles/style.css';

// Some iOS versions reopen the URL saved by Safari instead of the manifest start URL.
if (isStandalone() && /^\/download\/?$/.test(location.pathname)) {
  history.replaceState(null, '', '/');
}

if (isStandalone()) onSessionClear(() => void syncBadge(0));
createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && !isDesktopApp() && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .catch(() => {
      /* The online app also works without offline storage. */
    });
}
