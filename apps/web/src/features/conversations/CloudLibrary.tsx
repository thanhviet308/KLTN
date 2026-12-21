import { useEffect, useRef } from 'react';
import { Cloud, X } from 'lucide-react';
import {
  cloudLinks,
  cloudTabs,
  cloudUsageLabel,
  type CloudTab,
} from '@chat/contracts/cloud';
import { useCloudLibrary, useCloudUsage } from '@chat/contracts/use-cloud';
import * as api from '../../lib/api';
import type { Message } from '../../lib/chat-model';
import { MessageMedia } from '../chat/ChatMedia';
import { SharedFileRow } from './SharedFileRow';
import './cloud.css';

export function CloudMeter({ messages }: { messages: Message[] }) {
  const usage = useCloudUsage(api.authenticated, messages);
  return (
    <span className="cloud-meter">
      {cloudUsageLabel(usage)}
      {usage && (
        <progress
          aria-label="Dung lượng Cloud"
          max={usage.limitBytes}
          value={usage.usedBytes}
        />
      )}
    </span>
  );
}

export function CloudLibrary({
  conversationId,
  onClose,
}: {
  conversationId: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { tab, setTab, search, setSearch, items, cursor, busy, error, load } =
    useCloudLibrary<Message>(api, conversationId);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="shared-media-dialog cloud-library"
      ref={dialog}
      aria-labelledby="cloud-title"
      onClose={onClose}
    >
      <header>
        <h2 id="cloud-title">
          <Cloud size={22} /> PingPong Cloud
        </h2>
        <button type="button" onClick={onClose} aria-label="Đóng">
          <X size={20} />
        </button>
      </header>
      <div className="cloud-controls">
        <div role="group" aria-label="Loại tài liệu">
          {(Object.keys(cloudTabs) as CloudTab[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={key === tab}
              onClick={() => {
                setTab(key);
                setSearch('');
              }}
            >
              {cloudTabs[key]}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          aria-label="Tìm trong Cloud"
          placeholder={tab === 'link' ? 'Tìm liên kết…' : 'Tìm theo tên tệp…'}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div
        className={tab === 'image' ? 'shared-gallery-grid' : 'shared-file-list'}
      >
        {items.map((item) =>
          tab === 'image' ? (
            <MessageMedia key={item.id} message={item} />
          ) : tab === 'link' ? (
            cloudLinks(item.body).map((url) => (
              <a
                key={item.id + url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {url}
              </a>
            ))
          ) : (
            <SharedFileRow key={item.id} message={item} />
          ),
        )}
      </div>
      {busy ? (
        <p role="status">Đang tìm…</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        !items.length && (
          <p>
            {cursor
              ? 'Chưa tìm thấy trong các mục gần đây.'
              : 'Không có mục phù hợp.'}
          </p>
        )
      )}
      {!busy && (cursor || error) && (
        <button
          type="button"
          className="secondary"
          onClick={() => void load(cursor ?? undefined)}
        >
          {error ? 'Thử lại' : 'Tải thêm'}
        </button>
      )}
    </dialog>
  );
}
