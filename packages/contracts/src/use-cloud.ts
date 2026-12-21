import { useState, useEffect, useRef } from 'react';
import {
  cloudPage,
  type CloudRequest,
  type CloudItem,
  type CloudUsage,
  type CloudTab,
} from './cloud';

export function useCloudUsage(request: CloudRequest, messages: CloudItem[]) {
  const [usage, setUsage] = useState<CloudUsage>();
  const media = messages
    .filter((m) => m.content?.attachmentId && !m.deletedAt)
    .map((m) => m.id)
    .join(',');
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void request<CloudUsage>('/conversations/cloud')
        .then((data) => {
          if (live) setUsage(data);
        })
        .catch(() => {
          if (live) setUsage(undefined);
        });
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [media, request]);
  return usage;
}

export function useCloudLibrary<T extends CloudItem>(
  api: {
    authenticated: CloudRequest;
    errorMessage: (error: unknown) => string;
  },
  conversationId: string,
) {
  const [tab, setTab] = useState<CloudTab>('file');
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
