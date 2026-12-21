import { useState, useEffect, useRef } from 'react';
import {
  cloudPage,
  type CloudRequest,
  type CloudItem,
  type CloudUsage,
  type CloudTab,
} from './cloud';

export function useCloudUsage(
  request: CloudRequest,
  messages: CloudItem[],
  enabled = true,
  revision = 0,
) {
  const [usage, setUsage] = useState<CloudUsage>();
  const media = !enabled
    ? ''
    : messages
        .filter((m) => m.content?.attachmentId && !m.deletedAt)
        .map((m) => m.id)
        .join(',');
  useEffect(() => {
    if (!enabled) {
      setUsage(undefined);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      void request<CloudUsage>('/conversations/cloud')
        .then((data) => {
          if (!live) return;
          setUsage(data);
          const remaining = data.expiresAt
            ? Date.parse(data.expiresAt) - Date.now()
            : Infinity;
          timer = setTimeout(
            refresh,
            Math.min(300000, Math.max(5000, remaining + 500)),
          );
        })
        .catch(() => {
          if (live) timer = setTimeout(refresh, 30000);
        });
    };
    timer = setTimeout(refresh, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [media, request, enabled, revision]);
  return usage;
}

export function useCloudLibrary<T extends CloudItem>(
  api: {
    authenticated: CloudRequest;
    errorMessage: (error: unknown) => string;
  },
  conversationId: string,
  initialTab: CloudTab = 'file',
) {
  const [tab, setTab] = useState<CloudTab>(initialTab);
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const version = useRef(0);

  async function load(before?: string) {
    const request = ++version.current;
    setBusy(true);
    setError('');
    try {
      const page = await cloudPage<T>(
        api.authenticated,
        conversationId,
        tab,
        search,
        before,
        () => version.current === request,
      );
      if (request !== version.current) return;
      setItems((prev) => (before ? [...prev, ...page.items] : page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      if (request === version.current) setError(api.errorMessage(e));
    } finally {
      if (request === version.current) setBusy(false);
    }
  }

  useEffect(() => {
    setItems([]);
    setCursor(null);
    setBusy(true);
    setError('');
    const timer = setTimeout(() => void load(), search ? 300 : 0);
    return () => {
      version.current++;
      clearTimeout(timer);
    };
  }, [conversationId, tab, search]);
  return { tab, setTab, search, setSearch, items, cursor, busy, error, load };
}
