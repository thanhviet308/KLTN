import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Conversation } from '../database/entities/conversation.entity';
import { ConversationMember } from '../database/entities/conversation-member.entity';
import { ConversationMemberPeriod } from '../database/entities/conversation-member-period.entity';
import { Friendship } from '../database/entities/friendship.entity';
import { GameSession } from '../database/entities/game-session.entity';
import { Message } from '../database/entities/message.entity';
import { MessageRequest } from '../database/entities/message-request.entity';
import { RealtimeEvents } from '../realtime/realtime-events.module';
import {
  BOARD_DIMS,
  GAME_TITLES,
  GROUP_GAME_TYPES,
  GROUP_QUIZ_ANSWERS,
  TURN_LIMIT_SECONDS,
  fail,
  initialBoard,
  sanitizePublicBoard,
  type GameType,
} from './game-catalog';
import {
  applyCoGanhCaptures,
  getOthelloFlips,
  hasAnyCheckersMove,
  hasAnyOthelloMove,
  isValidCheckersMove,
  isValidChessMove,
  isValidCoGanhMove,
  isValidXiangqiMove,
} from './game-board-rules';
@Injectable()
export class GamesService implements OnModuleInit, OnModuleDestroy {
  private static readonly MAX_TIMED_OUT_GAMES = 2000;
  private constraintEnsured = false;
  private readonly turnTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly timedOutGames = new Set<string>();

  constructor(
    @Inject(DataSource) private readonly db: DataSource,
    @Inject(RealtimeEvents) private readonly events: RealtimeEvents,
  ) {}

  async onModuleInit() {
    await this.ensureConstraint().catch(() => {});
  }

  onModuleDestroy() {
    for (const timer of this.turnTimers.values()) {
      clearTimeout(timer);
    }
    this.turnTimers.clear();
  }

  private markTimedOutGame(id: string) {
    this.timedOutGames.delete(id);
    while (this.timedOutGames.size >= GamesService.MAX_TIMED_OUT_GAMES) {
      const oldest = this.timedOutGames.values().next().value;
      if (oldest === undefined) break;
      this.timedOutGames.delete(oldest);
    }
    this.timedOutGames.add(id);
  }

  private async ensureConstraint() {
    this.constraintEnsured = true;
  }

  private view(game: GameSession) {
    const turnLimitSeconds = TURN_LIMIT_SECONDS[game.gameType] ?? 30;
    const turnStartedAt = (
      game.updatedAt ??
      game.createdAt ??
      new Date()
    ).toISOString();
    const forfeitReason =
      game.status === 'forfeited'
        ? this.timedOutGames.has(game.id)
          ? ('timeout' as const)
          : ('surrender' as const)
        : undefined;
    return {
      game: {
        ...game,
        board: sanitizePublicBoard(game),
        turnLimitSeconds,
        turnStartedAt,
        forfeitReason,
      },
    };
  }

  private scheduleTurnTimer(game: GameSession) {
    const prev = this.turnTimers.get(game.id);
    if (prev) {
      clearTimeout(prev);
      this.turnTimers.delete(game.id);
    }
    if (game.status !== 'active') return;
    const limitSec = TURN_LIMIT_SECONDS[game.gameType] ?? 30;
    const refTime = (game.updatedAt ?? game.createdAt ?? new Date()).getTime();
    const elapsedMs = Date.now() - refTime;
    const delayMs = Math.max(250, limitSec * 1000 - elapsedMs + 300);
    const timer = setTimeout(() => {
      this.turnTimers.delete(game.id);
      void this.expireTurnIfOverdue(game.id).catch(() => {});
    }, delayMs);
    timer.unref?.();
    this.turnTimers.set(game.id, timer);
  }

  private async expireTurnIfOverdue(id: string): Promise<GameSession | null> {
    let didExpire = false;
    const updated = await this.db.transaction(async (manager) => {
      const row = await manager
        .getRepository(GameSession)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row) return null;
      if (row.status !== 'active') return row;
      const limitSec = TURN_LIMIT_SECONDS[row.gameType] ?? 30;
      const refTime = (row.updatedAt ?? row.createdAt ?? new Date()).getTime();
      const elapsedMs = Date.now() - refTime;
      if (elapsedMs < limitSec * 1000 - 1200) {
        return row;
      }
      row.status = 'forfeited';
      row.winnerId = row.turn === 'X' ? row.oUserId : row.xUserId;
      row.finishedAt = new Date();
      this.markTimedOutGame(row.id);
      didExpire = true;
      return manager.getRepository(GameSession).save(row);
    });
    if (!updated) return null;
    if (didExpire) {
      await this.publish('', updated);
    } else if (updated.status === 'active') {
      this.scheduleTurnTimer(updated);
    }
    return updated;
  }

  private async publish(actorId: string, game: GameSession) {
    this.scheduleTurnTimer(game);
    const result = this.view(game);
    const members = await this.db
      .getRepository(ConversationMember)
      .findBy({ conversationId: game.conversationId });
    const targetUserIds =
      members.length > 0
        ? members.map((m) => m.userId).filter((uid) => uid !== actorId)
        : [game.xUserId, game.oUserId].filter((uid) => uid !== actorId);
    this.events.publish({
      name: 'game:updated',
      actorId,
      conversationId: game.conversationId,
      targetUserIds,
      payload: result,
    });
    return result;
  }

  private async member(
    manager: EntityManager,
    conversationId: string,
    userId: string,
  ) {
    const conv = await manager.getRepository(Conversation).findOneBy({
      id: conversationId,
      deletedAt: IsNull(),
    });
    if (!conv) {
      fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');
    }
    const activePeriod = await manager
      .getRepository(ConversationMemberPeriod)
      .findOneBy({
        conversationId,
        userId,
        leftAt: IsNull(),
      });
    if (!activePeriod) {
      fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');
    }
    const member = await manager
      .getRepository(ConversationMember)
      .findOneBy({ conversationId, userId });
    if (!member)
      fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');
    return member;
  }

  async current(userId: string, conversationId: string) {
    await this.member(this.db.manager, conversationId, userId);
    let game = await this.db.getRepository(GameSession).findOne({
      where: { conversationId },
      order: { createdAt: 'DESC' },
    });
    if (game && game.status === 'active') {
      const limitSec = TURN_LIMIT_SECONDS[game.gameType] ?? 30;
      const refTime = (
        game.updatedAt ??
        game.createdAt ??
        new Date()
      ).getTime();
      if (Date.now() - refTime >= limitSec * 1000) {
        game = (await this.expireTurnIfOverdue(game.id)) ?? game;
      } else {
        this.scheduleTurnTimer(game);
      }
    }
    return { game: game ? this.view(game).game : null };
  }

  async timeout(userId: string, id: string) {
    const existing = await this.db.getRepository(GameSession).findOneBy({ id });
    if (!existing) fail(404, 'GAME_NOT_FOUND', 'Game was not found');
    await this.member(this.db.manager, existing.conversationId, userId);
    const resolved = (await this.expireTurnIfOverdue(id)) ?? existing;
    return this.view(resolved);
  }

  async create(userId: string, conversationId: string, gameType: GameType) {
    await this.ensureConstraint().catch(() => {});
    const game = await this.db.transaction(async (manager) => {
      await manager.query(
        "EXEC sp_getapplock @Resource = @0, @LockMode = 'Exclusive', @LockOwner = 'Transaction'",
        [`game:${conversationId}`],
      );
      const conversation = await manager
        .getRepository(Conversation)
        .findOneBy({ id: conversationId });
      await this.member(manager, conversationId, userId);
      if (!conversation)
        fail(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found');

      if (conversation.type === 'self')
        fail(
          400,
          'CLOUD_GAME_FORBIDDEN',
          'Cannot start games in personal Cloud',
        );
      const isGroupGame = GROUP_GAME_TYPES.has(gameType);
      let opponentId: string | null | undefined;

      if (conversation.type === 'group') {
        if (!isGroupGame) {
          fail(
            400,
            'GAME_GROUP_ONLY',
            'Trong nhóm chỉ hỗ trợ các trò chơi dành riêng cho nhóm',
          );
        }
        const activePeriods = await manager
          .getRepository(ConversationMemberPeriod)
          .findBy({ conversationId, leftAt: IsNull() });
        const otherPeriod = activePeriods.find(
          (p) => p.userId.toLowerCase() !== userId.toLowerCase(),
        );
        if (!otherPeriod) {
          fail(
            400,
            'GAME_GROUP_NEEDS_MEMBERS',
            'Nhóm cần ít nhất 2 thành viên để mở trò chơi nhóm',
          );
        }
        opponentId = otherPeriod.userId;
      } else {
        if (isGroupGame) {
          fail(
            400,
            'GAME_GROUP_ONLY',
            'Trò chơi này chỉ dành cho cuộc trò chuyện nhóm',
          );
        }
        const friendship = await manager.getRepository(Friendship).findOneBy({
          pairLowId: conversation.directUserLowId!,
          pairHighId: conversation.directUserHighId!,
          status: 'accepted',
        });
        const acceptedRequest = friendship
          ? null
          : await manager.getRepository(MessageRequest).findOneBy({
              pairLowId: conversation.directUserLowId!,
              pairHighId: conversation.directUserHighId!,
              status: 'accepted',
            });
        if (!friendship && !acceptedRequest) {
          fail(
            403,
            'MESSAGING_PERMISSION_REQUIRED',
            'Cần kết bạn hoặc được chấp nhận tin nhắn chờ trước khi mời chơi trò chơi.',
          );
        }
        opponentId =
          conversation.directUserLowId === userId
            ? conversation.directUserHighId
            : conversation.directUserLowId;
        if (!opponentId)
          fail(400, 'GAME_DIRECT_ONLY', 'Opponent was not found');
        await this.member(manager, conversationId, opponentId);
      }

      const open = await manager
        .getRepository(GameSession)
        .createQueryBuilder('game')
        .where('game.conversationId = :conversationId', { conversationId })
        .andWhere("game.status IN ('invited','active')")
        .setLock('pessimistic_write')
        .getOne();
      let expiredOpen: GameSession | undefined;
      if (open && open.status === 'active') {
        const limitSec = TURN_LIMIT_SECONDS[open.gameType] ?? 30;
        const refTime = (
          open.updatedAt ??
          open.createdAt ??
          new Date()
        ).getTime();
        if (Date.now() - refTime >= limitSec * 1000) {
          open.status = 'forfeited';
          open.winnerId = open.turn === 'X' ? open.oUserId : open.xUserId;
          open.finishedAt = new Date();
          this.markTimedOutGame(open.id);
          expiredOpen = await manager.getRepository(GameSession).save(open);
        }
      }
      if (open && (open.status === 'invited' || open.status === 'active'))
        fail(409, 'GAME_ALREADY_OPEN', 'An open game already exists');
      const savedGame = await manager.getRepository(GameSession).save({
        conversationId,
        gameType,
        xUserId: userId,
        oUserId: opponentId,
        board: initialBoard(gameType),
      });

      const seqRows: { last_message_sequence: string }[] = await manager.query(
        `UPDATE conversations
         SET last_message_sequence = last_message_sequence + 1,
             updated_at = SYSDATETIMEOFFSET()
         OUTPUT CAST(INSERTED.last_message_sequence AS NVARCHAR(30)) AS last_message_sequence
         WHERE id = @0`,
        [conversationId],
      );
      const sequence = seqRows[0]?.last_message_sequence;
      let inviteMessage: Message | undefined;
      if (sequence) {
        const title = GAME_TITLES[gameType] ?? 'Trò chơi';
        const inviteText = isGroupGame
          ? `Đã mở bàn chơi nhóm "${title}" — Bấm vào để tham gia ngay!`
          : `Đã gửi lời mời chơi "${title}" — Bấm vào để chấp nhận & vào bàn!`;
        inviteMessage = await manager.getRepository(Message).save({
          conversationId,
          senderId: userId,
          clientMessageId: savedGame.id,
          sequence,
          type: 'text',
          body: `🎮 [GAME_INVITE:${gameType}:${savedGame.id}] ${inviteText}`,
          content: null,
        });
      }

      return { savedGame, inviteMessage, expiredOpen };
    });

    if (game.expiredOpen) {
      await this.publish('', game.expiredOpen);
    }

    if (game.inviteMessage) {
      const msg = game.inviteMessage;
      this.events.publish({
        name: 'message:created',
        conversationId,
        messageId: msg.id,
        payload: {
          id: msg.id,
          conversationId: msg.conversationId,
          senderId: msg.senderId,
          clientMessageId: msg.clientMessageId,
          sequence: msg.sequence,
          type: msg.type,
          body: msg.body,
          content: msg.content,
          createdAt: msg.createdAt,
          editedAt: msg.editedAt,
          deletedAt: msg.deletedAt,
          spam: null,
        },
      });
    }

    return this.publish(userId, game.savedGame);
  }

  private async update(
    userId: string,
    id: string,
    action: (game: GameSession, role: string) => void,
  ) {
    const game = await this.db.transaction(async (manager) => {
      const row = await manager
        .getRepository(GameSession)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!row) fail(404, 'GAME_NOT_FOUND', 'Game was not found');
      const actorMember = await this.member(
        manager,
        row.conversationId,
        userId,
      );
      if (
        !GROUP_GAME_TYPES.has(row.gameType) &&
        row.xUserId !== userId &&
        row.oUserId !== userId
      ) {
        fail(404, 'GAME_NOT_FOUND', 'Game was not found');
      }
      action(row, actorMember.role);
      row.updatedAt = new Date();
      return manager.getRepository(GameSession).save(row);
    });
    return this.publish(userId, game);
  }

  accept(userId: string, id: string) {
    return this.update(userId, id, (game) => {
      const isGroupGame = GROUP_GAME_TYPES.has(game.gameType);
      if (isGroupGame) {
        if (game.xUserId === userId)
          fail(
            403,
            'GAME_FORBIDDEN',
            'Waiting for another group member to join',
          );
        game.oUserId = userId;
      } else if (game.oUserId !== userId) {
        fail(403, 'GAME_FORBIDDEN', 'Only the invited player can accept');
      }
      if (game.status !== 'invited')
        fail(409, 'GAME_STATE_CONFLICT', 'Game invitation is no longer open');
      game.status = 'active';
      if (!game.board || game.board.length === 0) {
        game.board = initialBoard(game.gameType);
      }
    });
  }

  decline(userId: string, id: string) {
    return this.update(userId, id, (game, role) => {
      const isGroupGame = GROUP_GAME_TYPES.has(game.gameType);
      if (isGroupGame) {
        if (game.xUserId !== userId && role !== 'owner' && role !== 'admin') {
          fail(
            403,
            'GAME_FORBIDDEN',
            'Chỉ người tạo bàn hoặc quản trị viên nhóm mới có thể hủy lời mời.',
          );
        }
      } else if (game.oUserId !== userId && game.xUserId !== userId) {
        fail(409, 'GAME_STATE_CONFLICT', 'Game invitation is no longer open');
      }
      if (game.status !== 'invited')
        fail(409, 'GAME_STATE_CONFLICT', 'Game invitation is no longer open');
      game.status = 'declined';
      game.finishedAt = new Date();
    });
  }

  forfeit(userId: string, id: string) {
    return this.update(userId, id, (game) => {
      if (game.status !== 'active')
        fail(409, 'GAME_STATE_CONFLICT', 'Game is not active');
      if (game.xUserId !== userId && game.oUserId !== userId) {
        fail(
          403,
          'GAME_FORBIDDEN',
          'Chỉ người đang tham gia ván đấu mới có thể đầu hàng.',
        );
      }
      this.timedOutGames.delete(game.id);
      game.status = 'forfeited';
      game.winnerId = game.xUserId === userId ? game.oUserId : game.xUserId;
      game.finishedAt = new Date();
    });
  }

  move(userId: string, id: string, cell: number, from?: number) {
    return this.update(userId, id, (game) => {
      if (game.status !== 'active')
        fail(409, 'GAME_STATE_CONFLICT', 'Game is not active');
      const isGroupGame = GROUP_GAME_TYPES.has(game.gameType);
      let mark: 'X' | 'O' | undefined;
      if (game.xUserId === userId) {
        mark = 'X';
      } else if (isGroupGame || game.oUserId === userId) {
        mark = 'O';
        if (isGroupGame && game.turn === 'O') {
          game.oUserId = userId;
        }
      }
      if (!mark || game.turn !== mark)
        fail(409, 'GAME_NOT_YOUR_TURN', 'It is not your turn');

      const dim = BOARD_DIMS[game.gameType];
      const maxCells = dim.rows * dim.columns;
      const board = [...(game.board ?? [])];

      const playerNum = mark === 'X' ? 1 : 2;
      const sign: 1 | -1 = mark === 'X' ? 1 : -1;
      const opponentId = mark === 'X' ? game.oUserId : game.xUserId;

      // 1. MEMORY MATCH (Lật hình trí nhớ 4x4)
      if (game.gameType === 'memory_match') {
        if (cell < 0 || cell >= 16)
          fail(400, 'GAME_CELL_INVALID', 'Invalid card');
        const firstPick = board[18] ?? -1;
        // Clear previous turn's mismatched pair if starting a new pick
        if (firstPick === -1 && (board[19] ?? -1) >= 0) {
          const misA = board[19]!;
          const misB = board[20]!;
          if (misA >= 0 && misA < 16 && (board[misA] ?? 0) > 10)
            board[misA] = 0;
          if (misB >= 0 && misB < 16 && (board[misB] ?? 0) > 10)
            board[misB] = 0;
          board[19] = -1;
          board[20] = -1;
        }
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Card is already flipped');

        const secretVal = board[21 + cell] ?? 1;
        if (firstPick === -1) {
          board[cell] = secretVal + 10;
          board[18] = cell;
          game.board = board;
          return;
        }

        const firstVal = board[21 + firstPick] ?? 1;
        board[18] = -1;
        game.moveCount++;

        if (firstVal === secretVal) {
          // Matched pair!
          board[firstPick] = firstVal;
          board[cell] = secretVal;
          const scoreIdx = mark === 'X' ? 16 : 17;
          board[scoreIdx] = (board[scoreIdx] ?? 0) + 1;

          const totalPairs = (board[16] ?? 0) + (board[17] ?? 0);
          if (totalPairs >= 8) {
            game.finishedAt = new Date();
            if ((board[16] ?? 0) === (board[17] ?? 0)) {
              game.status = 'draw';
            } else {
              game.status = 'won';
              game.winnerId =
                (board[16] ?? 0) > (board[17] ?? 0)
                  ? game.xUserId
                  : game.oUserId;
            }
          }
          // Bonus turn on match!
        } else {
          // Mismatch: leave both visible (11..18) until next player's first click
          board[firstPick] = firstVal + 10;
          board[cell] = secretVal + 10;
          board[19] = firstPick;
          board[20] = cell;
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        game.board = board;
        return;
      }

      // 2. TREASURE HUNT (Săn kho báu né bom 6x6)
      if (game.gameType === 'treasure_hunt') {
        if (cell < 0 || cell >= 36)
          fail(400, 'GAME_CELL_INVALID', 'Invalid tile');
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Tile already excavated');

        const secretVal = board[40 + cell] ?? 10;
        board[cell] = secretVal;
        const scoreIdx = mark === 'X' ? 36 : 37;
        const curScore = board[scoreIdx] ?? 0;

        if (secretVal === 30) {
          // Diamond (+4)
          board[scoreIdx] = curScore + 4;
          board[38] = Math.max(0, (board[38] ?? 1) - 1);
          board[39] = 2;
        } else if (secretVal === 20) {
          // Gold (+2)
          board[scoreIdx] = curScore + 2;
          board[38] = Math.max(0, (board[38] ?? 1) - 1);
          board[39] = 1;
        } else if (secretVal === -10) {
          // Bomb (-2)
          board[scoreIdx] = Math.max(0, curScore - 2);
          board[39] = -1;
        } else {
          // Radar clue (+1 exploration point)
          board[scoreIdx] = curScore + 1;
          board[39] = 0;
        }

        game.moveCount++;
        game.board = board;

        if ((board[38] ?? 0) <= 0 || game.moveCount >= 24) {
          const xScore = board[36] ?? 0;
          const oScore = board[37] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // 3. RPS SHOWDOWN (Oẳn Tù Tì Đại Chiến BO5)
      if (game.gameType === 'rps_showdown') {
        if (cell < 0 || cell > 2)
          fail(400, 'GAME_CELL_INVALID', 'Invalid hand choice');
        const choice = cell + 1; // 1=Rock, 2=Paper, 3=Scissors
        if (mark === 'X') {
          board[14] = 1;
          board[15] = choice;
          game.board = board;
          game.turn = 'O';
          return;
        }
        // O plays and resolves the round
        const xChoice = board[15] || 1;
        const oChoice = choice;
        const roundIdx = Math.min(4, board[12] ?? 0);
        board[2 + roundIdx * 2] = xChoice;
        board[2 + roundIdx * 2 + 1] = oChoice;
        board[14] = 0;
        board[15] = 0;
        game.moveCount++;

        let roundWinner = 0;
        if (xChoice !== oChoice) {
          const xWins =
            (xChoice === 1 && oChoice === 3) ||
            (xChoice === 2 && oChoice === 1) ||
            (xChoice === 3 && oChoice === 2);
          roundWinner = xWins ? 1 : 2;
          if (xWins) board[0] = (board[0] ?? 0) + 1;
          else board[1] = (board[1] ?? 0) + 1;
        }
        board[13] = roundWinner;
        const nextRound = roundIdx + 1;
        board[12] = nextRound;
        game.board = board;

        const xScore = board[0] ?? 0;
        const oScore = board[1] ?? 0;
        if (xScore >= 3 || oScore >= 3 || nextRound >= 5) {
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = 'X';
        }
        return;
      }

      // 4. PIRATE ROULETTE (Hải Tặc Đâm Thùng 20 khe)
      if (game.gameType === 'pirate_roulette') {
        if (cell < 0 || cell >= 20)
          fail(400, 'GAME_CELL_INVALID', 'Invalid barrel slot');
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Slot already used');

        const trapSlot = board[22] ?? 0;
        const bonusSlots = board.slice(23, 27);
        game.moveCount++;

        if (cell === trapSlot) {
          board[cell] = -9; // Triggered pirate pop-up!
          game.board = board;
          game.status = 'won';
          game.winnerId = opponentId;
          game.finishedAt = new Date();
          return;
        }

        const isBonus = bonusSlots.includes(cell);
        board[cell] = isBonus ? (mark === 'X' ? 3 : 4) : playerNum;
        const goldIdx = mark === 'X' ? 20 : 21;
        board[goldIdx] = (board[goldIdx] ?? 0) + (isBonus ? 25 : 10);
        game.board = board;
        game.turn = mark === 'X' ? 'O' : 'X';
        return;
      }

      // 5. SUDOKU DUEL (Giải Mã Sudoku Đôi 4x4)
      if (game.gameType === 'sudoku_duel') {
        if (
          from === undefined ||
          from < 0 ||
          from >= 16 ||
          cell < 1 ||
          cell > 4
        )
          fail(400, 'GAME_CELL_INVALID', 'Select an empty cell and number 1-4');
        if (board[from] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Cell is already solved');

        const solutionVal = board[19 + from] ?? 1;
        const scoreIdx = mark === 'X' ? 16 : 17;
        game.moveCount++;

        if (cell === solutionVal) {
          board[from] = (mark === 'X' ? 10 : 20) + cell;
          board[scoreIdx] = (board[scoreIdx] ?? 0) + 2;
          board[18] = 1; // Correct!
        } else {
          board[scoreIdx] = Math.max(0, (board[scoreIdx] ?? 0) - 1);
          board[18] = -1; // Wrong guess
        }
        game.board = board;

        const remainingEmpty = board.slice(0, 16).filter((v) => v === 0).length;
        if (remainingEmpty === 0) {
          const xScore = board[16] ?? 0;
          const oScore = board[17] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // 6. GROUP BOMB PASS (Chuyền Bom Hẹn Giờ Nhóm — 16 dây)
      if (game.gameType === 'group_bomb_pass') {
        if (cell < 0 || cell >= 16)
          fail(400, 'GAME_CELL_INVALID', 'Invalid wire');
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Wire already cut');

        const bombWire = board[18] ?? 0;
        const bonusWires = board.slice(19, 23);
        game.moveCount++;

        if (cell === bombWire) {
          board[cell] = -9;
          game.board = board;
          game.status = 'won';
          game.winnerId = opponentId;
          game.finishedAt = new Date();
          return;
        }

        const isBonus = bonusWires.includes(cell);
        board[cell] = isBonus ? (mark === 'X' ? 3 : 4) : playerNum;
        const scoreIdx = mark === 'X' ? 16 : 17;
        board[scoreIdx] = (board[scoreIdx] ?? 0) + (isBonus ? 25 : 10);
        game.board = board;
        game.turn = mark === 'X' ? 'O' : 'X';
        return;
      }

      // 7. GROUP TRUTH OR DARE (Sự Thật Hay Thử Thách Nhóm — 12 phong bì)
      if (game.gameType === 'group_truth_dare') {
        if (cell < 0 || cell >= 12)
          fail(400, 'GAME_CELL_INVALID', 'Invalid envelope');
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Envelope already opened');

        const promptId = board[16 + cell] ?? 101;
        board[cell] = promptId;
        board[14] = promptId;
        board[15] = playerNum;
        const isDare = promptId >= 200;
        const scoreIdx = mark === 'X' ? 12 : 13;
        board[scoreIdx] = (board[scoreIdx] ?? 0) + (isDare ? 25 : 15);
        game.moveCount++;
        game.board = board;

        if (game.moveCount >= 8) {
          const xScore = board[12] ?? 0;
          const oScore = board[13] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // 8. GROUP LUCKY WHEEL (Đua Nhân Phẩm Nhóm — 16 hộp quà)
      if (game.gameType === 'group_lucky_wheel') {
        if (cell < 0 || cell >= 16)
          fail(400, 'GAME_CELL_INVALID', 'Invalid chest');
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Chest already opened');

        const prize = board[19 + cell] ?? 10;
        board[cell] = prize;
        board[18] = prize;
        const scoreIdx = mark === 'X' ? 16 : 17;
        const delta = prize === 1 ? 0 : prize;
        board[scoreIdx] = Math.max(0, (board[scoreIdx] ?? 0) + delta);
        game.moveCount++;
        game.board = board;

        if (game.moveCount >= 10) {
          const xScore = board[16] ?? 0;
          const oScore = board[17] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // 9. GROUP SPY HUNT (Truy Tìm Gián Điệp Nhóm — 5x5)
      if (game.gameType === 'group_spy_hunt') {
        if (cell < 0 || cell >= 25)
          fail(400, 'GAME_CELL_INVALID', 'Invalid room');
        if (board[cell] !== 0)
          fail(409, 'GAME_CELL_OCCUPIED', 'Room already inspected');

        const secretVal = board[29 + cell] ?? 10;
        board[cell] = secretVal;
        const scoreIdx = mark === 'X' ? 25 : 26;
        const curScore = board[scoreIdx] ?? 0;

        if (secretVal === 30) {
          // Spy caught (+5)
          board[scoreIdx] = curScore + 5;
          board[27] = Math.max(0, (board[27] ?? 1) - 1);
          board[28] = 2;
        } else if (secretVal === 20) {
          // Secret file (+2)
          board[scoreIdx] = curScore + 2;
          board[27] = Math.max(0, (board[27] ?? 1) - 1);
          board[28] = 1;
        } else if (secretVal === -10) {
          // Alarm trap (-2)
          board[scoreIdx] = Math.max(0, curScore - 2);
          board[28] = -1;
        } else {
          // Radar (+1)
          board[scoreIdx] = curScore + 1;
          board[28] = 0;
        }

        game.moveCount++;
        game.board = board;

        if ((board[27] ?? 0) <= 0 || game.moveCount >= 18) {
          const xScore = board[25] ?? 0;
          const oScore = board[26] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // 10. GROUP HEIST VAULT (Phi Vụ Phá Két Sắt Nhóm — 4 ổ khóa)
      if (game.gameType === 'group_heist_vault') {
        if (
          from === undefined ||
          from < 0 ||
          from >= 4 ||
          cell < 1 ||
          cell > 4
        ) {
          fail(400, 'GAME_CELL_INVALID', 'Select a lock (0-3) and digit (1-4)');
        }
        if ((board[from] ?? 0) !== 0) {
          fail(409, 'GAME_CELL_OCCUPIED', 'Lock is already cracked');
        }

        const secretDigit = board[15 + from] ?? 1;
        const scoreIdx = mark === 'X' ? 12 : 13;
        board[8 + from] = cell;
        game.moveCount++;

        if (cell === secretDigit) {
          board[from] = (mark === 'X' ? 10 : 20) + cell;
          board[4 + from] = 2; // Cracked!
          board[scoreIdx] = (board[scoreIdx] ?? 0) + 30;
          board[14] = 1;
        } else {
          board[4 + from] = secretDigit > cell ? 1 : -1; // 1 = Higher ▲, -1 = Lower ▼
          board[scoreIdx] = (board[scoreIdx] ?? 0) + 5;
          board[14] = -1;
        }
        game.board = board;

        const allCracked = board.slice(0, 4).every((v) => v > 0);
        if (allCracked || game.moveCount >= 12) {
          const xScore = board[12] ?? 0;
          const oScore = board[13] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // 11. GROUP QUIZ ARENA (Đấu Trường Đố Vui Nhóm — 5 câu hỏi)
      if (game.gameType === 'group_quiz_arena') {
        if (cell < 0 || cell > 3)
          fail(400, 'GAME_CELL_INVALID', 'Invalid answer option');
        const step = board[2] ?? 0;
        if (step >= 5)
          fail(409, 'GAME_STATE_CONFLICT', 'All questions answered');

        const qIdx = board[3 + step] ?? 0;
        const correctOpt = GROUP_QUIZ_ANSWERS[qIdx] ?? 0;
        const isCorrect = cell === correctOpt;
        const scoreIdx = mark === 'X' ? 0 : 1;

        if (isCorrect) {
          board[scoreIdx] = (board[scoreIdx] ?? 0) + 20;
        }
        board[8] = qIdx;
        board[9] = cell;
        board[10] = isCorrect ? 1 : -1;
        board[11] = correctOpt;

        const nextStep = step + 1;
        board[2] = nextStep;
        game.moveCount++;
        game.board = board;

        if (nextStep >= 5) {
          const xScore = board[0] ?? 0;
          const oScore = board[1] ?? 0;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      while (board.length < maxCells) board.push(0);

      if (game.gameType === 'othello') {
        const flips = getOthelloFlips(board, cell, playerNum);
        if (flips.length === 0)
          fail(400, 'GAME_CELL_INVALID', 'Move must flip at least one disc');
        board[cell] = playerNum;
        for (const idx of flips) board[idx] = playerNum;
        game.board = board;
        game.moveCount++;

        const nextMark = mark === 'X' ? 'O' : 'X';
        const nextNum = playerNum === 1 ? 2 : 1;
        if (hasAnyOthelloMove(board, nextNum)) {
          game.turn = nextMark;
        } else if (hasAnyOthelloMove(board, playerNum)) {
          game.turn = mark;
        } else {
          const xScore = board.filter((v) => v === 1).length;
          const oScore = board.filter((v) => v === 2).length;
          game.finishedAt = new Date();
          if (xScore === oScore) {
            game.status = 'draw';
          } else {
            game.status = 'won';
            game.winnerId = xScore > oScore ? game.xUserId : game.oUserId;
          }
        }
        return;
      }

      if (game.gameType === 'chess') {
        if (from === undefined || !isValidChessMove(board, from, cell, sign))
          fail(400, 'GAME_CELL_INVALID', 'Invalid chess move');
        const movingPiece = board[from]!;
        const capturedPiece = board[cell] ?? 0;
        const destRow = Math.floor(cell / 8);
        if (
          Math.abs(movingPiece) === 1 &&
          ((sign === 1 && destRow === 0) || (sign === -1 && destRow === 7))
        ) {
          board[cell] = 5 * sign;
        } else {
          board[cell] = movingPiece;
        }
        board[from] = 0;
        game.board = board;
        game.moveCount++;

        if (Math.abs(capturedPiece) === 6 || !board.includes(-6 * sign)) {
          game.status = 'won';
          game.winnerId = userId;
          game.finishedAt = new Date();
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      if (game.gameType === 'xiangqi') {
        if (from === undefined || !isValidXiangqiMove(board, from, cell, sign))
          fail(400, 'GAME_CELL_INVALID', 'Invalid xiangqi move');
        const capturedPiece = board[cell] ?? 0;
        board[cell] = board[from]!;
        board[from] = 0;
        game.board = board;
        game.moveCount++;

        if (Math.abs(capturedPiece) === 7 || !board.includes(-7 * sign)) {
          game.status = 'won';
          game.winnerId = userId;
          game.finishedAt = new Date();
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      if (game.gameType === 'checkers') {
        if (from === undefined || !isValidCheckersMove(board, from, cell, sign))
          fail(400, 'GAME_CELL_INVALID', 'Invalid checkers move');
        const movingPiece = board[from]!;
        const r1 = Math.floor(from / 8);
        const c1 = from % 8;
        const r2 = Math.floor(cell / 8);
        const c2 = cell % 8;

        if (Math.abs(r2 - r1) === 2) {
          const midIdx = ((r1 + r2) / 2) * 8 + (c1 + c2) / 2;
          board[midIdx] = 0;
        }
        if ((sign === 1 && r2 === 0) || (sign === -1 && r2 === 7)) {
          board[cell] = 2 * sign;
        } else {
          board[cell] = movingPiece;
        }
        board[from] = 0;
        game.board = board;
        game.moveCount++;

        const oppHasPieces = board.some((v) => Math.sign(v) === -sign);
        if (!oppHasPieces || !hasAnyCheckersMove(board, -sign as 1 | -1)) {
          game.status = 'won';
          game.winnerId = userId;
          game.finishedAt = new Date();
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      if (game.gameType === 'co_ganh') {
        if (
          from === undefined ||
          !isValidCoGanhMove(board, from, cell, playerNum)
        )
          fail(400, 'GAME_CELL_INVALID', 'Invalid Co Ganh move');
        board[cell] = playerNum;
        board[from] = 0;
        applyCoGanhCaptures(board, cell, playerNum);
        game.board = board;
        game.moveCount++;

        const oppNum = playerNum === 1 ? 2 : 1;
        if (!board.includes(oppNum)) {
          game.status = 'won';
          game.winnerId = userId;
          game.finishedAt = new Date();
        } else if (game.moveCount >= 120) {
          const xCount = board.filter((v) => v === 1).length;
          const oCount = board.filter((v) => v === 2).length;
          game.finishedAt = new Date();
          if (xCount === oCount) game.status = 'draw';
          else {
            game.status = 'won';
            game.winnerId = xCount > oCount ? game.xUserId : game.oUserId;
          }
        } else {
          game.turn = mark === 'X' ? 'O' : 'X';
        }
        return;
      }

      // Line games: caro, tic_tac_toe, connect_four
      let target = cell;
      if (game.gameType === 'connect_four') {
        const column = cell % dim.columns;
        target = -1;
        for (let row = dim.rows - 1; row >= 0; row--)
          if (!board[row * dim.columns + column]) {
            target = row * dim.columns + column;
            break;
          }
        if (target < 0) fail(409, 'GAME_COLUMN_FULL', 'Column is full');
      }
      if (target < 0 || target >= maxCells)
        fail(400, 'GAME_CELL_INVALID', 'Cell is outside the board');
      if (board[target])
        fail(409, 'GAME_CELL_OCCUPIED', 'Cell is already occupied');
      board[target] = playerNum;
      game.board = board;
      game.moveCount++;
      if (
        dim.win &&
        this.hasWon(board, target, playerNum, {
          rows: dim.rows,
          columns: dim.columns,
          win: dim.win,
        })
      ) {
        game.status = 'won';
        game.winnerId = userId;
        game.finishedAt = new Date();
      } else if (game.moveCount === maxCells) {
        game.status = 'draw';
        game.finishedAt = new Date();
      } else game.turn = mark === 'X' ? 'O' : 'X';
    });
  }

  private hasWon(
    board: number[],
    cell: number,
    mark: number,
    rule: { rows: number; columns: number; win: number },
  ) {
    const row = Math.floor(cell / rule.columns),
      col = cell % rule.columns;
    return [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1],
    ].some(([dr, dc]) => {
      let count = 1;
      for (const sign of [-1, 1])
        for (let step = 1; step < rule.win; step++) {
          const r = row + dr! * step * sign,
            c = col + dc! * step * sign;
          if (
            r < 0 ||
            r >= rule.rows ||
            c < 0 ||
            c >= rule.columns ||
            board[r * rule.columns + c] !== mark
          )
            break;
          count++;
        }
      return count >= rule.win;
    });
  }
}
