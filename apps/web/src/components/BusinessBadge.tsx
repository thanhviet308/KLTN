import { Crown } from 'lucide-react';

export function BusinessBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={`business-badge${compact ? ' is-compact' : ''}`}
      title="Tài khoản PingPong Business"
    >
      <Crown size={compact ? 10 : 11} aria-hidden="true" />
      <span>Business</span>
    </span>
  );
}
