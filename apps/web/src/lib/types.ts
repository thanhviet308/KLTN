import type { SharedPeerProfile } from '@chat/contracts/business-rules';

/** A user as shown in conversation/friend lists. */
export interface Peer extends SharedPeerProfile {
  friendshipStatus?: 'none' | 'friends' | 'incoming' | 'outgoing';
}

/** Cursor-paginated API response. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
