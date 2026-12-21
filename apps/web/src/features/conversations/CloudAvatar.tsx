import type { CloudTier } from '@chat/contracts/cloud';
import './cloud.css';

export function CloudAvatar({ tier }: { tier?: CloudTier }) {
  return (
    <span className="cloud-avatar" aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="none">
        <path
          fill="#FFD19D"
          d="M6 13a4 4 0 0 1 4-4h9l5 5h14a4 4 0 0 1 4 4v15a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5z"
        />
        <rect x="10" y="16" width="28" height="13" rx="2" fill="#FFF0D8" />
        <rect x="6" y="19" width="36" height="19" rx="4" fill="white" />
        <path
          fill="var(--pp-accent)"
          stroke="white"
          strokeWidth="1.8"
          d="M25 42a6 6 0 0 1-1-11.9 9 9 0 0 1 17.2 1.5A5.3 5.3 0 0 1 40 42z"
        />
      </svg>
      {tier && tier !== 'free' && (
        <span className="cloud-tier-badge">{tier === 'max' ? 'MAX' : '+'}</span>
      )}
    </span>
  );
}
