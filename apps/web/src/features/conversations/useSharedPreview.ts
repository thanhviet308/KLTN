import { useEffect, useState } from 'react';
import * as api from '../../lib/api';
import {
  newestMessagesFirst,
  type History,
  type Message,
} from '../../lib/chat-model';

const previews = new Map<string, { items: Message[]; loadedAt: number }>();
api.onSessionClear(() => previews.clear());
export function clearCloudPreview(conversationId: string) {
  previews.delete(conversationId);
}

/** Live (non-deleted) shared messages of one type in a conversation. */
function sharedOfType(
  messages: Message[],
  conversationId: string,
  type: 'image' | 'file',
) {
  return newestMessagesFirst(
    messages.filter(
      (message) =>
        message.conversationId === conversationId &&
        message.type === type &&
        !message.deletedAt,
    ),
  );
}

export function useSharedPreview({
  conversationId,
  previewKey = conversationId,
  sharedMessages,
  timelineReady,
  imageLimit = 6,
  fileLimit = 4,
}: {
  conversationId: string;
  previewKey?: string;
  sharedMessages: Message[];
  timelineReady: boolean;
  imageLimit?: number;
  fileLimit?: number;
}) {
  const [preview, setPreview] = useState(
    () => previews.get(previewKey)?.items ?? [],
  );
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    previews.has(previewKey) ? 'ready' : 'loading',
  );
  useEffect(() => {
    const cached = previews.get(previewKey);
    if (cached) {
      setPreview(cached.items);
      setStatus('ready');
    } else {
      setPreview([]);
      setStatus('loading');
    }
  }, [previewKey]);
  useEffect(() => {
    if (!timelineReady) return;
    const cached = previews.get(previewKey);
    if (cached && Date.now() - cached.loadedAt < 60_000) {
      setPreview(cached.items);
      setStatus('ready');
      return;
    }
    let active = true;
    const history = `/conversations/${conversationId}/messages`;
    void Promise.all([
      api.authenticated<History>(
        `${history}?mediaType=image&limit=${imageLimit}`,
      ),
      api.authenticated<History>(
        `${history}?mediaType=file&limit=${fileLimit}`,
      ),
    ])
      .then(([images, files]) => {
        if (!active) return;
        const next = [...images.items, ...files.items];
        previews.delete(previewKey);
        if (previews.size >= 50) previews.delete(previews.keys().next().value!);
        previews.set(previewKey, { items: next, loadedAt: Date.now() });
        setPreview(next);
        setStatus('ready');
      })
      .catch(() => {
        if (active) setStatus('error');
      });
    return () => {
      active = false;
    };
  }, [conversationId, previewKey, timelineReady, imageLimit, fileLimit]);
  const messages = [
    ...new Map(
      [...preview, ...sharedMessages].map((message) => [message.id, message]),
    ).values(),
  ];
  const emptyLabel = (kind: string) =>
    status === 'loading'
      ? 'Đang tải…'
      : status === 'error'
        ? 'Không tải được danh sách. Bấm Xem tất cả để thử lại.'
        : `Chưa có ${kind} được chia sẻ.`;
  const images =
    status === 'loading' ? [] : sharedOfType(messages, conversationId, 'image');
  const files = sharedOfType(messages, conversationId, 'file');
  return { images, files, emptyLabel, status };
}
