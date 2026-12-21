import { useCloudOrganizer } from '@chat/contracts/use-cloud-organizer';
import * as api from '../../lib/api';
import type { Message } from '../../lib/chat-model';
import { SharedFileRow } from './SharedFileRow';
import { MessageMedia } from '../chat/ChatMedia';

export function CloudOrganizer({
  conversationId,
  paid,
  onRestored,
}: {
  conversationId: string;
  paid: boolean;
  onRestored: () => void;
}) {
  const {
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
    loadMore,
    retry,
  } = useCloudOrganizer<Message>(api, conversationId, onRestored);
  return (
    <div className="cloud-organizer">
      <div className="cloud-tools">
        <select
          disabled={busy}
          value={folder}
          aria-label="Chọn thư mục"
          onChange={(e) => select(e.target.value)}
        >
          <option value="">Tất cả nội dung</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
          <option value="trash">Thùng rác</option>
        </select>
        {folder && !trash && (
          <button
            disabled={busy}
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  'Xóa thư mục này? Nội dung vẫn được giữ trong Cloud.',
                )
              )
                void remove();
            }}
          >
            Xóa thư mục
          </button>
        )}
      </div>
      {paid ? (
        <form
          className="cloud-tools"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            placeholder="Tên thư mục mới"
            aria-label="Tên thư mục mới"
            required
            maxLength={64}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" disabled={busy || !name.trim()}>
            Tạo thư mục
          </button>
        </form>
      ) : (
        <p>
          Nâng cấp Cloud+ để tạo thư mục và khôi phục các mục đã xóa trong thời
          hạn của gói.
        </p>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={retry}>
            Thử tải lại
          </button>
        </p>
      )}
      {trash && (
        <p>
          Chỉ hiển thị nội dung còn hạn khôi phục theo gói tại thời điểm xóa.
        </p>
      )}
      {items.map((item) => (
        <div key={item.id} className="cloud-organizer-row">
          {trash ? (
            <span>
              {item.content?.fileName ?? item.body ?? 'Nội dung Cloud'} ·{' '}
              {new Date(item.deletedAt!).toLocaleDateString('vi-VN')}
            </span>
          ) : item.type === 'file' ? (
            <SharedFileRow message={item} />
          ) : item.type === 'image' || item.type === 'voice' ? (
            <MessageMedia message={item} />
          ) : (
            <span>{item.body ?? 'Vị trí'}</span>
          )}
          {trash ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void restore(item.id)}
            >
              Khôi phục
            </button>
          ) : (
            (!!folder || (paid && folders.length > 0)) && (
              <select
                disabled={busy}
                aria-label="Chuyển vào thư mục"
                value=""
                onChange={(e) => {
                  const target = e.target.value;
                  void move(item.id, target === 'none' ? null : target);
                }}
              >
                <option value="" disabled>
                  Chuyển đến…
                </option>
                {folder && <option value="none">Bỏ khỏi thư mục</option>}
                {paid &&
                  folders
                    .filter((f) => f.id !== folder)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
              </select>
            )
          )}
        </div>
      ))}
      {!busy && !items.length && !error && <p>Chưa có nội dung.</p>}
      {busy && <p role="status">Đang tải…</p>}
      {cursor && (
        <button type="button" disabled={busy} onClick={loadMore}>
          Tải thêm
        </button>
      )}
    </div>
  );
}
