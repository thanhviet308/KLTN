import { Crown } from 'lucide-react';
import { API_ORIGIN } from '../lib/api';

export function Avatar({
  peer,
}: {
  peer: {
    displayName: string;
    avatarUrl?: string | null;
    isBusiness?: boolean;
    businessTier?: string | null;
  };
}) {
  const content = peer.avatarUrl?.startsWith('/users/avatars/') ? (
    <img
      className="avatar-image"
      src={`${API_ORIGIN}/api/v1${peer.avatarUrl}`}
      alt=""
    />
  ) : (
    <>{Array.from(peer.displayName)[0]?.toUpperCase()}</>
  );
  if (!peer.isBusiness && peer.businessTier !== 'pro') return content;
  return (
    <span className="avatar-business-wrap">
      <span className="avatar-business-clip">
        {content}
        <span className="avatar-business-ring" aria-hidden="true" />
      </span>
      <span
        className="avatar-business-crown"
        title="Tài khoản PingPong Business"
        aria-hidden="true"
      >
        <Crown strokeWidth={2.3} />
      </span>
    </span>
  );
}
