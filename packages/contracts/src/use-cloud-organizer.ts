import { useEffect, useState } from 'react';
import type { CloudItem } from './cloud';
type Folder = { id: string; name: string };
export function useCloudOrganizer<T extends CloudItem>(
  api: {
    authenticated: <R>(
      path: string,
      body?: unknown,
      method?: string,
    ) => Promise<R>;
    errorMessage: (e: unknown) => string;
  },
  conversationId: string,
  onRestored: () => void,
) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folder, setFolder] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState('');
  const [version, setVersion] = useState(0);
  const trash = folder === 'trash';
  useEffect(() => {
    let live = true;
    setBusy(true);
    setError('');
    const path = folder
      ? '/cloud/items?folder=' + folder + (page ? '&before=' + page : '')
      : '/conversations/' +
        conversationId +
        '/messages?direction=backward&limit=50' +
        (page ? '&cursor=' + page : '');
    void Promise.all([
      api.authenticated<Folder[]>('/cloud/folders'),
      api.authenticated<{ items: T[]; nextCursor: string | null }>(path),
    ])
      .then(([rows, history]) => {
        if (!live) return;
        setFolders(rows);
        setItems((old) => [
          ...(page ? old : []),
          ...history.items.filter(
            (m) =>
              m.conversationId === conversationId && (trash || !m.deletedAt),
          ),
        ]);
        setCursor(history.nextCursor);
      })
      .catch((e) => {
        if (live) setError(api.errorMessage(e));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [folder, page, conversationId, version, trash, api]);
  function select(id: string) {
    if (id === folder) return;
    setPage('');
    setCursor(null);
    setItems([]);
    setFolder(id);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function create() {
    return run(async () => {
      const f = await api.authenticated<Folder>('/cloud/folders', { name });
      setName('');
      select(f.id);
    });
  }
  function remove() {
    if (!folder || trash) return;
    return run(async () => {
      await api.authenticated('/cloud/folders/' + folder, undefined, 'DELETE');
      select('');
    });
  }
  function move(id: string, target: string | null) {
    return run(async () => {
      await api.authenticated(
        '/cloud/items/' + id,
        { folderId: target },
        'PUT',
      );
      if (folder) setItems((prev) => prev.filter((m) => m.id !== id));
      else if (target) select(target);
    });
  }
  function restore(id: string) {
    return run(async () => {
      await api.authenticated('/cloud/items/' + id + '/restore', {});
      setItems((prev) => prev.filter((m) => m.id !== id));
      onRestored();
    });
  }
  return {
    folders,
    folder,
    trash,
    select,
    items,
    name,
    setName,
    error,
    busy,
    create,
    remove,
    move,
    restore,
    cursor,
    loadMore: () => {
      if (cursor) setPage(cursor);
    },
    retry: () => {
      setPage('');
      setVersion((n) => n + 1);
    },
  };
}
