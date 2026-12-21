import { useEffect, useState } from 'react';
import {
  ChevronDown,
  FileText,
  FolderOpen,
  Image,
  Link2,
  Video,
} from 'lucide-react';
import {
  cloudMatches,
  cloudTabs,
  cloudUsageLabel,
  type CloudTab,
  type CloudUsage,
} from '@chat/contracts/cloud';
import { CloudOffer } from './CloudCheckout';
import type { Message } from '../../lib/chat-model';
import { MessageMedia } from '../chat/ChatMedia';
import { CloudAvatar } from './CloudAvatar';
import { SharedFileRow } from './SharedFileRow';
import { useSharedPreview } from './useSharedPreview';

const categories = [
  ['image', Image],
  ['video', Video],
  ['file', FileText],
  ['link', Link2],
] as const;

export function useCloudPanelLayout() {
  const [query] = useState(() => window.matchMedia('(min-width: 1180px)'));
  const [wide, setWide] = useState(query.matches);
  useEffect(() => {
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [query]);
  return wide;
}

export function CloudSummaryPanel({
  usage,
  onUpgrade,
  conversationId,
  sharedMessages,
  timelineReady,
  onOpen,
}: {
  conversationId: string;
  sharedMessages: Message[];
  timelineReady: boolean;
  onOpen: (tab: CloudTab) => void;
  usage?: CloudUsage;
  onUpgrade: () => void;
}) {
  const { images, files, emptyLabel, status } = useSharedPreview({
    conversationId,
    sharedMessages,
    timelineReady,
    imageLimit: 8,
    fileLimit: 12,
  });
  const previews = {
    image: images.slice(0, 8),
    file: files.filter((item) => cloudMatches(item, 'file', '')).slice(0, 3),
    video: files.filter((item) => cloudMatches(item, 'video', '')).slice(0, 3),
  };
  return (
    <aside className="cloud-panel" aria-label="Thông tin PingPong Cloud">
      <h2>Thông tin hội thoại</h2>
      <div className="cloud-profile">
        <CloudAvatar tier={usage?.tier} />
        <h3>
          PingPong Cloud
          {usage?.tier === 'max' ? '+ Max' : usage?.tier === 'plus' ? '+' : ''}
        </h3>
        <p>Lưu ghi chú, ảnh và tệp riêng tư để mở lại trên mọi thiết bị.</p>
      </div>
      <section className="cloud-storage" aria-label="Dung lượng lưu trữ">
        <div className="cloud-quota">
          <div>
            <strong>Dung lượng lưu trữ</strong>
            <span>{usage ? cloudUsageLabel(usage) : 'Đang tải…'}</span>
          </div>
          <progress
            aria-label="Dung lượng Cloud"
            max={usage?.limitBytes}
            value={usage?.usedBytes}
          />
          <div className="cloud-categories">
            {categories.map(([tab, Icon]) => (
              <button
                type="button"
                key={tab}
                onClick={() => onOpen(tab)}
                data-kind={tab}
              >
                <Icon size={17} aria-hidden="true" />
                {cloudTabs[tab]}
              </button>
            ))}
          </div>
        </div>
        <button
          className="cloud-open-library"
          type="button"
          onClick={() => onOpen('file')}
        >
          <FolderOpen size={18} aria-hidden="true" /> Mở kho tài liệu
        </button>
        <CloudOffer usage={usage} onClick={onUpgrade} />
      </section>
      {(['image', 'file', 'video'] as const).map((tab) => (
        <details open key={tab} className="cloud-section">
          <summary>
            {cloudTabs[tab]}
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          {previews[tab].length ? (
            <div className={tab === 'image' ? 'cloud-gallery' : 'cloud-files'}>
              {previews[tab].map((message) =>
                tab === 'image' ? (
                  <MessageMedia key={message.id} message={message} />
                ) : (
                  <SharedFileRow key={message.id} message={message} />
                ),
              )}
            </div>
          ) : (
            <p>
              {status === 'ready'
                ? `Không có ${cloudTabs[tab].toLowerCase()} trong các mục gần đây.`
                : emptyLabel(cloudTabs[tab].toLowerCase())}
            </p>
          )}
          {(previews[tab].length > 0 || status === 'error') && (
            <button
              className="cloud-view-all"
              type="button"
              onClick={() => onOpen(tab)}
              aria-label={`Xem tất cả ${cloudTabs[tab].toLowerCase()}`}
            >
              Xem tất cả
            </button>
          )}
        </details>
      ))}
    </aside>
  );
}
