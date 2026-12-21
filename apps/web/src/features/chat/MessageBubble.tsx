import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type TouchEvent,
} from 'react';
import { Avatar } from '../../components/Avatar';
import {
  Ban,
  Clock3,
  CornerUpLeft,
  FileText,
  Gamepad2,
  Image as ImageIcon,
  MapPin,
  Mic,
  Phone,
  Play,
  Reply,
  Users,
  Zap,
} from 'lucide-react';
import {
  extractMessageReply,
  formatReceptionistReply,
  parseGameInviteBody,
  type Message,
  type Receipt,
  type ReplyTargetType,
} from '../../lib/chat-model';
import type { Peer } from '../../lib/types';
import {
  sourceVersion,
  type AiKind,
  type VoiceTranscribeOptions,
  type VoiceTranscriptState,
} from '../ai/ai-model';
import {
  GAME_INFO,
  type CaroSession,
  type GameType,
} from '../games/game-rules';
import { MessageMedia } from './ChatMedia';
import { MessageActions } from './MessageActions';
import { MessageReactions, useMessageReactions } from './MessageReactions';
import { SentStatus } from './SentStatus';
import { TranslationNote } from './TranslationNote';
import { VoiceTranscriptNote } from './VoiceTranscriptNote';
import { SpamWarning } from './SpamWarning';
import { ReportButton } from '../reports/ReportDialog';
import {
  armPostTouchClickSuppression,
  consumeSuppressedClick,
  createClickSuppressionState,
  evaluateSwipeTouch,
  isCoarseTouchDevice,
  isTouchControlElement,
  LONG_PRESS_DELAY_MS,
  markLongPressFired,
  shouldCancelLongPress,
  type ClickSuppressionState,
  type SwipeAxis,
} from './touch-message-gestures';

function sameId(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (!left || !right) return false;
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function replyTypeIcon(type: ReplyTargetType) {
  switch (type) {
    case 'voice':
      return <Mic size={13} aria-hidden="true" />;
    case 'image':
      return <ImageIcon size={13} aria-hidden="true" />;
    case 'file':
      return <FileText size={13} aria-hidden="true" />;
    case 'location':
      return <MapPin size={13} aria-hidden="true" />;
    case 'call':
      return <Phone size={13} aria-hidden="true" />;
    case 'deleted':
      return <Ban size={13} aria-hidden="true" />;
    default:
      return null;
  }
}

function renderBodyWithMentions(body: string | null, mentionLabels: string[]) {
  if (!body) return body;
  const unique = [...new Set(mentionLabels.filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  if (!unique.length) return body;
  const escaped = unique.map((label) =>
    `@${label}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  const pattern = new RegExp(`(${escaped.join('|')})`, 'g');
  const parts = body.split(pattern);
  if (parts.length === 1) return body;
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="message-mention-tag">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export interface Translation {
  version: string;
  text: string;
  language: string;
}

interface MessageBubbleProps {
  message: Message;
  mine: boolean;
  currentUserId: string;
  isCloud?: boolean;
  isGroup?: boolean;
  showSenderName?: boolean;
  pinned?: boolean;
  continuesGroup: boolean;
  replyTargetDeleted?: boolean;
  onJumpToMessage?: (messageId: string) => void;
  peers: Peer[];
  names: (id: string) => string;
  active: boolean;
  realtimeConnected: boolean;
  reactionRevision: number;
  reactionOpen: boolean;
  translation?: Translation;
  /** Show delivery/read status (only for the user's latest sent message). */
  showStatus: boolean;
  readers: Receipt[];
  delivered: number;
  currentGame?: CaroSession | null;
  onOpenGame?: () => void;
  onAcceptGame?: (gameId: string) => void;
  onUpdate: (message: Message) => void;
  onReply: (message: Message) => void;
  onReact: () => void;
  onCloseReactions: () => void;
  onAi: (kind: AiKind) => void;
  onHideTranslation: () => void;
  voiceTranscript?: VoiceTranscriptState;
  onTranscribeVoice?: (options?: VoiceTranscribeOptions) => void;
  onHideVoiceTranscript?: () => void;
  onUseVoiceReply?: (reply: string) => void;
  onOpenReceipts: () => void;
}

export function MessageBubble({
  message,
  mine,
  currentUserId,
  isCloud,
  isGroup,
  showSenderName,
  pinned,
  continuesGroup,
  replyTargetDeleted,
  onJumpToMessage,
  peers,
  names,
  active,
  realtimeConnected,
  reactionRevision,
  reactionOpen,
  translation,
  showStatus,
  readers,
  delivered,
  currentGame,
  onOpenGame,
  onAcceptGame,
  onUpdate,
  onReply,
  onReact,
  onCloseReactions,
  onAi,
  onHideTranslation,
  voiceTranscript,
  onTranscribeVoice,
  onHideVoiceTranscript,
  onUseVoiceReply,
  onOpenReceipts,
}: MessageBubbleProps) {
  const isCall = message.type === 'call';
  const { reply, body: displayBody } = extractMessageReply(message);
  const gameInvite =
    !message.deletedAt && (!message.type || message.type === 'text')
      ? parseGameInviteBody(displayBody)
      : null;
  const gameMeta = gameInvite
    ? GAME_INFO[gameInvite.gameType as GameType]
    : undefined;
  const isThisGame =
    !!gameInvite &&
    !!currentGame &&
    (!gameInvite.gameId || sameId(currentGame.id, gameInvite.gameId));
  const hasCallReport = isCall && !!message.content?.callId;

  const [sheetOpen, setSheetOpen] = useState(false);
  const [callActionOpen, setCallActionOpen] = useState(false);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const [swipeReady, setSwipeReady] = useState(false);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const callAnchorRef = useRef<HTMLDivElement>(null);
  const clickSuppression = useRef<ClickSuppressionState>(
    createClickSuppressionState(),
  );
  const touchState = useRef<{
    startX: number;
    startY: number;
    axis: SwipeAxis;
    ready: boolean;
    hapticFired: boolean;
    longPressFired: boolean;
    longPressTimer?: ReturnType<typeof setTimeout>;
    scrollCleanup?: () => void;
  } | null>(null);

  const reactions = useMessageReactions({
    message,
    revision: reactionRevision,
    open: reactionOpen || sheetOpen,
    onClose: () => {
      onCloseReactions();
      setSheetOpen(false);
    },
    active,
    enabled: !isCall,
    realtimeConnected,
  });

  function clearTouchSession() {
    if (!touchState.current) return;
    if (touchState.current.longPressTimer !== undefined) {
      clearTimeout(touchState.current.longPressTimer);
    }
    touchState.current.scrollCleanup?.();
    touchState.current = null;
  }

  useEffect(() => {
    if (message.deletedAt) {
      setSheetOpen(false);
      setCallActionOpen(false);
    }
  }, [message.deletedAt]);

  useEffect(() => {
    if (!callActionOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (
        (target && callAnchorRef.current?.contains(target)) ||
        target?.closest?.('.report-dialog')
      ) {
        return;
      }
      setCallActionOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCallActionOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [callActionOpen]);

  useEffect(
    () => () => {
      clearTouchSession();
    },
    [],
  );

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (isCall || message.deletedAt || sheetOpen) return;
    if (
      bubbleRef.current &&
      event.target instanceof Node &&
      !bubbleRef.current.contains(event.target)
    ) {
      return;
    }
    if (event.touches.length !== 1) {
      clearTouchSession();
      setSwiping(false);
      setSwipeReady(false);
      setSwipeOffset(0);
      return;
    }
    if (isTouchControlElement(event.target)) return;
    const touch = event.touches[0];
    clearTouchSession();
    clickSuppression.current = createClickSuppressionState();

    const timeline = bubbleRef.current?.closest('.message-timeline');
    const cancelHold = () => {
      if (touchState.current?.longPressTimer !== undefined) {
        clearTimeout(touchState.current.longPressTimer);
        touchState.current.longPressTimer = undefined;
      }
    };
    const onScroll = () => cancelHold();
    if (timeline)
      timeline.addEventListener('scroll', onScroll, { passive: true });

    const longPressTimer = setTimeout(() => {
      const current = touchState.current;
      if (!current || current.axis !== 'undecided') return;
      current.longPressTimer = undefined;
      current.longPressFired = true;
      current.scrollCleanup?.();
      current.scrollCleanup = undefined;
      window.getSelection()?.removeAllRanges();
      clickSuppression.current = markLongPressFired(clickSuppression.current);
      try {
        navigator.vibrate?.(12);
      } catch {
        /* Vibration API unsupported in some mobile WebViews. */
      }
      setSheetOpen(true);
    }, LONG_PRESS_DELAY_MS);

    touchState.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      axis: 'undecided',
      ready: false,
      hapticFired: false,
      longPressFired: false,
      longPressTimer,
      scrollCleanup: () => {
        if (timeline) timeline.removeEventListener('scroll', onScroll);
      },
    };
  }

  function handleTouchMove(event: TouchEvent<HTMLDivElement>) {
    const current = touchState.current;
    if (!current || current.longPressFired || event.touches.length !== 1)
      return;
    const touch = event.touches[0];
    const dx = touch.clientX - current.startX;
    const dy = touch.clientY - current.startY;
    if (shouldCancelLongPress(dx, dy) && current.longPressTimer !== undefined) {
      clearTimeout(current.longPressTimer);
      current.longPressTimer = undefined;
      current.scrollCleanup?.();
    }
    const evaluated = evaluateSwipeTouch({
      startX: current.startX,
      startY: current.startY,
      currentX: touch.clientX,
      currentY: touch.clientY,
      mine,
      axis: current.axis,
    });
    current.axis = evaluated.axis;
    current.ready = evaluated.ready;
    if (evaluated.axis === 'horizontal') {
      setSwiping(true);
      setSwipeOffset(evaluated.offsetX);
      setSwipeReady(evaluated.ready);
      if (evaluated.ready && !current.hapticFired) {
        current.hapticFired = true;
        try {
          navigator.vibrate?.(10);
        } catch {
          /* Ignore unsupported haptic feedback. */
        }
      }
    }
  }

  function finishTouch() {
    const session = touchState.current;
    clearTouchSession();
    if (!session) return;
    if (session.longPressFired || session.axis === 'horizontal') {
      clickSuppression.current = armPostTouchClickSuppression(
        clickSuppression.current,
        Date.now(),
      );
    }
    if (!session.longPressFired && session.ready) onReply(message);
    setSwiping(false);
    setSwipeReady(false);
    setSwipeOffset(0);
  }

  function cancelTouch() {
    const session = touchState.current;
    clearTouchSession();
    if (session?.longPressFired) {
      clickSuppression.current = armPostTouchClickSuppression(
        clickSuppression.current,
        Date.now(),
      );
    } else {
      clickSuppression.current = createClickSuppressionState();
    }
    setSwiping(false);
    setSwipeReady(false);
    setSwipeOffset(0);
  }

  function handleClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (
      bubbleRef.current &&
      event.target instanceof Node &&
      !bubbleRef.current.contains(event.target)
    ) {
      return;
    }
    const result = consumeSuppressedClick(clickSuppression.current, Date.now());
    clickSuppression.current = result.next;
    if (!result.suppressed) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function handleContextMenu(event: MouseEvent<HTMLDivElement>) {
    if (!isCall && !message.deletedAt && isCoarseTouchDevice()) {
      event.preventDefault();
    }
  }

  const targetDeleted = reply?.type === 'deleted' || !!replyTargetDeleted;
  const replyType: ReplyTargetType = targetDeleted
    ? 'deleted'
    : (reply?.type ?? 'text');
  const replyExcerpt = targetDeleted
    ? 'Tin nhắn đã thu hồi'
    : (reply?.excerpt ?? '');
  const senderLabel = names(message.senderId);
  const targetLabel = reply?.senderId
    ? sameId(reply.senderId, currentUserId)
      ? undefined
      : names(reply.senderId)
    : reply?.legacySenderName;
  const replyContextLabel = reply
    ? mine
      ? sameId(reply.senderId, currentUserId)
        ? 'Bạn đã trả lời chính mình'
        : `Bạn đã trả lời ${targetLabel ?? 'thành viên'}`
      : sameId(reply.senderId, currentUserId)
        ? `${senderLabel} đã trả lời bạn`
        : sameId(reply.senderId, message.senderId)
          ? `${senderLabel} đã trả lời chính mình`
          : `${senderLabel} đã trả lời ${targetLabel ?? 'thành viên'}`
    : '';
  const replyIcon = replyTypeIcon(replyType);

  function renderTextBody() {
    const content = message.content;
    const text = renderBodyWithMentions(
      content?.autoReply && content.aiGenerated && displayBody
        ? formatReceptionistReply(displayBody)
        : displayBody,
      (content?.mentions ?? []).map((id) => names(id)),
    );
    if (!content?.autoReply) return text;

    return (
      <div className="message-auto-reply">
        <span className="message-auto-reply-tag">
          {content.aiGenerated
            ? '✨ Lễ tân AI · Phản hồi tự động'
            : '⏱ Phản hồi tự động'}
        </span>
        <div>{text}</div>
      </div>
    );
  }

  return (
    <div
      ref={bubbleRef}
      data-message-id={message.id}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={finishTouch}
      onTouchCancel={cancelTouch}
      onClickCapture={handleClickCapture}
      onContextMenu={handleContextMenu}
      style={
        swipeOffset !== 0
          ? ({ '--swipe-x': `${swipeOffset}px` } as CSSProperties)
          : undefined
      }
      className={`chat-message ${mine ? 'mine' : ''}${isCall ? ' call-event' : ''}${message.content?.callStatus === 'missed' ? ' missed-call' : ''}${continuesGroup ? ' continues-group' : ''}${!isCall && !message.deletedAt ? ' has-swipe-motion' : ''}${swiping ? ' is-swiping' : ''}${sheetOpen && !message.deletedAt ? ' is-sheet-target' : ''}`}
    >
      {(swiping || swipeOffset !== 0) && !isCall && !message.deletedAt && (
        <span
          className={`swipe-reply-indicator${swipeReady ? ' is-ready' : ''}`}
          style={{ opacity: Math.min(1, Math.abs(swipeOffset) / 36) }}
          aria-hidden="true"
        >
          <Reply size={16} strokeWidth={2.2} />
        </span>
      )}
      {!mine && (
        <span
          className={`message-sender-avatar${continuesGroup ? ' avatar-spacer' : ''}`}
          role={continuesGroup ? undefined : 'img'}
          aria-hidden={continuesGroup || undefined}
          aria-label={continuesGroup ? undefined : names(message.senderId)}
          title={continuesGroup ? undefined : names(message.senderId)}
        >
          <Avatar
            peer={
              peers.find((peer) => sameId(peer.id, message.senderId)) ?? {
                displayName: names(message.senderId),
              }
            }
          />
        </span>
      )}
      <div className="message-bubble-slot">
        {showSenderName && (
          <span className="message-sender-name">{senderLabel}</span>
        )}
        {reply && (
          <div className="message-reply-stack">
            <span className="message-reply-context">
              <CornerUpLeft size={11} aria-hidden="true" />
              <span>{replyContextLabel}</span>
            </span>
            {reply.messageId && onJumpToMessage ? (
              <button
                type="button"
                className="message-reply-quote"
                title="Xem tin nhắn gốc"
                onClick={() => onJumpToMessage(reply.messageId!)}
              >
                {replyIcon && (
                  <span className="message-reply-icon">{replyIcon}</span>
                )}
                <span className="message-reply-excerpt">{replyExcerpt}</span>
              </button>
            ) : (
              <div className="message-reply-quote is-static">
                {replyIcon && (
                  <span className="message-reply-icon">{replyIcon}</span>
                )}
                <span className="message-reply-excerpt">{replyExcerpt}</span>
              </div>
            )}
          </div>
        )}
        <div
          ref={callAnchorRef}
          className={`message-body-anchor${hasCallReport && callActionOpen ? ' call-action-open' : ''}`}
        >
          {hasCallReport && message.content?.callId && (
            <div
              className={`message-tools call-report-tools${callActionOpen ? ' is-open' : ''}`}
            >
              <ReportButton
                compact
                target={{
                  targetType: 'call',
                  targetId: message.content.callId,
                  label: 'Báo cáo cuộc gọi',
                }}
              />
            </div>
          )}
          {!isCall && (
            <MessageActions
              isCloud={isCloud}
              pinned={pinned}
              message={message}
              mine={mine}
              isGroup={isGroup}
              senderName={names(message.senderId)}
              gameTitle={gameMeta?.name}
              mobileSheetOpen={sheetOpen && !message.deletedAt}
              onCloseMobileSheet={() => setSheetOpen(false)}
              reactions={reactions}
              onUpdate={onUpdate}
              onReply={onReply}
              onReact={onReact}
              onAi={onAi}
              onTranscribeVoice={
                onTranscribeVoice ? () => onTranscribeVoice() : undefined
              }
            />
          )}
          <div
            tabIndex={0}
            role={hasCallReport ? 'button' : undefined}
            aria-expanded={hasCallReport ? callActionOpen : undefined}
            aria-label={hasCallReport ? 'Tùy chọn báo cáo cuộc gọi' : undefined}
            onClick={
              hasCallReport
                ? () => setCallActionOpen((open) => !open)
                : undefined
            }
            onKeyDown={
              hasCallReport
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setCallActionOpen((open) => !open);
                    }
                  }
                : undefined
            }
            className={`message-body${isCall ? ' call-message-body' : ''}${
              gameInvite ? ' game-invite-message-body' : ''
            }`}
          >
            {!message.deletedAt && pinned && (
              <small className="message-pin-tag">📌 Đã ghim</small>
            )}
            {!message.deletedAt && message.content?.forwarded && (
              <small className="workspace-mention-label">
                Đã chuyển tiếp
                <br />
              </small>
            )}
            {message.deletedAt ? (
              'Tin nhắn đã thu hồi'
            ) : message.type && message.type !== 'text' ? (
              <MessageMedia
                message={message}
                transcribing={voiceTranscript?.loading}
                transcribed={!!voiceTranscript?.transcript}
                onTranscribe={
                  message.type === 'voice' && onTranscribeVoice
                    ? () => onTranscribeVoice()
                    : undefined
                }
              />
            ) : gameInvite ? (
              <div className={`game-chat-invite-card${mine ? ' is-mine' : ''}`}>
                <div className="game-chat-invite-header">
                  <span className="game-chat-invite-kicker">
                    {gameMeta?.groupOnly ? (
                      <Users size={14} aria-hidden="true" />
                    ) : (
                      <Gamepad2 size={14} aria-hidden="true" />
                    )}
                    {gameMeta?.groupOnly ? 'Nhóm' : 'Mời chơi'}
                  </span>
                  {gameMeta && (
                    <span className="game-chat-invite-badge">
                      {gameMeta.badge}
                    </span>
                  )}
                </div>
                <strong className="game-chat-invite-title">
                  {gameMeta?.name ?? 'Trò chơi trực tuyến'}
                </strong>
                <p className="game-chat-invite-desc">
                  {gameMeta?.subtitle ?? gameInvite.text}
                </p>
                <div className="game-chat-invite-footer">
                  {isThisGame && currentGame.status === 'invited' && !mine ? (
                    <button
                      type="button"
                      className="game-chat-invite-btn is-accept"
                      onClick={() => {
                        if (onAcceptGame && currentGame.id) {
                          onAcceptGame(currentGame.id);
                        } else {
                          onOpenGame?.();
                        }
                      }}
                    >
                      <Zap size={16} aria-hidden="true" /> Chấp nhận & chơi
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="game-chat-invite-btn"
                      onClick={() => onOpenGame?.()}
                    >
                      {isThisGame && currentGame.status === 'invited' ? (
                        <Clock3 size={16} aria-hidden="true" />
                      ) : (
                        <Play size={16} aria-hidden="true" />
                      )}
                      {isThisGame && currentGame.status === 'invited'
                        ? 'Phòng chờ'
                        : isThisGame && currentGame.status === 'active'
                          ? 'Vào bàn chơi'
                          : 'Mở bàn chơi'}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              renderTextBody()
            )}
          </div>
          {!isCall && (
            <MessageReactions
              message={message}
              open={reactionOpen}
              onClose={onCloseReactions}
              controller={reactions}
            />
          )}
        </div>
        {!mine &&
          !message.deletedAt &&
          message.type !== 'call' &&
          message.spam?.suspicious && (
            <SpamWarning score={message.spam.score} spam={message.spam} />
          )}
      </div>
      {!message.deletedAt &&
        translation?.version === sourceVersion(message) && (
          <TranslationNote
            language={translation.language}
            text={translation.text}
            onHide={onHideTranslation}
          />
        )}
      {!message.deletedAt &&
        message.type === 'voice' &&
        voiceTranscript &&
        onTranscribeVoice &&
        onHideVoiceTranscript &&
        onUseVoiceReply && (
          <VoiceTranscriptNote
            state={voiceTranscript}
            onRetry={() => onTranscribeVoice()}
            onTranslate={(language) =>
              onTranscribeVoice({ translateTo: language })
            }
            onSuggestReplies={() => onTranscribeVoice({ includeReplies: true })}
            onUseReply={onUseVoiceReply}
            onHide={onHideVoiceTranscript}
          />
        )}
      {!isCall && showStatus && !message.deletedAt && (
        <SentStatus
          readers={readers}
          delivered={delivered}
          peers={peers}
          names={names}
          onOpen={onOpenReceipts}
        />
      )}
    </div>
  );
}
