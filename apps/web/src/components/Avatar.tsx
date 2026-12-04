import { API_ORIGIN } from '../lib/api';

export function Avatar({
  peer,
}: {
  peer: {
    displayName: string;
    avatarUrl?: string | null;
    isBusiness?: boolean;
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
  if (!peer.isBusiness) return content;
  return (
    <span className="avatar-business-wrap">
      {content}
      <span className="avatar-business-ring" aria-hidden="true" />
    </span>
  );
}
