import { HttpException } from '@nestjs/common';
import type {
  ArcadeGameType,
  GameSession,
} from '../database/entities/game-session.entity';

export type GameType = ArcadeGameType;

export const GAME_TITLES: Record<GameType, string> = {
  caro: 'Caro 5 quân',
  tic_tac_toe: 'Cờ 3×3',
  connect_four: 'Bốn quân liên tiếp',
  chess: 'Cờ vua',
  xiangqi: 'Cờ tướng',
  othello: 'Cờ lật Othello',
  checkers: 'Cờ đam',
  co_ganh: 'Cờ gánh',
  memory_match: 'Lật Hình Trí Nhớ',
  treasure_hunt: 'Săn Kho Báu Né Bom',
  rps_showdown: 'Oẳn Tù Tì Đại Chiến',
  pirate_roulette: 'Hải Tặc Đâm Thùng',
  sudoku_duel: 'Giải Mã Sudoku Đôi',
  group_bomb_pass: 'Chuyền Bom Hẹn Giờ',
  group_truth_dare: 'Sự Thật Hay Thử Thách',
  group_lucky_wheel: 'Đua Nhân Phẩm Nhóm',
  group_spy_hunt: 'Truy Tìm Gián Điệp',
  group_heist_vault: 'Phi Vụ Phá Két Sắt',
  group_quiz_arena: 'Đấu Trường Đố Vui Nhóm',
};

export const GROUP_GAME_TYPES = new Set<GameType>([
  'group_bomb_pass',
  'group_truth_dare',
  'group_lucky_wheel',
  'group_spy_hunt',
  'group_heist_vault',
  'group_quiz_arena',
]);

export const TURN_LIMIT_SECONDS: Record<GameType, number> = {
  caro: 45,
  tic_tac_toe: 25,
  connect_four: 30,
  chess: 45,
  xiangqi: 45,
  othello: 45,
  checkers: 45,
  co_ganh: 45,
  memory_match: 30,
  treasure_hunt: 30,
  rps_showdown: 25,
  pirate_roulette: 25,
  sudoku_duel: 45,
  group_bomb_pass: 25,
  group_truth_dare: 25,
  group_lucky_wheel: 25,
  group_spy_hunt: 30,
  group_heist_vault: 30,
  group_quiz_arena: 25,
};

// Correct option index (0..3) for the 10 group quiz questions
export const GROUP_QUIZ_ANSWERS: number[] = [1, 2, 0, 3, 1, 2, 0, 1, 3, 2];

export const BOARD_DIMS: Record<
  GameType,
  { rows: number; columns: number; win?: number }
> = {
  caro: { rows: 15, columns: 15, win: 5 },
  tic_tac_toe: { rows: 3, columns: 3, win: 3 },
  connect_four: { rows: 6, columns: 7, win: 4 },
  chess: { rows: 8, columns: 8 },
  xiangqi: { rows: 10, columns: 9 },
  othello: { rows: 8, columns: 8 },
  checkers: { rows: 8, columns: 8 },
  co_ganh: { rows: 5, columns: 5 },
  memory_match: { rows: 4, columns: 4 },
  treasure_hunt: { rows: 6, columns: 6 },
  rps_showdown: { rows: 1, columns: 3 },
  pirate_roulette: { rows: 4, columns: 5 },
  sudoku_duel: { rows: 4, columns: 4 },
  group_bomb_pass: { rows: 4, columns: 4 },
  group_truth_dare: { rows: 3, columns: 4 },
  group_lucky_wheel: { rows: 4, columns: 4 },
  group_spy_hunt: { rows: 5, columns: 5 },
  group_heist_vault: { rows: 1, columns: 4 },
  group_quiz_arena: { rows: 1, columns: 4 },
};

export function fail(status: number, code: string, message: string): never {
  throw new HttpException({ code, message }, status);
}

export function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function sudokuBoard() {
  const solution = [1, 2, 3, 4, 3, 4, 1, 2, 2, 1, 4, 3, 4, 3, 2, 1];
  // Each six-clue mask has one solution. Permuting symbols and rows/columns
  // within their bands/stacks preserves both the boxes and uniqueness.
  const masks = [
    [0, 2, 5, 9, 12, 15],
    [0, 3, 5, 8, 10, 15],
    [1, 4, 7, 10, 12, 15],
  ];
  const clues = new Set(masks[Math.floor(Math.random() * masks.length)]!);
  const axis = () =>
    shuffle([
      [0, 1],
      [2, 3],
    ]).flatMap((pair) => shuffle(pair));
  const columns = axis();
  const cells = axis().flatMap((row) =>
    columns.map((column) => row * 4 + column),
  );
  const digits = shuffle([1, 2, 3, 4]);
  const answer = cells.map((index) => digits[solution[index]! - 1]!);
  return [
    ...cells.map((index, i) => (clues.has(index) ? answer[i]! : 0)),
    0,
    0,
    0,
    ...answer,
  ];
}

export function initialBoard(gameType: GameType): number[] {
  if (gameType === 'memory_match') {
    // Public [0..15]: visible card states (0=face down, 1..8=matched, 11..18=flipped)
    // [16]: X score, [17]: O score, [18]: firstPick (-1), [19]: prevMisA (-1), [20]: prevMisB (-1)
    // Secret [21..36]: shuffled deck of pairs 1..8
    const deck = shuffle([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8]);
    return [...Array<number>(16).fill(0), 0, 0, -1, -1, -1, ...deck];
  }
  if (gameType === 'treasure_hunt') {
    // Public [0..35]: 0=unopened, 10..18=radar count, 20=Gold(+2), 30=Diamond(+4), -10=Bomb(-2)
    // [36]: X score, [37]: O score, [38]: treasures remaining (12), [39]: lastEvent
    // Secret [40..75]: full map
    const positions = shuffle(Array.from({ length: 36 }, (_, i) => i));
    const secret = Array<number>(36).fill(0);
    for (let i = 0; i < 5; i++) secret[positions[i]!] = 30; // 5 Diamonds
    for (let i = 5; i < 12; i++) secret[positions[i]!] = 20; // 7 Gold bags
    for (let i = 12; i < 18; i++) secret[positions[i]!] = -10; // 6 Bombs
    // Fill radar counts for remaining cells
    for (let idx = 0; idx < 36; idx++) {
      if (secret[idx] !== 0) continue;
      const r0 = Math.floor(idx / 6);
      const c0 = idx % 6;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const r = r0 + dr;
          const c = c0 + dc;
          if (r >= 0 && r < 6 && c >= 0 && c < 6) {
            const val = secret[r * 6 + c]!;
            if (val === 20 || val === 30) count++;
          }
        }
      }
      secret[idx] = 10 + count;
    }
    return [...Array<number>(36).fill(0), 0, 0, 12, 0, ...secret];
  }
  if (gameType === 'rps_showdown') {
    // [0]: X score, [1]: O score, [2..11]: up to 5 rounds of (xChoice, oChoice) where 1=Rock, 2=Paper, 3=Scissors
    // [12]: current round index (0..4), [13]: lastRoundWinner (0=none/draw, 1=X, 2=O),
    // [14]: xLockedFlag (0 or 1), [15]: secretXChoice (1..3)
    return Array<number>(16).fill(0);
  }
  if (gameType === 'pirate_roulette') {
    // Public [0..19]: 20 barrel slots (0=empty, 1=X sword, 2=O sword, 3=X gold slot, 4=O gold slot, -9=TRAP!)
    // [20]: X gold, [21]: O gold, [22]: secret trap slot (0..19), [23..26]: 4 bonus gold slots
    const slots = shuffle(Array.from({ length: 20 }, (_, i) => i));
    const trap = slots[0]!;
    const goldSlots = slots.slice(1, 5);
    return [...Array<number>(20).fill(0), 0, 0, trap, ...goldSlots];
  }
  if (gameType === 'sudoku_duel') {
    // Public [0..15]: 4x4 grid (0=empty, 1..4=given clue, 11..14=X solved, 21..24=O solved)
    // [16]: X score, [17]: O score, [18]: lastStatus (0=init, 1=correct, -1=wrong)
    // Secret [19..34]: 16 solution cells
    return sudokuBoard();
  }
  if (gameType === 'group_bomb_pass') {
    // Public [0..15]: 16 wires (0=uncut, 1=X safe, 2=O safe, 3=X bonus, 4=O bonus, -9=BOMB!)
    // [16]: X score, [17]: O score, [18]: secret bomb wire (0..15), [19..22]: 4 bonus wires
    const wires = shuffle(Array.from({ length: 16 }, (_, i) => i));
    return [
      ...Array<number>(16).fill(0),
      0,
      0,
      wires[0]!,
      ...wires.slice(1, 5),
    ];
  }
  if (gameType === 'group_truth_dare') {
    // Public [0..11]: 12 envelopes (0=closed, 101..106=Truth #1..6, 201..206=Dare #1..6)
    // [12]: X score, [13]: O score, [14]: lastPromptId, [15]: lastActor (1=X, 2=O)
    // Secret [16..27]: shuffled deck of 12 prompt IDs
    const deck = shuffle([
      101, 102, 103, 104, 105, 106, 201, 202, 203, 204, 205, 206,
    ]);
    return [...Array<number>(12).fill(0), 0, 0, 0, 0, ...deck];
  }
  if (gameType === 'group_lucky_wheel') {
    // Public [0..15]: 16 mystery chests (0=unopened, 50=Crown, 30=Diamond, 15=RedPacket, 10=Clover, 1=Frog, -15=BlackHole)
    // [16]: X score, [17]: O score, [18]: lastPrize
    // Secret [19..34]: 16 shuffled prizes
    const prizes = shuffle([
      50, 30, 30, 15, 15, 15, 15, 10, 10, 10, 10, 1, 1, 1, -15, -15,
    ]);
    return [...Array<number>(16).fill(0), 0, 0, 0, ...prizes];
  }
  if (gameType === 'group_spy_hunt') {
    // Public [0..24]: 5x5 rooms (0=unopened, 30=Spy(+5), 20=SecretFile(+2), -10=AlarmTrap(-2), 10..18=Radar)
    // [25]: X score, [26]: O score, [27]: targetsRemaining (8), [28]: lastEvent
    // Secret [29..53]: 25 rooms
    const pos = shuffle(Array.from({ length: 25 }, (_, i) => i));
    const secret = Array<number>(25).fill(0);
    for (let i = 0; i < 3; i++) secret[pos[i]!] = 30; // 3 Spies
    for (let i = 3; i < 8; i++) secret[pos[i]!] = 20; // 5 Secret Files
    for (let i = 8; i < 12; i++) secret[pos[i]!] = -10; // 4 Alarm Traps
    for (let idx = 0; idx < 25; idx++) {
      if (secret[idx] !== 0) continue;
      const r0 = Math.floor(idx / 5);
      const c0 = idx % 5;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const r = r0 + dr;
          const c = c0 + dc;
          if (r >= 0 && r < 5 && c >= 0 && c < 5) {
            const val = secret[r * 5 + c]!;
            if (val === 20 || val === 30) count++;
          }
        }
      }
      secret[idx] = 10 + count;
    }
    return [...Array<number>(25).fill(0), 0, 0, 8, 0, ...secret];
  }
  if (gameType === 'group_heist_vault') {
    // Public [0..3]: 4 locks (0=locked, 11..14=X unlocked digit, 21..24=O unlocked digit)
    // [4..7]: hint per lock (0=none, 1=Higher▲, -1=Lower▼, 2=Cracked)
    // [8..11]: last guessed digit per lock (0 or 1..4)
    // [12]: X score, [13]: O score, [14]: lastResult (0=init, 1=cracked, -1=hint)
    // Secret [15..18]: 4 secret digits (1..4)
    const secretCode = Array.from(
      { length: 4 },
      () => Math.floor(Math.random() * 4) + 1,
    );
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...secretCode];
  }
  if (gameType === 'group_quiz_arena') {
    // [0]: X score, [1]: O score, [2]: currentQuestionStep (0..4, 5=done)
    // [3..7]: 5 question indices from 0..9
    // [8]: lastQuestionIdx (-1), [9]: lastChosenOption (0..3), [10]: lastResult (0=none, 1=correct, -1=wrong), [11]: lastCorrectOption
    const qIndices = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).slice(0, 5);
    return [0, 0, 0, ...qIndices, -1, 0, 0, 0];
  }
  if (gameType === 'chess') {
    return [
      -4, -2, -3, -5, -6, -3, -2, -4, -1, -1, -1, -1, -1, -1, -1, -1, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 4, 2, 3, 5, 6, 3, 2, 4,
    ];
  }
  if (gameType === 'xiangqi') {
    return [
      -4, -3, -5, -6, -7, -6, -5, -3, -4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -2, 0,
      0, 0, 0, 0, -2, 0, -1, 0, -1, 0, -1, 0, -1, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 2, 0, 0, 0, 0,
      0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 3, 5, 6, 7, 6, 5, 3, 4,
    ];
  }
  if (gameType === 'othello') {
    const b = Array<number>(64).fill(0);
    b[3 * 8 + 3] = 2;
    b[3 * 8 + 4] = 1;
    b[4 * 8 + 3] = 1;
    b[4 * 8 + 4] = 2;
    return b;
  }
  if (gameType === 'checkers') {
    const b = Array<number>(64).fill(0);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if ((r + c) % 2 === 1) {
          if (r <= 2) b[r * 8 + c] = -1;
          else if (r >= 5) b[r * 8 + c] = 1;
        }
      }
    }
    return b;
  }
  if (gameType === 'co_ganh') {
    return [
      2, 2, 2, 2, 2, 2, 0, 0, 0, 2, 2, 0, 0, 0, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1,
    ];
  }
  return [];
}

export function sanitizePublicBoard(game: GameSession): number[] {
  const b = game.board ?? [];
  if (game.gameType === 'memory_match') {
    return b.slice(0, 21);
  }
  if (game.gameType === 'treasure_hunt') {
    return b.slice(0, 40);
  }
  if (game.gameType === 'rps_showdown') {
    const pub = b.slice(0, 16);
    pub[15] = 0; // Never leak uncommitted X choice before O plays
    return pub;
  }
  if (game.gameType === 'pirate_roulette') {
    const pub = b.slice(0, 22);
    // Only reveal trap index when finished
    pub.push(
      game.status === 'active' || game.status === 'invited'
        ? -1
        : (b[22] ?? -1),
    );
    return pub;
  }
  if (game.gameType === 'sudoku_duel') {
    return b.slice(0, 19);
  }
  if (game.gameType === 'group_bomb_pass') {
    const pub = b.slice(0, 18);
    pub.push(
      game.status === 'active' || game.status === 'invited'
        ? -1
        : (b[18] ?? -1),
    );
    return pub;
  }
  if (game.gameType === 'group_truth_dare') {
    return b.slice(0, 16);
  }
  if (game.gameType === 'group_lucky_wheel') {
    return b.slice(0, 19);
  }
  if (game.gameType === 'group_spy_hunt') {
    return b.slice(0, 29);
  }
  if (game.gameType === 'group_heist_vault') {
    return b.slice(0, 15);
  }
  if (game.gameType === 'group_quiz_arena') {
    return b.slice(0, 12);
  }
  return b;
}
