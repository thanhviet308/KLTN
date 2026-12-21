import { useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';

const keyFor = (userId: string) => 'pingpong:cloud-screen:' + userId;
async function derive(pin: string, salt: string) {
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encode.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: encode.encode(salt),
      iterations: 600000,
    },
    key,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// A local privacy screen on a shared device, separate from account authentication.
export function useCloudScreen(userId: string, active: boolean) {
  const key = keyFor(userId);
  const [record, setRecord] = useState(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => {
    if (!active) setUnlocked(false);
    const sync = (event: StorageEvent) => {
      if (event.key === key) {
        setRecord(event.newValue);
        setUnlocked(false);
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [active, key]);
  async function check(pin: string) {
    if (!record) return false;
    const [salt, hash] = record.split(':');
    return (await derive(pin, salt)) === hash;
  }
  async function submit(pin: string, mode: 'set' | 'remove' | 'unlock') {
    if (mode === 'set') {
      const salt = crypto.randomUUID();
      const value = salt + ':' + (await derive(pin, salt));
      localStorage.setItem(key, value);
      setRecord(value);
    } else {
      if (!(await check(pin))) throw new Error('PIN');
      if (mode === 'remove') {
        localStorage.removeItem(key);
        setRecord(null);
      }
    }
    setUnlocked(true);
  }
  return {
    enabled: !!record,
    locked: !!record && !unlocked,
    submit,
    lock: () => setUnlocked(false),
  };
}

export function CloudPin({
  screen,
  mode,
  onDone,
}: {
  screen: ReturnType<typeof useCloudScreen>;
  mode: 'unlock' | 'remove' | 'set';
  onDone?: () => void;
}) {
  const [pin, setPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="cloud-pin"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        if (mode === 'set' && pin !== repeat) {
          setError('Hai mã PIN chưa khớp.');
          return;
        }
        setBusy(true);
        try {
          await screen.submit(pin, mode);
          onDone?.();
        } catch (e) {
          setError(
            e instanceof Error && e.message === 'PIN'
              ? 'Mã PIN chưa đúng.'
              : 'Không thể dùng khóa màn hình trên thiết bị này.',
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <LockKeyhole size={25} />
      <strong>
        {mode === 'unlock'
          ? 'Mở khóa Cloud'
          : mode === 'set'
            ? 'Đặt PIN trên thiết bị này'
            : 'Tắt khóa PIN trên thiết bị này'}
      </strong>
      <small>
        PIN chỉ che nội dung trên trình duyệt này. Xóa dữ liệu trình duyệt sẽ
        xóa khóa.
      </small>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        placeholder="PIN gồm 6 chữ số"
        aria-label="PIN gồm 6 chữ số"
        pattern="[0-9]{6}"
        required
        maxLength={6}
        value={pin}
        onChange={(e) => setPin(e.target.value)}
      />
      {mode === 'set' && (
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Nhập lại mã PIN"
          aria-label="Nhập lại mã PIN"
          required
          maxLength={6}
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      )}
      {error && <small role="alert">{error}</small>}
      <button type="submit" disabled={busy}>
        Xác nhận
      </button>
    </form>
  );
}
