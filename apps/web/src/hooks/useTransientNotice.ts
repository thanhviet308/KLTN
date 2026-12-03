import { useCallback, useEffect, useState } from 'react';

export function useTransientNotice(initialText = '', duration = 3500) {
  const [notice, setNotice] = useState(() => ({ text: initialText }));
  const showNotice = useCallback((text: string) => setNotice({ text }), []);

  useEffect(() => {
    if (!notice.text) return;
    const timer = window.setTimeout(() => {
      setNotice((current) => (current === notice ? { text: '' } : current));
    }, duration);
    return () => window.clearTimeout(timer);
  }, [notice, duration]);

  return [notice.text, showNotice] as const;
}
