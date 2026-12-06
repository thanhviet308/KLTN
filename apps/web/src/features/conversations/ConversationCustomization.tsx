import { useId, useState } from 'react';
import {
  Check,
  ChevronDown,
  Crown,
  Lock,
  Palette,
  PencilLine,
} from 'lucide-react';
import type { Conversation, Member } from './types';
import './conversation-customization.css';

const backgrounds: readonly {
  value: string;
  label: string;
  business?: boolean;
}[] = [
  { value: 'default', label: 'Mặc định' },
  { value: 'ocean', label: 'Biển xanh' },
  { value: 'mint', label: 'Bạc hà' },
  { value: 'sunset', label: 'Hoàng hôn' },
  { value: 'rose', label: 'Hoa hồng' },
  { value: 'sand', label: 'Cát ấm' },
  { value: 'amber', label: 'Hổ phách', business: true },
  { value: 'jade', label: 'Cẩm thạch', business: true },
  { value: 'midnight', label: 'Đêm sao', business: true },
];

export function ConversationCustomization({
  conversation,
  members,
  busy,
  isBusiness = false,
  onOpenBusiness,
  onSave,
}: {
  conversation: Conversation;
  members: Member[];
  busy: boolean;
  isBusiness?: boolean;
  onOpenBusiness?: () => void;
  onSave: (path: string, body: unknown) => Promise<void>;
}) {
  const [target, setTarget] = useState(members[0]?.id ?? '');
  const member = members.find((item) => item.id === target) ?? members[0];
  const [editing, setEditing] = useState<'nickname' | 'background'>();
  const [lockedNotice, setLockedNotice] = useState(false);
  const panelId = useId();
  const activeBackground = conversation.background ?? 'default';
  const currentTheme = backgrounds.find(
    (item) => item.value === activeBackground,
  )?.label;
  return (
    <section
      className="conversation-customization"
      aria-label="Tùy chỉnh đoạn chat"
    >
      <h3>Tùy chỉnh đoạn chat</h3>
      <div className="customization-choices">
        <button
          type="button"
          className="customization-choice"
          aria-expanded={editing === 'nickname'}
          aria-controls={panelId + '-nickname'}
          disabled={!member}
          onClick={() =>
            setEditing(editing === 'nickname' ? undefined : 'nickname')
          }
        >
          <PencilLine size={17} aria-hidden="true" />
          <span>Biệt danh</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="customization-choice"
          aria-expanded={editing === 'background'}
          aria-controls={panelId + '-background'}
          onClick={() =>
            setEditing(editing === 'background' ? undefined : 'background')
          }
        >
          <Palette size={17} aria-hidden="true" />
          <span>
            Nền đoạn chat <small>{currentTheme}</small>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>
      <div id={panelId + '-nickname'} hidden={editing !== 'nickname'}>
        {member && (
          <NicknameForm
            key={`${member.id}:${conversation.nicknames?.[member.id] ?? ''}`}
            nickname={conversation.nicknames?.[member.id] ?? ''}
            busy={busy}
            onSave={(nickname) =>
              onSave(`members/${member.id}/nickname`, { nickname })
            }
            memberPicker={
              <label>
                Thành viên
                <select
                  value={member.id}
                  disabled={busy}
                  onChange={(event) => setTarget(event.target.value)}
                >
                  {members.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.user.displayName}
                    </option>
                  ))}
                </select>
              </label>
            }
          />
        )}
      </div>
      <div id={panelId + '-background'} hidden={editing !== 'background'}>
        <fieldset
          disabled={busy}
          aria-label="Chọn nền đoạn chat"
          className="chat-background-options"
        >
          {backgrounds.map(({ value, label, business }) => {
            const locked = Boolean(business && !isBusiness);
            return (
              <button
                key={value}
                type="button"
                className={`chat-background-option${locked ? ' is-locked' : ''}`}
                aria-pressed={activeBackground === value}
                onClick={() => {
                  if (locked) {
                    setLockedNotice(true);
                    return;
                  }
                  setLockedNotice(false);
                  void onSave('background', { background: value });
                }}
              >
                <span
                  className="chat-background-swatch"
                  data-chat-background={value}
                  aria-hidden="true"
                />
                <span>{label}</span>
                {activeBackground === value ? (
                  <Check size={15} aria-hidden="true" />
                ) : locked ? (
                  <Lock
                    size={13}
                    className="chat-background-lock"
                    aria-hidden="true"
                  />
                ) : business ? (
                  <Crown
                    size={13}
                    className="chat-background-crown"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </fieldset>
        {lockedNotice && (
          <p className="customization-business-hint" role="status">
            <span>Nền độc quyền dành cho PingPong Business Pro.</span>
            {onOpenBusiness && (
              <button
                type="button"
                className="customization-business-link"
                onClick={onOpenBusiness}
              >
                Xem gói Business Pro →
              </button>
            )}
          </p>
        )}
        <p className="customization-help">
          Nền áp dụng cho mọi thành viên trong đoạn chat.
        </p>
      </div>
    </section>
  );
}

function NicknameForm({
  nickname,
  memberPicker,
  busy,
  onSave,
}: {
  nickname: string;
  memberPicker: React.ReactNode;
  busy: boolean;
  onSave: (nickname: string) => Promise<void>;
}) {
  const [value, setValue] = useState(nickname);
  return (
    <form
      className="chat-nickname-editor"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(value.trim());
      }}
    >
      {memberPicker}
      <label>
        Biệt danh
        <input
          value={value}
          maxLength={50}
          disabled={busy}
          placeholder="Nhập biệt danh"
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <p className="customization-help">
        Tối đa 50 ký tự. Biệt danh hiển thị cho mọi thành viên.
      </p>
      <div className="chat-customization-actions">
        <button
          type="submit"
          className="secondary"
          disabled={busy || value.trim() === nickname}
        >
          Lưu biệt danh
        </button>
        {!!nickname && (
          <button
            type="button"
            className="secondary"
            disabled={busy || !nickname}
            onClick={() => void onSave('')}
          >
            Khôi phục tên gốc
          </button>
        )}
      </div>
    </form>
  );
}
