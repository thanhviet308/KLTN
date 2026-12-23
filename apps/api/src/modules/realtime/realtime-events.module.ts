import { Injectable, Logger, Module } from '@nestjs/common';

export interface ChatEvent {
  name:
    | 'message:created'
    | 'message:updated'
    | 'message:deleted'
    | 'message:reactions'
    | 'message:receipt'
    | 'conversation:pins'
    | 'conversation:history-cleared'
    | 'conversation:dissolved'
    | 'typing:update'
    | 'call:incoming'
    | 'call:updated'
    | 'game:updated';
  conversationId: string;
  messageId?: string;
  actorId?: string;
  targetUserIds?: string[];
  payload: unknown;
}

export interface BusinessUpdatedPayload {
  userId: string;
  tier: 'lite' | 'pro' | null;
  isBusiness: boolean;
  orderCode?: string;
  planId?: string;
}

export interface AdminRealtimePayload {
  scope: 'business' | 'reports' | 'cloud';
  action:
    | 'cloud_changed'
    | 'order_created'
    | 'order_paid'
    | 'report_created'
    | 'report_evidence'
    | 'report_ai_analyzed'
    | 'report_reviewed';
  orderCode?: string;
  planId?: string;
  reportId?: string;
}

@Injectable()
export class RealtimeEvents {
  private readonly logger = new Logger(RealtimeEvents.name);
  private readonly viewing = new Map<string, string>();
  viewingSession(socket: string, sessionId?: string) {
    if (sessionId) this.viewing.set(socket, sessionId.toLowerCase());
    else this.viewing.delete(socket);
  }
  isViewing(sessionId: string) {
    const id = sessionId.toLowerCase();
    for (const current of this.viewing.values())
      if (current === id) return true;
    return false;
  }
  private listener?: (event: ChatEvent) => void;
  private pushListener?: (event: ChatEvent) => void;
  private searchListener?: (messageId: string) => void;
  onSearchIndex(listener?: (messageId: string) => void) {
    this.searchListener = listener;
  }
  requestSearchIndex(messageId: string) {
    this.searchListener?.(messageId);
  }
  onPush(listener?: (event: ChatEvent) => void) {
    this.pushListener = listener;
  }
  private accessListener?: (userId: string, status?: string) => void;
  private friendshipListener?: (
    userA: string,
    userB: string,
    status: 'accepted' | 'removed' | 'request_updated',
  ) => void;
  private businessListener?: (payload: BusinessUpdatedPayload) => void;
  private adminListener?: (payload: AdminRealtimePayload) => void;
  onAccessChange(listener: (userId: string, status?: string) => void) {
    this.accessListener = listener;
  }
  accessChanged(userId: string, status?: string) {
    this.accessListener?.(userId, status);
  }
  onFriendshipChange(
    listener: (
      userA: string,
      userB: string,
      status: 'accepted' | 'removed' | 'request_updated',
    ) => void,
  ) {
    this.friendshipListener = listener;
  }
  friendshipChanged(
    userA: string,
    userB: string,
    status: 'accepted' | 'removed' | 'request_updated',
  ) {
    try {
      this.friendshipListener?.(userA, userB, status);
    } catch {
      this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
    }
  }
  onBusinessChange(listener: (payload: BusinessUpdatedPayload) => void) {
    this.businessListener = listener;
  }
  businessChanged(payload: BusinessUpdatedPayload) {
    try {
      this.businessListener?.(payload);
    } catch {
      this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
    }
  }
  onAdminEvent(listener: (payload: AdminRealtimePayload) => void) {
    this.adminListener = listener;
  }
  adminChanged(payload: AdminRealtimePayload) {
    try {
      this.adminListener?.(payload);
    } catch {
      this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
    }
  }

  listen(listener: (event: ChatEvent) => void) {
    this.listener = listener;
  }

  close() {
    this.viewing.clear();
    this.listener = undefined;
    this.accessListener = undefined;
    this.friendshipListener = undefined;
    this.businessListener = undefined;
    this.adminListener = undefined;
  }

  // Call only after commit. A delivery failure must not undo a durable write.
  publish(event: ChatEvent) {
    if (
      event.messageId &&
      (event.name === 'message:created' || event.name === 'message:updated') &&
      (event.payload as { type?: string } | null)?.type === 'text'
    )
      this.requestSearchIndex(event.messageId);
    try {
      this.listener?.(event);
      this.pushListener?.(event);
    } catch {
      this.logger.error({ code: 'REALTIME_DELIVERY_FAILED' });
    }
  }
}

@Module({ providers: [RealtimeEvents], exports: [RealtimeEvents] })
export class RealtimeEventsModule {}
