import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  cloudLinks,
  cloudTabs,
  cloudUsageLabel,
  type CloudTab,
  type CloudUsage,
} from '@chat/contracts/cloud';
import { useCloudLibrary } from '@chat/contracts/use-cloud';
import { CloudOffer } from './CloudCheckout';
import { CloudPin, type useCloudScreen } from './CloudPin';
import { CloudOrganizer } from './CloudOrganizer';
import * as api from '../../lib/api';
import type { Message } from '../../lib/chat-model';
import { MessageMedia } from '../chat/ChatMedia';
import { SharedFileRow } from './SharedFileRow';
import { CloudAvatar } from './CloudAvatar';
import './cloud.css';

export function CloudMeter({ usage }: { usage?: CloudUsage }) {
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
  usage,
  screen,
  onUpgrade,
  onRestored,
  conversationId,
  initialTab,
  onClose,
}: {
  conversationId: string;
  initialTab: CloudTab;
  usage?: CloudUsage;
  screen: ReturnType<typeof useCloudScreen>;
  onUpgrade: () => void;
  onRestored: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [manage, setManage] = useState(false);
  const [pin, setPin] = useState(false);
  const { tab, setTab, search, setSearch, items, cursor, busy, error, load } =
    useCloudLibrary<Message>(api, conversationId, initialTab);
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
          <CloudAvatar tier={usage?.tier} /> PingPong Cloud
        </h2>
        <button type="button" onClick={onClose} aria-label="Đóng">
          <X size={20} />
        </button>
      </header>
      <CloudOffer usage={usage} onClick={onUpgrade} />
      <div className="cloud-tools">
        <button
          type="button"
          aria-pressed={manage}
          onClick={() => {
            setPin(false);
            setManage(!manage);
          }}
        >
          {manage ? 'Quay lại thư viện' : 'Thư mục & thùng rác'}
        </button>
        {(screen.enabled || !!usage?.trashDays) && (
          <button type="button" onClick={() => setPin(!pin)}>
            {screen.enabled ? 'Tắt PIN' : 'Đặt mã PIN'}
          </button>
        )}
        {screen.enabled && (
          <button type="button" onClick={screen.lock}>
            Khóa ngay
          </button>
        )}
      </div>
      {pin && (
        <CloudPin
          screen={screen}
          mode={screen.enabled ? 'remove' : 'set'}
          onDone={() => setPin(false)}
        />
      )}
      {manage ? (
        <CloudOrganizer
          conversationId={conversationId}
          paid={!!usage?.trashDays}
          onRestored={onRestored}
        />
      ) : (
        <>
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
              placeholder={
                tab === 'link' ? 'Tìm liên kết…' : 'Tìm theo tên tệp…'
              }
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div
            className={
              tab === 'image' ? 'shared-gallery-grid' : 'shared-file-list'
            }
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
        </>
      )}
    </dialog>
  );
}
