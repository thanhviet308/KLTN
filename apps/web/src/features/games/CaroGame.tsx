import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Clock,
  Crown,
  Flag,
  Gamepad2,
  RotateCcw,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import * as api from '../../lib/api';
import { UiIcon } from '../../components/UiIcon';
import {
  GAME_INFO,
  TRUTH_DARE_PROMPTS,
  findDropTargetCell,
  findWinningCells,
  getDefaultTurnLimitSeconds,
  getOthelloFlips,
  getPlayerBadgeIcon,
  getValidTargetsForPiece,
  isOwnCell,
  type CaroSession,
  type GameType,
} from './game-rules';
import {
  GroupBombPassStage,
  GroupHeistVaultStage,
  GroupQuizArenaStage,
  PirateRouletteStage,
  RpsShowdownStage,
} from './GamePartyStages';
import {
  CoGanhBoardOverlay,
  GameCatalog,
  GameMiniIllustration,
  XiangqiBoardOverlay,
  renderCellContent,
  GameRules,
} from './GameBoardVisuals';

export { GAME_INFO, type CaroSession, type GameType };

function sameId(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function CaroGame({
  conversationId,
  userId,
  names,
  socket,
  onClose,
  isGroup = false,
  canManageGroup = false,
  externalGame,
  onGameChange,
  onExpired,
}: {
  conversationId: string;
  userId: string;
  names: (id: string) => string;
  socket?: Socket;
  onClose: () => void;
  isGroup?: boolean;
  canManageGroup?: boolean;
  externalGame?: CaroSession | null;
  onGameChange?: (game: CaroSession | null) => void;
  onExpired?: () => void;
}) {
  const [game, setGame] = useState<CaroSession | null | undefined>(() =>
    externalGame !== undefined ? externalGame : undefined,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [browsingCatalog, setBrowsingCatalog] = useState(false);
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const [hoverColumn, setHoverColumn] = useState<number | null>(null);
  const [hoverCell, setHoverCell] = useState<number | null>(null);
  const [selectedFrom, setSelectedFrom] = useState<number | null>(null);
  const [lastMoveCells, setLastMoveCells] = useState<Set<number>>(new Set());
  const prevBoardRef = useRef<{ gameId: string; board: number[] } | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(45);
  const turnDeadlineRef = useRef<number>(0);
  const timeoutClaimedKeyRef = useRef<string>('');
  const latestGameRef = useRef<CaroSession | null | undefined>(game);
  latestGameRef.current = game;
  const onGameChangeRef = useRef(onGameChange);
  onGameChangeRef.current = onGameChange;
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  const applyGameState = useCallback(
    (next: CaroSession | null, notifyParent: boolean) => {
      latestGameRef.current = next;
      setGame(next);
      setSelectedFrom(null);
      if (notifyParent) onGameChangeRef.current?.(next);
      if (next && (next.status === 'invited' || next.status === 'active')) {
        setBrowsingCatalog(false);
      }
      if (!next || next.status !== 'active') {
        setConfirmForfeit(false);
      }
      if (next) {
        const prev = prevBoardRef.current;
        if (prev && sameId(prev.gameId, next.id)) {
          const maxLen = Math.max(prev.board.length, next.board.length);
          const changed = new Set<number>();
          for (let i = 0; i < maxLen; i++) {
            if ((prev.board[i] ?? 0) !== (next.board[i] ?? 0)) {
              changed.add(i);
            }
          }
          if (changed.size > 0) setLastMoveCells(changed);
        } else if (next.moveCount === 0) {
          setLastMoveCells(new Set());
        }
        prevBoardRef.current = {
          gameId: next.id,
          board: [...(next.board ?? [])],
        };
      } else {
        prevBoardRef.current = null;
        setLastMoveCells(new Set());
      }
    },
    [],
  );

  const updateGameState = useCallback(
    (next: CaroSession | null) => {
      applyGameState(next, true);
    },
    [applyGameState],
  );

  useEffect(() => {
    if (externalGame === undefined) return;
    const current = latestGameRef.current;
    if (externalGame === null) {
      if (current === undefined) applyGameState(null, false);
      return;
    }
    const currentUpdated = Date.parse(current?.updatedAt ?? '');
    const externalUpdated = Date.parse(externalGame.updatedAt ?? '');
    if (
      !current ||
      !sameId(current.id, externalGame.id) ||
      (Number.isFinite(externalUpdated) &&
        (!Number.isFinite(currentUpdated) ||
          externalUpdated > currentUpdated)) ||
      externalGame.moveCount > current.moveCount ||
      (current.status === 'invited' && externalGame.status !== 'invited')
    ) {
      applyGameState(externalGame, false);
    }
  }, [externalGame, applyGameState]);

  const load = useCallback(async () => {
    try {
      const current = (
        await api.authenticated<{ game: CaroSession | null }>(
          `/conversations/${conversationId}/games/current`,
        )
      ).game;
      const existing = latestGameRef.current;
      if (
        existing &&
        current &&
        sameId(existing.id, current.id) &&
        (Date.parse(existing.updatedAt ?? '') >
          Date.parse(current.updatedAt ?? '') ||
          (existing.status !== 'invited' && current.status === 'invited'))
      ) {
        return;
      }
      updateGameState(current);
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) {
        onExpiredRef.current?.();
        return;
      }
      setError(api.errorMessage(e));
    }
  }, [conversationId, updateGameState]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const update = (result: { game: CaroSession }) => {
      if (sameId(result.game.conversationId, conversationId)) {
        updateGameState(result.game);
      }
    };
    socket.on('game:updated', update);
    return () => {
      socket.off('game:updated', update);
    };
  }, [socket, conversationId, updateGameState]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (selectedFrom !== null) {
          setSelectedFrom(null);
        } else if (confirmForfeit) {
          setConfirmForfeit(false);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectedFrom, confirmForfeit, onClose]);

  async function action(path: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      const next = (
        await api.authenticated<{ game: CaroSession }>(path, body, 'POST')
      ).game;
      updateGameState(next);
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) {
        onExpiredRef.current?.();
        return;
      }
      setError(api.errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const isParticipant =
    !!game && (sameId(game.xUserId, userId) || sameId(game.oUserId, userId));
  const myMark = sameId(game?.xUserId, userId) ? 'X' : 'O';
  const info = game ? GAME_INFO[game.gameType] : undefined;
  const opponentId = game
    ? sameId(game.xUserId, userId)
      ? game.oUserId
      : game.xUserId
    : '';
  const myTurn =
    game?.status === 'active' &&
    (isParticipant
      ? game.turn === myMark
      : Boolean(info?.groupOnly && game.turn === 'O'));
  const isFinished =
    !!game && ['won', 'draw', 'declined', 'forfeited'].includes(game.status);
  const showCatalog = !game || browsingCatalog;
  const turnLimitSeconds = game
    ? (game.turnLimitSeconds ?? getDefaultTurnLimitSeconds(game.gameType))
    : 45;

  // Reset and run per-turn countdown timer whenever active game turn/move changes
  useEffect(() => {
    if (!game || game.status !== 'active') {
      const defaultLimit = game
        ? (game.turnLimitSeconds ?? getDefaultTurnLimitSeconds(game.gameType))
        : 45;
      setRemainingSeconds(defaultLimit);
      turnDeadlineRef.current = 0;
      timeoutClaimedKeyRef.current = '';
      return;
    }
    const limitSec =
      game.turnLimitSeconds ?? getDefaultTurnLimitSeconds(game.gameType);
    const serverStartMs = Date.parse(
      game.turnStartedAt ?? game.updatedAt ?? '',
    );
    const now = Date.now();
    let deadline = now + limitSec * 1000;
    if (
      Number.isFinite(serverStartMs) &&
      Math.abs(now - serverStartMs) <= limitSec * 1000 + 8000
    ) {
      deadline = serverStartMs + limitSec * 1000;
    }
    turnDeadlineRef.current = deadline;
    const initialRem = Math.max(
      0,
      Math.min(limitSec, Math.ceil((deadline - now) / 1000)),
    );
    setRemainingSeconds(initialRem);

    const turnKey = `${game.id}:${game.turn}:${game.moveCount}:${game.turnStartedAt ?? ''}`;
    const interval = setInterval(() => {
      const rem = Math.max(
        0,
        Math.min(
          limitSec,
          Math.ceil((turnDeadlineRef.current - Date.now()) / 1000),
        ),
      );
      setRemainingSeconds(rem);
      if (rem <= 0 && timeoutClaimedKeyRef.current !== turnKey) {
        timeoutClaimedKeyRef.current = turnKey;
        void api
          .authenticated<{ game: CaroSession }>(
            `/games/${game.id}/timeout`,
            undefined,
            'POST',
          )
          .then((res) => {
            if (res.game) updateGameState(res.game);
          })
          .catch((e) => {
            if (e instanceof api.ApiError && e.status === 401) {
              onExpiredRef.current?.();
            }
          });
      }
    }, 250);
    return () => clearInterval(interval);
  }, [
    game?.id,
    game?.status,
    game?.gameType,
    game?.turn,
    game?.moveCount,
    game?.turnLimitSeconds,
    game?.turnStartedAt,
    game?.updatedAt,
    updateGameState,
  ]);

  const winningCells = useMemo(() => {
    if (!game || game.status !== 'won') return new Set<number>();
    return findWinningCells(game.board ?? [], game.gameType);
  }, [game]);

  const validStepTargets = useMemo(() => {
    if (!game || !info?.stepMove || !myTurn || selectedFrom === null) {
      return new Set<number>();
    }
    return getValidTargetsForPiece(
      game.board ?? [],
      game.gameType,
      selectedFrom,
      myMark,
    );
  }, [game, info, myTurn, selectedFrom, myMark]);

  const othelloValidMap = useMemo(() => {
    const map = new Map<number, number[]>();
    if (!game || game.gameType !== 'othello' || !myTurn) return map;
    const playerNum = myMark === 'X' ? 1 : 2;
    for (let i = 0; i < 64; i++) {
      const flips = getOthelloFlips(game.board ?? [], i, playerNum);
      if (flips.length > 0) map.set(i, flips);
    }
    return map;
  }, [game, myTurn, myMark]);

  const othelloHoverFlips = useMemo(() => {
    if (hoverCell === null) return new Set<number>();
    return new Set(othelloValidMap.get(hoverCell) ?? []);
  }, [hoverCell, othelloValidMap]);

  const dropTargetCell = useMemo(() => {
    if (
      !game ||
      game.gameType !== 'connect_four' ||
      game.status !== 'active' ||
      !myTurn ||
      hoverColumn === null ||
      !info
    ) {
      return -1;
    }
    return findDropTargetCell(
      game.board ?? [],
      hoverColumn,
      info.rows,
      info.columns,
    );
  }, [game, myTurn, hoverColumn, info]);

  const scoreMetrics = useMemo(() => {
    if (!game) return null;
    const b = game.board ?? [];
    if (game.gameType === 'memory_match') {
      return { x: `${b[16] ?? 0} cặp`, o: `${b[17] ?? 0} cặp` };
    }
    if (game.gameType === 'treasure_hunt') {
      return { x: `${b[36] ?? 0} điểm`, o: `${b[37] ?? 0} điểm` };
    }
    if (game.gameType === 'rps_showdown') {
      return { x: `${b[0] ?? 0} thắng`, o: `${b[1] ?? 0} thắng` };
    }
    if (game.gameType === 'pirate_roulette') {
      return { x: `${b[20] ?? 0} vàng`, o: `${b[21] ?? 0} vàng` };
    }
    if (game.gameType === 'sudoku_duel') {
      return { x: `${b[16] ?? 0} điểm`, o: `${b[17] ?? 0} điểm` };
    }
    if (game.gameType === 'group_bomb_pass') {
      return { x: `${b[16] ?? 0} điểm`, o: `${b[17] ?? 0} điểm` };
    }
    if (game.gameType === 'group_truth_dare') {
      return { x: `${b[12] ?? 0} điểm`, o: `${b[13] ?? 0} điểm` };
    }
    if (game.gameType === 'group_lucky_wheel') {
      return { x: `${b[16] ?? 0} điểm`, o: `${b[17] ?? 0} điểm` };
    }
    if (game.gameType === 'group_spy_hunt') {
      return { x: `${b[25] ?? 0} điểm`, o: `${b[26] ?? 0} điểm` };
    }
    if (game.gameType === 'group_heist_vault') {
      return { x: `${b[12] ?? 0} điểm`, o: `${b[13] ?? 0} điểm` };
    }
    if (game.gameType === 'group_quiz_arena') {
      return { x: `${b[0] ?? 0} điểm`, o: `${b[1] ?? 0} điểm` };
    }
    if (game.gameType === 'othello' || game.gameType === 'co_ganh') {
      return {
        x: `${b.filter((v) => v === 1).length} quân`,
        o: `${b.filter((v) => v === 2).length} quân`,
      };
    }
    if (
      game.gameType === 'checkers' ||
      game.gameType === 'chess' ||
      game.gameType === 'xiangqi'
    ) {
      return {
        x: `${b.filter((v) => v > 0).length} quân`,
        o: `${b.filter((v) => v < 0).length} quân`,
      };
    }
    return null;
  }, [game]);

  const mySideLabel = useMemo(() => {
    if (!game) return '';
    if (game.gameType === 'xiangqi')
      return myMark === 'X' ? 'Quân Đỏ' : 'Quân Đen';
    if (game.gameType === 'chess')
      return myMark === 'X' ? 'Quân Trắng' : 'Quân Đen';
    if (game.gameType === 'othello')
      return myMark === 'X' ? 'Quân Đen' : 'Quân Trắng';
    if (game.gameType === 'checkers' || game.gameType === 'co_ganh')
      return myMark === 'X' ? 'Quân Đỏ' : 'Quân Xanh';
    if (game.gameType === 'connect_four')
      return myMark === 'X' ? 'Đĩa Vàng' : 'Đĩa Đỏ';
    return `Lượt của bạn`;
  }, [game, myMark]);

  const statusHeadline = useMemo(() => {
    if (!game) return '';
    if (game.status === 'invited') {
      if (info?.groupOnly) {
        return sameId(game.xUserId, userId)
          ? 'Đang chờ các thành viên trong nhóm tham gia bàn chơi…'
          : `${names(game.xUserId)} vừa mở bàn ${info?.name} cho cả nhóm!`;
      }
      return sameId(game.xUserId, userId)
        ? `Đang chờ ${names(game.oUserId)} chấp nhận lời mời…`
        : `${names(game.xUserId)} mời bạn chơi ${info?.name}`;
    }
    if (game.status === 'active') {
      if (game.gameType === 'group_bomb_pass') {
        return myTurn
          ? 'Đến lượt bạn · Chọn cắt 1 sợi dây trên quả bom hẹn giờ!'
          : `Đang chờ ${names(opponentId)} cắt dây bom…`;
      }
      if (game.gameType === 'group_truth_dare') {
        return myTurn
          ? 'Đến lượt bạn · Bốc 1 phong bì Sự Thật hoặc Thử Thách!'
          : `Đang chờ ${names(opponentId)} bốc phong bì…`;
      }
      if (game.gameType === 'group_lucky_wheel') {
        return myTurn
          ? 'Đến lượt bạn · Mở 1 Rương Nhân Phẩm để thử vận may!'
          : `Đang chờ ${names(opponentId)} mở Rương Nhân Phẩm…`;
      }
      if (game.gameType === 'group_spy_hunt') {
        return myTurn
          ? 'Đến lượt bạn · Khám xét 1 phòng trong căn cứ để truy bắt Gián điệp!'
          : `Đang chờ ${names(opponentId)} khám xét căn cứ…`;
      }
      if (game.gameType === 'group_heist_vault') {
        return myTurn
          ? 'Đến lượt bạn · Chọn 1 ổ khóa và thử mật mã 1–4 để phá két sắt!'
          : `Đang chờ ${names(opponentId)} dò mã két sắt…`;
      }
      if (game.gameType === 'group_quiz_arena') {
        return myTurn
          ? 'Đến lượt bạn · Chọn đáp án đúng A, B, C hoặc D!'
          : `Đang chờ ${names(opponentId)} trả lời câu hỏi…`;
      }
      if (game.gameType === 'memory_match') {
        const firstPick = game.board[18] ?? -1;
        if (myTurn) {
          return firstPick >= 0
            ? 'Bạn đã mở thẻ thứ 1 · Hãy lật thẻ thứ 2 để ghép cặp!'
            : 'Đến lượt bạn · Hãy chọn lật 2 thẻ bài giống nhau!';
        }
        return `Đang chờ ${names(opponentId)} lật thẻ…`;
      }
      if (game.gameType === 'treasure_hunt') {
        return myTurn
          ? 'Đến lượt bạn · Chọn 1 ô đất để đào kho báu (chú ý số radar)!'
          : `Đang chờ ${names(opponentId)} đào kho báu…`;
      }
      if (game.gameType === 'rps_showdown') {
        return myTurn
          ? 'Đến lượt bạn · Hãy bí mật chọn Búa ✊, Bao ✋ hoặc Kéo ✌️!'
          : `${names(opponentId)} đang chọn chiêu…`;
      }
      if (game.gameType === 'pirate_roulette') {
        return myTurn
          ? 'Đến lượt bạn · Chọn 1 khe trống để cắm kiếm vào thùng rượu!'
          : `Đang chờ ${names(opponentId)} cắm kiếm…`;
      }
      if (game.gameType === 'sudoku_duel') {
        return myTurn
          ? selectedFrom !== null
            ? 'Hãy chọn số 1, 2, 3 hoặc 4 ở thanh bên dưới để điền vào ô!'
            : 'Đến lượt bạn · Chạm vào một ô trống (?) trên bảng để giải mã!'
          : `Đang chờ ${names(opponentId)} giải mã ô số…`;
      }
      if (myTurn) {
        return info?.stepMove
          ? selectedFrom !== null
            ? 'Chọn ô đích được đánh dấu sáng để di chuyển quân'
            : `Đến lượt bạn (${mySideLabel}) · Chạm vào quân cờ để đi`
          : `Đến lượt bạn đi (${mySideLabel})`;
      }
      return `Đang chờ ${names(opponentId)} suy nghĩ nước đi…`;
    }
    if (game.status === 'draw') return 'Bất phân thắng bại — Ván đấu hòa!';
    if (game.status === 'declined')
      return 'Lời mời chơi đã được hủy hoặc từ chối';
    const isTimeoutForfeit =
      game.status === 'forfeited' && game.forfeitReason === 'timeout';
    const loserId = game.winnerId
      ? sameId(game.winnerId, game.xUserId)
        ? game.oUserId
        : game.xUserId
      : opponentId;
    if (sameId(game.winnerId, userId)) {
      if (isTimeoutForfeit)
        return `Hết giờ! ${names(opponentId)} đã quá thời gian suy nghĩ — Bạn thắng!`;
      if (game.status === 'forfeited')
        return `Bạn thắng do ${names(opponentId)} đã đầu hàng!`;
      if (game.gameType === 'pirate_roulette')
        return `Chiến thắng! ${names(opponentId)} đã đâm trúng bẫy Hải Tặc!`;
      return 'Tuyệt vời! Bạn đã giành chiến thắng!';
    }
    if (isTimeoutForfeit)
      return `Hết thời gian suy nghĩ · ${names(game.winnerId ?? opponentId)} giành chiến thắng`;
    if (game.status === 'forfeited')
      return isParticipant
        ? `Bạn đã đầu hàng · ${names(game.winnerId ?? opponentId)} thắng`
        : `${names(loserId)} đã đầu hàng · ${names(game.winnerId ?? game.xUserId)} thắng`;
    if (game.gameType === 'pirate_roulette' && isParticipant)
      return `BÙM! Bạn đã đâm trúng khe bẫy làm Hải Tặc bật tung!`;
    return `${names(game.winnerId ?? opponentId)} đã chiến thắng ván này`;
  }, [
    game,
    userId,
    names,
    info,
    myTurn,
    isParticipant,
    opponentId,
    selectedFrom,
    mySideLabel,
  ]);

  const xPlayerName = game
    ? sameId(game.xUserId, userId)
      ? 'Bạn'
      : names(game.xUserId)
    : '';
  const oPlayerName = game
    ? sameId(game.oUserId, userId)
      ? 'Bạn'
      : names(game.oUserId)
    : '';

  function handleCellClick(cell: number) {
    if (!game || !info || busy || !myTurn) return;
    if (game.gameType === 'sudoku_duel') {
      if ((game.board[cell] ?? 0) === 0) {
        setSelectedFrom((prev) => (prev === cell ? null : cell));
      }
      return;
    }
    if (info.stepMove) {
      const value = game.board[cell] ?? 0;
      const own = isOwnCell(game.gameType, value, myMark);
      if (own) {
        setSelectedFrom((prev) => (prev === cell ? null : cell));
        return;
      }
      if (selectedFrom !== null && validStepTargets.has(cell)) {
        const from = selectedFrom;
        setSelectedFrom(null);
        void action(`/games/${game.id}/moves`, { from, cell });
      }
      return;
    }
    void action(`/games/${game.id}/moves`, { cell });
  }

  return (
    <div
      className="game-scrim"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={`caro-panel${
          game && !showCatalog
            ? ` panel-mode-${game.gameType}`
            : ' panel-catalog'
        }`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-title"
      >
        <header className="game-modal-header">
          <div className="game-header-title-wrap">
            {!showCatalog && isFinished && (
              <button
                type="button"
                className="game-back-pill"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setBrowsingCatalog(true);
                }}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                Chọn trò chơi khác
              </button>
            )}
            <span className="game-kicker">
              <Gamepad2 size={13} aria-hidden="true" />
              PINGPONG ARCADE
            </span>
            <h2 id="game-title">
              {showCatalog ? 'Trung tâm trò chơi' : info?.name}
            </h2>
          </div>
          <button
            type="button"
            className="game-icon-button"
            onClick={onClose}
            aria-label="Đóng trò chơi"
            title="Đóng (Esc)"
          >
            <UiIcon name="close" />
          </button>
        </header>

        <div className="game-modal-body">
          {error && (
            <div className="game-error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="game-error-dismiss"
                onClick={() => setError('')}
                aria-label="Đóng thông báo lỗi"
              >
                ✕
              </button>
            </div>
          )}

          {game === undefined ? (
            <div className="game-loading" role="status">
              <span className="game-loading-spinner" aria-hidden="true" />
              <p>Đang tải sảnh trò chơi…</p>
            </div>
          ) : showCatalog ? (
            <GameCatalog
              busy={busy}
              isGroup={isGroup}
              previousGame={isFinished ? game : null}
              onBackToPrevious={() => setBrowsingCatalog(false)}
              onInvite={(gameType) =>
                void action(`/conversations/${conversationId}/games`, {
                  gameType,
                })
              }
            />
          ) : (
            <div
              className={`game-arena${
                ['active', 'won', 'draw', 'forfeited'].includes(game.status)
                  ? ' is-split-layout'
                  : ''
              }`}
            >
              <div className="game-sidebar-hud">
                {/* Matchup Scoreboard */}
                <div
                  className="game-matchup-bar"
                  aria-label="Thông tin hai người chơi"
                >
                  <div
                    className={`game-player-card player-x${
                      game.status === 'active' && game.turn === 'X'
                        ? ' is-active-turn'
                        : ''
                    }${
                      sameId(game.winnerId, game.xUserId) ? ' is-winner' : ''
                    }`}
                  >
                    <span
                      className={`game-player-token token-x mode-${game.gameType}`}
                      aria-hidden="true"
                    >
                      {getPlayerBadgeIcon(game.gameType, 'X')}
                    </span>
                    <div className="game-player-meta">
                      <strong>
                        {xPlayerName}
                        {sameId(game.winnerId, game.xUserId) && (
                          <Crown
                            size={14}
                            className="winner-crown"
                            aria-label="Người chiến thắng"
                          />
                        )}
                      </strong>
                      <small>
                        {scoreMetrics
                          ? `${scoreMetrics.x} · ${
                              game.status === 'active' && game.turn === 'X'
                                ? 'Đang đi'
                                : 'Chờ lượt'
                            }`
                          : game.status === 'active' && game.turn === 'X'
                            ? 'Đang tới lượt'
                            : sameId(game.xUserId, userId)
                              ? 'Quân của bạn'
                              : 'Đối thủ'}
                      </small>
                    </div>
                  </div>

                  <div className="game-vs-divider">
                    <span className="game-vs-badge">
                      <Swords size={14} aria-hidden="true" />
                    </span>
                    <small>{game.moveCount} lượt</small>
                  </div>

                  <div
                    className={`game-player-card player-o${
                      game.status === 'active' && game.turn === 'O'
                        ? ' is-active-turn'
                        : ''
                    }${
                      sameId(game.winnerId, game.oUserId) ? ' is-winner' : ''
                    }`}
                  >
                    <div className="game-player-meta align-right">
                      <strong>
                        {sameId(game.winnerId, game.oUserId) && (
                          <Crown
                            size={14}
                            className="winner-crown"
                            aria-label="Người chiến thắng"
                          />
                        )}
                        {oPlayerName}
                      </strong>
                      <small>
                        {scoreMetrics
                          ? `${scoreMetrics.o} · ${
                              game.status === 'active' && game.turn === 'O'
                                ? 'Đang đi'
                                : 'Chờ lượt'
                            }`
                          : game.status === 'active' && game.turn === 'O'
                            ? 'Đang tới lượt'
                            : sameId(game.oUserId, userId)
                              ? 'Quân của bạn'
                              : 'Đối thủ'}
                      </small>
                    </div>
                    <span
                      className={`game-player-token token-o mode-${game.gameType}`}
                      aria-hidden="true"
                    >
                      {getPlayerBadgeIcon(game.gameType, 'O')}
                    </span>
                  </div>
                </div>

                {/* Live Turn Thinking Timer */}
                {game.status === 'active' && (
                  <div
                    className={`game-turn-clock${
                      remainingSeconds <= 8
                        ? ' is-danger'
                        : remainingSeconds <= 15
                          ? ' is-warning'
                          : ''
                    }${myTurn ? ' is-my-clock' : ''}`}
                    role="timer"
                    aria-label="Thời gian suy nghĩ mỗi lượt"
                  >
                    <div className="game-turn-clock-top">
                      <span className="game-turn-clock-label">
                        <Clock size={14} aria-hidden="true" />
                        {myTurn
                          ? 'Thời gian suy nghĩ của bạn'
                          : `Thời gian của ${names(opponentId)}`}
                      </span>
                      <strong className="game-turn-clock-value">
                        {remainingSeconds}s / {turnLimitSeconds}s
                      </strong>
                    </div>
                    <div className="game-turn-clock-track" aria-hidden="true">
                      <div
                        className="game-turn-clock-fill"
                        style={{
                          width: `${Math.max(
                            0,
                            Math.min(
                              100,
                              (remainingSeconds / turnLimitSeconds) * 100,
                            ),
                          )}%`,
                        }}
                      />
                    </div>
                    <small className="game-turn-clock-hint">
                      Hết giờ không đi nước mới sẽ tự động bị xử thua
                    </small>
                  </div>
                )}

                {/* Status Banner */}
                <div
                  className={`game-status status-${game.status}${
                    myTurn ? ' is-my-turn' : ''
                  }${sameId(game.winnerId, userId) ? ' is-victory' : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  <div className="game-status-main">
                    {game.status === 'won' || game.status === 'forfeited' ? (
                      <Trophy size={18} aria-hidden="true" />
                    ) : game.status === 'active' && myTurn ? (
                      <Sparkles size={18} aria-hidden="true" />
                    ) : null}
                    <span>{statusHeadline}</span>
                  </div>
                  {info && (
                    <small className="game-rule-pill">{info.winRule}</small>
                  )}
                </div>

                {/* Active Prompt Card for Group Truth or Dare */}
                <GameRules key={game.id} gameType={game.gameType} />
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'group_truth_dare' && (
                    <div className="truth-dare-banner">
                      {(game.board[14] ?? 0) > 0 &&
                      TRUTH_DARE_PROMPTS[game.board[14]!] ? (
                        <>
                          <span
                            className={`td-badge td-${TRUTH_DARE_PROMPTS[game.board[14]!]!.kind}`}
                          >
                            {TRUTH_DARE_PROMPTS[game.board[14]!]!.badge} · Người
                            rút:{' '}
                            {(game.board[15] ?? 1) === 1
                              ? xPlayerName
                              : oPlayerName}
                          </span>
                          <p>{TRUTH_DARE_PROMPTS[game.board[14]!]!.text}</p>
                        </>
                      ) : (
                        <p>
                          💌 Chọn mở một phong bì bên phải để nhận câu hỏi{' '}
                          <strong>Sự Thật (+15đ)</strong> hoặc{' '}
                          <strong>Thử Thách (+25đ)</strong>!
                        </p>
                      )}
                    </div>
                  )}

                {/* Helper Legend for Group Lucky Wheel */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'group_lucky_wheel' && (
                    <div className="game-helper-bar">
                      <span>👑 Vương miện: +50đ</span>
                      <span>💎 Kim cương: +30đ</span>
                      <span>🧧 Lì xì: +15đ</span>
                      <span>🍀 Cỏ 4 lá: +10đ</span>
                      <span>🌀 Hố đen: -15đ</span>
                      <strong>Lượt {game.moveCount}/10</strong>
                    </div>
                  )}

                {/* Helper Legend for Group Spy Hunt */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'group_spy_hunt' && (
                    <div className="game-helper-bar">
                      <span>🕵️ Gián điệp: +5đ</span>
                      <span>📂 Hồ sơ mật: +2đ</span>
                      <span>📡 Radar: báo mục tiêu lân cận</span>
                      <span>🚨 Bẫy báo động: -2đ</span>
                      <strong>Còn {game.board[27] ?? 0} mục tiêu</strong>
                    </div>
                  )}

                {/* Helper Legend for Treasure Hunt */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'treasure_hunt' && (
                    <div className="game-helper-bar">
                      <span>💎 Kim cương: +4đ</span>
                      <span>💰 Túi vàng: +2đ</span>
                      <span>🧭 Số Radar: báo kho báu quanh ô</span>
                      <span>💣 Bom: -2đ</span>
                      <strong>Còn {game.board[38] ?? 0} kho báu</strong>
                    </div>
                  )}

                {/* Sudoku Number Picker Bar */}
                {game.status === 'active' &&
                  game.gameType === 'sudoku_duel' && (
                    <div className="sudoku-numpad">
                      <span>
                        {selectedFrom !== null
                          ? `Điền số cho ô hàng ${Math.floor(selectedFrom / 4) + 1}, cột ${(selectedFrom % 4) + 1}:`
                          : 'Chọn 1 ô trống (?) trên bảng rồi bấm số:'}
                      </span>
                      <div className="sudoku-numpad-buttons">
                        {[1, 2, 3, 4].map((num) => (
                          <button
                            key={num}
                            type="button"
                            className="sudoku-num-btn"
                            disabled={busy || !myTurn || selectedFrom === null}
                            onClick={() => {
                              if (selectedFrom === null) return;
                              const targetCell = selectedFrom;
                              setSelectedFrom(null);
                              void action(`/games/${game.id}/moves`, {
                                from: targetCell,
                                cell: num,
                              });
                            }}
                          >
                            {num}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                {/* Active Game Footer Controls */}
                {game.status === 'active' && isParticipant && (
                  <div className="game-active-footer">
                    {!confirmForfeit ? (
                      <button
                        type="button"
                        className="game-text-button"
                        disabled={busy}
                        onClick={() => setConfirmForfeit(true)}
                      >
                        <Flag size={15} aria-hidden="true" />
                        Xin đầu hàng
                      </button>
                    ) : (
                      <div className="game-forfeit-confirm" role="alert">
                        <span>Bạn chắc chắn muốn nhận thua ván này?</span>
                        <div className="game-forfeit-actions">
                          <button
                            type="button"
                            className="game-danger-button"
                            disabled={busy}
                            onClick={() =>
                              void action(`/games/${game.id}/forfeit`)
                            }
                          >
                            Xác nhận đầu hàng
                          </button>
                          <button
                            type="button"
                            className="game-secondary"
                            disabled={busy}
                            onClick={() => setConfirmForfeit(false)}
                          >
                            Tiếp tục chơi
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Post-match Actions */}
                {['won', 'draw', 'forfeited'].includes(game.status) && (
                  <div className="game-postmatch-actions">
                    <button
                      type="button"
                      className="game-secondary"
                      disabled={busy}
                      onClick={() => {
                        setError('');
                        setBrowsingCatalog(true);
                      }}
                    >
                      Đổi trò chơi
                    </button>
                    <button
                      type="button"
                      className="game-primary game-rematch"
                      disabled={busy}
                      onClick={() =>
                        void action(`/conversations/${conversationId}/games`, {
                          gameType: game.gameType,
                        })
                      }
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      Mời chơi ván mới
                    </button>
                  </div>
                )}
              </div>

              <div className="game-main-stage">
                {/* Invitation State */}
                {game.status === 'invited' && (
                  <div className="game-invite-stage">
                    <div className="game-invite-hero">
                      <GameMiniIllustration gameType={game.gameType} />
                      <div className="game-invite-stage-copy">
                        <h3>{info?.name}</h3>
                        <p>{info?.description}</p>
                      </div>
                    </div>
                    {(() => {
                      const canAcceptInvite = info?.groupOnly
                        ? !sameId(game.xUserId, userId)
                        : sameId(game.oUserId, userId);
                      const canDeclineInvite = info?.groupOnly
                        ? sameId(game.xUserId, userId) || canManageGroup
                        : sameId(game.xUserId, userId) ||
                          sameId(game.oUserId, userId);
                      if (canAcceptInvite) {
                        return (
                          <div className="game-actions">
                            {canDeclineInvite && (
                              <button
                                type="button"
                                className="game-secondary"
                                disabled={busy}
                                onClick={() =>
                                  void action(`/games/${game.id}/decline`)
                                }
                              >
                                {info?.groupOnly ? 'Hủy lời mời' : 'Từ chối'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="game-primary"
                              disabled={busy}
                              onClick={() =>
                                void action(`/games/${game.id}/accept`)
                              }
                            >
                              {info?.groupOnly
                                ? 'Tham gia bàn nhóm'
                                : 'Chấp nhận & vào chơi'}
                            </button>
                          </div>
                        );
                      }
                      if (canDeclineInvite) {
                        return (
                          <div className="game-actions">
                            <button
                              type="button"
                              className="game-secondary"
                              disabled={busy}
                              onClick={() =>
                                void action(`/games/${game.id}/decline`)
                              }
                            >
                              Hủy lời mời / Đổi trò chơi
                            </button>
                          </div>
                        );
                      }
                      return null;
                    })()}
                  </div>
                )}

                {/* Declined State */}
                {game.status === 'declined' && (
                  <div className="game-declined-stage">
                    <p>
                      Ván <strong>{info?.name}</strong> chưa bắt đầu. Bạn có thể
                      mời lại hoặc chọn một trò chơi khác để thử sức cùng bạn
                      bè!
                    </p>
                    <div className="game-postmatch-actions">
                      <button
                        type="button"
                        className="game-secondary"
                        disabled={busy}
                        onClick={() => setBrowsingCatalog(true)}
                      >
                        Chọn trò chơi khác
                      </button>
                      <button
                        type="button"
                        className="game-primary"
                        disabled={busy}
                        onClick={() =>
                          void action(
                            `/conversations/${conversationId}/games`,
                            {
                              gameType: game.gameType,
                            },
                          )
                        }
                      >
                        <RotateCcw size={16} aria-hidden="true" />
                        Mời lại {info?.name}
                      </button>
                    </div>
                  </div>
                )}

                {/* SPECIAL STAGE 1: Oẳn Tù Tì Đại Chiến (rps_showdown) */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'rps_showdown' && (
                    <RpsShowdownStage
                      game={game}
                      myTurn={myTurn}
                      busy={busy}
                      xPlayerName={xPlayerName}
                      oPlayerName={oPlayerName}
                      onPickHand={(handIdx) =>
                        void action(`/games/${game.id}/moves`, {
                          cell: handIdx,
                        })
                      }
                    />
                  )}

                {/* SPECIAL STAGE 2: Hải Tặc Đâm Thùng (pirate_roulette) */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'pirate_roulette' && (
                    <PirateRouletteStage
                      game={game}
                      myTurn={myTurn}
                      busy={busy}
                      onStabSlot={(slot) =>
                        void action(`/games/${game.id}/moves`, { cell: slot })
                      }
                    />
                  )}

                {/* SPECIAL STAGE 3: Chuyền Bom Hẹn Giờ Nhóm (group_bomb_pass) */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'group_bomb_pass' && (
                    <GroupBombPassStage
                      game={game}
                      myTurn={myTurn}
                      busy={busy}
                      onCutWire={(wire) =>
                        void action(`/games/${game.id}/moves`, { cell: wire })
                      }
                    />
                  )}

                {/* SPECIAL STAGE 4: Phi Vụ Phá Két Sắt Nhóm (group_heist_vault) */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'group_heist_vault' && (
                    <GroupHeistVaultStage
                      game={game}
                      myTurn={myTurn}
                      busy={busy}
                      onCrackDigit={(lockIdx, digit) =>
                        void action(`/games/${game.id}/moves`, {
                          from: lockIdx,
                          cell: digit,
                        })
                      }
                    />
                  )}

                {/* SPECIAL STAGE 5: Đấu Trường Đố Vui Nhóm (group_quiz_arena) */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  game.gameType === 'group_quiz_arena' && (
                    <GroupQuizArenaStage
                      game={game}
                      myTurn={myTurn}
                      busy={busy}
                      onAnswer={(optIdx) =>
                        void action(`/games/${game.id}/moves`, { cell: optIdx })
                      }
                    />
                  )}

                {/* Standard & Puzzle Grid Boards */}
                {['active', 'won', 'draw', 'forfeited'].includes(game.status) &&
                  info &&
                  game.gameType !== 'rps_showdown' &&
                  game.gameType !== 'pirate_roulette' &&
                  game.gameType !== 'group_bomb_pass' &&
                  game.gameType !== 'group_heist_vault' &&
                  game.gameType !== 'group_quiz_arena' && (
                    <div
                      className={`game-board-frame frame-${game.gameType}`}
                      onMouseLeave={() => {
                        setHoverColumn(null);
                        setHoverCell(null);
                      }}
                    >
                      <div
                        className={
                          game.gameType === 'caro'
                            ? 'caro-board-wrap'
                            : 'game-board-stage'
                        }
                      >
                        <div
                          className={`caro-board board-${game.gameType}${
                            myTurn ? ' is-interactive' : ''
                          }`}
                          role="grid"
                          aria-label={`Bàn chơi ${info.name}`}
                          style={{
                            gridTemplateColumns:
                              game.gameType === 'caro'
                                ? `repeat(${info.columns}, minmax(28px, 1fr))`
                                : `repeat(${info.columns}, minmax(0, 1fr))`,
                            gridTemplateRows:
                              game.gameType === 'caro'
                                ? `repeat(${info.rows}, minmax(28px, 1fr))`
                                : `repeat(${info.rows}, minmax(0, 1fr))`,
                          }}
                        >
                          {game.gameType === 'xiangqi' && (
                            <XiangqiBoardOverlay />
                          )}
                          {game.gameType === 'co_ganh' && (
                            <CoGanhBoardOverlay />
                          )}

                          {Array.from(
                            { length: info.rows * info.columns },
                            (_, cell) => {
                              const value = game.board[cell] ?? 0;
                              const row = Math.floor(cell / info.columns);
                              const col = cell % info.columns;
                              const isDarkSquare = (row + col) % 2 === 1;
                              const isWinning = winningCells.has(cell);
                              const isLastMove = lastMoveCells.has(cell);
                              const isSelected = selectedFrom === cell;
                              const isValidTarget = validStepTargets.has(cell);
                              const ownPiece = isOwnCell(
                                game.gameType,
                                value,
                                myMark,
                              );
                              const isOthelloValid = othelloValidMap.has(cell);
                              const isOthelloFlip = othelloHoverFlips.has(cell);

                              const isColHover =
                                game.gameType === 'connect_four' &&
                                myTurn &&
                                hoverColumn === col;
                              const isDropTarget =
                                game.gameType === 'connect_four' &&
                                dropTargetCell === cell;

                              const canClick =
                                !busy &&
                                myTurn &&
                                (info.stepMove
                                  ? ownPiece || isValidTarget
                                  : game.gameType === 'connect_four'
                                    ? !game.board[col]
                                    : game.gameType === 'othello'
                                      ? isOthelloValid
                                      : game.gameType === 'memory_match' ||
                                          game.gameType === 'treasure_hunt' ||
                                          game.gameType === 'sudoku_duel'
                                        ? value === 0 ||
                                          (game.gameType === 'memory_match' &&
                                            (game.board[18] ?? -1) === -1 &&
                                            ((game.board[19] ?? -1) === cell ||
                                              (game.board[20] ?? -1) === cell))
                                        : !value);

                              return (
                                <button
                                  key={cell}
                                  type="button"
                                  role="gridcell"
                                  className={[
                                    value
                                      ? value > 0
                                        ? `mark-${value} side-x`
                                        : `mark-neg-${Math.abs(value)} side-o`
                                      : 'is-empty',
                                    (game.gameType === 'chess' ||
                                      game.gameType === 'checkers') &&
                                    isDarkSquare
                                      ? 'sq-dark'
                                      : 'sq-light',
                                    game.gameType === 'sudoku_duel' &&
                                    ((row < 2 && col < 2) ||
                                      (row >= 2 && col >= 2))
                                      ? 'sudoku-box-alt'
                                      : '',
                                    isWinning ? 'is-winning-cell' : '',
                                    isLastMove ? 'is-last-move' : '',
                                    isSelected ? 'is-selected-piece' : '',
                                    isValidTarget
                                      ? value
                                        ? 'is-capture-target'
                                        : 'is-move-target'
                                      : '',
                                    isOthelloValid ? 'is-othello-valid' : '',
                                    isOthelloFlip ? 'is-othello-flip' : '',
                                    isColHover ? 'is-col-hover' : '',
                                    isDropTarget
                                      ? `is-drop-target preview-${myMark.toLowerCase()}`
                                      : '',
                                    !value &&
                                    myTurn &&
                                    (game.gameType === 'caro' ||
                                      game.gameType === 'tic_tac_toe')
                                      ? `hover-preview-${myMark.toLowerCase()}`
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ')}
                                  aria-label={`Hàng ${row + 1}, cột ${col + 1}`}
                                  disabled={!canClick}
                                  onMouseEnter={() => {
                                    setHoverCell(cell);
                                    if (game.gameType === 'connect_four') {
                                      setHoverColumn(col);
                                    }
                                  }}
                                  onClick={() => handleCellClick(cell)}
                                >
                                  {renderCellContent(
                                    game.gameType,
                                    value,
                                    game.id,
                                  )}
                                </button>
                              );
                            },
                          )}
                        </div>
                      </div>
                    </div>
                  )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
