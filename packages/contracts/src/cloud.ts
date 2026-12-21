export interface CloudUsage {
  id: string;
  usedBytes: number;
  limitBytes: number;
}
export const cloudTabs = {
  file: 'Tệp',
  image: 'Ảnh',
  video: 'Video',
  link: 'Liên kết',
};
export type CloudTab = keyof typeof cloudTabs;
export type CloudItem = {
  id: string;
  conversationId: string;
  type?: string;
  body: string | null;
  deletedAt?: string | null;
  content?: {
    fileName?: string;
    mimeType?: string;
    attachmentId?: string;
  } | null;
};
export type CloudRequest = <T>(path: string, body?: unknown) => Promise<T>;

export function cloudUsageLabel(usage?: CloudUsage) {
  if (!usage) return 'Kho riêng tư · 500 MB';
  const used = usage.usedBytes / 1048576;
  const label =
    used > 0 && used < 0.1
      ? '<0,1'
      : String(Math.floor(used * 10) / 10).replace('.', ',');
  return `${label} / ${usage.limitBytes / 1048576} MB`;
}

export function cloudLinks(text: string | null) {
  return [
    ...new Set(
      (text?.match(/https?:\/\/[^\s<>"']+/gi) ?? []).map((url) =>
        url.replace(/[.,;!?)\]]+$/, ''),
      ),
    ),
  ].filter((url) => /^https?:\/\/[a-z0-9]/i.test(url));
}

export function cloudMatches(item: CloudItem, tab: CloudTab, search: string) {
  if (item.deletedAt) return false;
  const name = item.content?.fileName ?? '';
  const haystack = tab === 'link' ? item.body : name;
  if (
    !(haystack ?? '')
      .toLocaleLowerCase('vi')
      .includes(search.trim().toLocaleLowerCase('vi'))
  )
    return false;
  if (tab === 'link')
    return item.type === 'text' && cloudLinks(item.body).length > 0;
  if (tab === 'image') return item.type === 'image';
  const video =
    item.content?.mimeType?.startsWith('video/') ||
    /\.(mp4|mov|m4v|mkv|avi|webm|3gp|mpeg|mpg|wmv)$/i.test(name);
  return item.type === 'file' && (tab === 'video' ? !!video : !video);
}

// Names and links are encrypted at rest. Search decrypted pages belonging to
// the signed-in owner, without building another plaintext index.
export async function cloudPage<T extends CloudItem>(
  request: CloudRequest,
  id: string,
  tab: CloudTab,
  search: string,
  before?: string,
  isCurrent: () => boolean = () => true,
) {
  const type = tab === 'link' ? 'text' : tab === 'video' ? 'file' : tab;
  const items: T[] = [];
  let cursor: string | null = before ?? null;
  for (let i = 0; i < 5; i++) {
    const path: string = `/conversations/${id}/messages?direction=backward&mediaType=${type}&limit=50${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`;
    const page = await request<{ items: T[]; nextCursor: string | null }>(path);
    if (!isCurrent()) break;
    items.push(
      ...page.items.filter(
        (item) => item.conversationId === id && cloudMatches(item, tab, search),
      ),
    );
    cursor = page.nextCursor;
    if (!cursor || items.length >= 12) break;
  }
  return { items, nextCursor: cursor };
}

export async function saveToCloud(
  request: CloudRequest,
  item: Pick<CloudItem, 'conversationId' | 'id'>,
  key: string,
) {
  const cloud = await request<CloudUsage>('/conversations/cloud');
  if (cloud.id === item.conversationId) return;
  await request(
    `/conversations/${item.conversationId}/messages/${item.id}/forward`,
    { conversationId: cloud.id, clientMessageId: key },
  );
}
