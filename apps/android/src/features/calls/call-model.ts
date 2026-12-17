export type CallType = 'audio' | 'video';
export type HangupAction = 'end' | 'leave' | 'reject';

export interface Call {
  id: string;
  conversationId: string;
  initiatorId: string;
  type: CallType;
  status: 'ringing' | 'active' | 'ended' | 'rejected' | 'missed' | 'cancelled';
  ringExpiresAt: string;
  startedAt: string | null;
  updatedAt: string;
  participants: { userId: string; status: string }[];
}

const TERMINAL_PARTICIPANT_STATUSES = new Set([
  'left',
  'rejected',
  'cancelled',
  'missed',
]);

export function normalizeId(id: string): string {
  return id.trim().toLowerCase();
}

export function sameId(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  return normalizeId(a) === normalizeId(b);
}

export function isOpen(call: Call) {
  return call.status === 'ringing' || call.status === 'active';
}

export function findParticipant(call: Call, userId: string) {
  return call.participants.find(peer => sameId(peer.userId, userId));
}

export function isParticipant(call: Call, userId: string) {
  return !!findParticipant(call, userId);
}

export function isParticipantTerminal(call: Call, userId: string) {
  const me = findParticipant(call, userId);
  return !!me && TERMINAL_PARTICIPANT_STATUSES.has(me.status);
}

export function canJoin(call: Call, userId: string) {
  return (
    isOpen(call) &&
    call.participants.some(
      peer =>
        sameId(peer.userId, userId) &&
        ['accepted', 'joined'].includes(peer.status),
    )
  );
}

export function isInvited(call: Call, userId: string) {
  return (
    isOpen(call) &&
    !sameId(call.initiatorId, userId) &&
    call.participants.some(
      peer => sameId(peer.userId, userId) && peer.status === 'invited',
    )
  );
}

// Polling and socket events can arrive in either order. Never reopen a finished call.
export function applyCall(current: Call | undefined, next: Call) {
  if (!current) return next;
  if (!sameId(current.id, next.id)) return isOpen(current) ? current : next;
  if (!isOpen(current) && isOpen(next)) return current;
  if (Date.parse(next.updatedAt) < Date.parse(current.updatedAt))
    return current;
  return next;
}

export function hangupAction(call: Call, userId: string): HangupAction {
  if (isInvited(call, userId)) return 'reject';
  const isInitiator = sameId(call.initiatorId, userId);
  if (call.status === 'ringing') {
    return isInitiator ? 'end' : 'reject';
  }
  const me = findParticipant(call, userId);
  if (me?.status === 'joined') return 'leave';
  if (isInitiator) return 'end';
  if (me?.status === 'accepted') return 'reject';
  return 'leave';
}

export function resolveHangupAction(
  call: Call,
  userId: string,
): HangupAction | null {
  if (!isOpen(call) || isParticipantTerminal(call, userId)) return null;
  return hangupAction(call, userId);
}
