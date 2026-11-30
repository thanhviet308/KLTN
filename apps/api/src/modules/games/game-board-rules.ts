export function getOthelloFlips(
  board: number[],
  cell: number,
  mark: number,
): number[] {
  if (cell < 0 || cell >= 64 || board[cell]) return [];
  const opp = mark === 1 ? 2 : 1;
  const r0 = Math.floor(cell / 8);
  const c0 = cell % 8;
  const flips: number[] = [];
  const dirs = [
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, -1],
    [0, 1],
    [1, -1],
    [1, 0],
    [1, 1],
  ] as const;

  for (const [dr, dc] of dirs) {
    const line: number[] = [];
    let r = r0 + dr;
    let c = c0 + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      const idx = r * 8 + c;
      if (board[idx] === opp) {
        line.push(idx);
      } else if (board[idx] === mark) {
        if (line.length > 0) flips.push(...line);
        break;
      } else {
        break;
      }
      r += dr;
      c += dc;
    }
  }
  return flips;
}

export function hasAnyOthelloMove(board: number[], mark: number): boolean {
  for (let i = 0; i < 64; i++) {
    if (!board[i] && getOthelloFlips(board, i, mark).length > 0) return true;
  }
  return false;
}

export function isValidChessMove(
  board: number[],
  from: number,
  to: number,
  sign: 1 | -1,
): boolean {
  if (from < 0 || from >= 64 || to < 0 || to >= 64 || from === to) return false;
  const piece = board[from] ?? 0;
  if (Math.sign(piece) !== sign) return false;
  const target = board[to] ?? 0;
  if (Math.sign(target) === sign) return false;

  const r1 = Math.floor(from / 8);
  const c1 = from % 8;
  const r2 = Math.floor(to / 8);
  const c2 = to % 8;
  const dr = r2 - r1;
  const dc = c2 - c1;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);
  const type = Math.abs(piece);

  const clearLine = () => {
    const stepR = Math.sign(dr);
    const stepC = Math.sign(dc);
    let r = r1 + stepR;
    let c = c1 + stepC;
    while (r !== r2 || c !== c2) {
      if (board[r * 8 + c]) return false;
      r += stepR;
      c += stepC;
    }
    return true;
  };

  if (type === 1) {
    const dir = sign === 1 ? -1 : 1;
    const startRow = sign === 1 ? 6 : 1;
    if (dc === 0 && dr === dir && !target) return true;
    if (
      dc === 0 &&
      r1 === startRow &&
      dr === 2 * dir &&
      !target &&
      !board[(r1 + dir) * 8 + c1]
    )
      return true;
    if (absC === 1 && dr === dir && Math.sign(target) === -sign) return true;
    return false;
  }
  if (type === 2)
    return (absR === 2 && absC === 1) || (absR === 1 && absC === 2);
  if (type === 3) return absR === absC && clearLine();
  if (type === 4) return (r1 === r2 || c1 === c2) && clearLine();
  if (type === 5)
    return (absR === absC || r1 === r2 || c1 === c2) && clearLine();
  if (type === 6) return absR <= 1 && absC <= 1;
  return false;
}

export function isValidXiangqiMove(
  board: number[],
  from: number,
  to: number,
  sign: 1 | -1,
): boolean {
  if (from < 0 || from >= 90 || to < 0 || to >= 90 || from === to) return false;
  const piece = board[from] ?? 0;
  if (Math.sign(piece) !== sign) return false;
  const target = board[to] ?? 0;
  if (Math.sign(target) === sign) return false;

  const r1 = Math.floor(from / 9);
  const c1 = from % 9;
  const r2 = Math.floor(to / 9);
  const c2 = to % 9;
  const dr = r2 - r1;
  const dc = c2 - c1;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);
  const type = Math.abs(piece);

  const countBetween = () => {
    const stepR = Math.sign(dr);
    const stepC = Math.sign(dc);
    let r = r1 + stepR;
    let c = c1 + stepC;
    let count = 0;
    while (r !== r2 || c !== c2) {
      if (board[r * 9 + c]) count++;
      r += stepR;
      c += stepC;
    }
    return count;
  };

  const inPalace = (r: number, c: number) => {
    if (c < 3 || c > 5) return false;
    return sign === 1 ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
  };

  if (type === 7) {
    if (c1 === c2 && Math.abs(target) === 7 && countBetween() === 0)
      return true;
    return inPalace(r2, c2) && absR + absC === 1;
  }
  if (type === 6) return inPalace(r2, c2) && absR === 1 && absC === 1;
  if (type === 5) {
    const sameSide = sign === 1 ? r2 >= 5 : r2 <= 4;
    if (!sameSide || absR !== 2 || absC !== 2) return false;
    return !board[((r1 + r2) / 2) * 9 + (c1 + c2) / 2];
  }
  if (type === 3) {
    if (absR === 2 && absC === 1) return !board[(r1 + Math.sign(dr)) * 9 + c1];
    if (absR === 1 && absC === 2) return !board[r1 * 9 + (c1 + Math.sign(dc))];
    return false;
  }
  if (type === 4) return (r1 === r2 || c1 === c2) && countBetween() === 0;
  if (type === 2) {
    if (r1 !== r2 && c1 !== c2) return false;
    const between = countBetween();
    return target === 0 ? between === 0 : between === 1;
  }
  if (type === 1) {
    const dir = sign === 1 ? -1 : 1;
    const crossedRiver = sign === 1 ? r1 <= 4 : r1 >= 5;
    if (dr === dir && dc === 0) return true;
    if (crossedRiver && dr === 0 && absC === 1) return true;
    return false;
  }
  return false;
}

export function isValidCheckersMove(
  board: number[],
  from: number,
  to: number,
  sign: 1 | -1,
): boolean {
  if (from < 0 || from >= 64 || to < 0 || to >= 64 || from === to) return false;
  const piece = board[from] ?? 0;
  if (Math.sign(piece) !== sign || board[to]) return false;

  const r1 = Math.floor(from / 8);
  const c1 = from % 8;
  const r2 = Math.floor(to / 8);
  const c2 = to % 8;
  const dr = r2 - r1;
  const dc = c2 - c1;
  const isKing = Math.abs(piece) === 2;
  const forwardDir = sign === 1 ? -1 : 1;

  if (Math.abs(dc) === 1 && Math.abs(dr) === 1) {
    return isKing || dr === forwardDir;
  }
  if (Math.abs(dc) === 2 && Math.abs(dr) === 2) {
    if (!isKing && Math.sign(dr) !== forwardDir) return false;
    const midIdx = ((r1 + r2) / 2) * 8 + (c1 + c2) / 2;
    return Math.sign(board[midIdx] ?? 0) === -sign;
  }
  return false;
}

export function hasAnyCheckersMove(board: number[], sign: 1 | -1): boolean {
  for (let from = 0; from < 64; from++) {
    if (Math.sign(board[from] ?? 0) !== sign) continue;
    for (let to = 0; to < 64; to++) {
      if (isValidCheckersMove(board, from, to, sign)) return true;
    }
  }
  return false;
}

export function isValidCoGanhMove(
  board: number[],
  from: number,
  to: number,
  mark: number,
): boolean {
  if (from < 0 || from >= 25 || to < 0 || to >= 25 || from === to) return false;
  if (board[from] !== mark || board[to] !== 0) return false;
  const r1 = Math.floor(from / 5);
  const c1 = from % 5;
  const r2 = Math.floor(to / 5);
  const c2 = to % 5;
  const absR = Math.abs(r2 - r1);
  const absC = Math.abs(c2 - c1);
  if (absR + absC === 1) return true;
  if (absR === 1 && absC === 1 && (r1 + c1) % 2 === 0) return true;
  return false;
}

export function applyCoGanhCaptures(board: number[], to: number, mark: number) {
  const opp = mark === 1 ? 2 : 1;
  const r = Math.floor(to / 5);
  const c = to % 5;
  const axes: [number, number][] = [
    [1, 0],
    [0, 1],
  ];
  if ((r + c) % 2 === 0) {
    axes.push([1, 1], [1, -1]);
  }

  for (const [dr, dc] of axes) {
    const rA = r - dr;
    const cA = c - dc;
    const rB = r + dr;
    const cB = c + dc;
    if (
      rA >= 0 &&
      rA < 5 &&
      cA >= 0 &&
      cA < 5 &&
      rB >= 0 &&
      rB < 5 &&
      cB >= 0 &&
      cB < 5
    ) {
      const idxA = rA * 5 + cA;
      const idxB = rB * 5 + cB;
      if (board[idxA] === opp && board[idxB] === opp) {
        board[idxA] = mark;
        board[idxB] = mark;
      }
    }
  }

  const dirs: [number, number][] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  if ((r + c) % 2 === 0) {
    dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
  }
  for (const [dr, dc] of dirs) {
    const nr = r + dr;
    const nc = c + dc;
    const fr = r + 2 * dr;
    const fc = c + 2 * dc;
    if (
      nr >= 0 &&
      nr < 5 &&
      nc >= 0 &&
      nc < 5 &&
      fr >= 0 &&
      fr < 5 &&
      fc >= 0 &&
      fc < 5
    ) {
      if (Math.abs(dr) === 1 && Math.abs(dc) === 1 && (nr + nc) % 2 !== 0)
        continue;
      const midIdx = nr * 5 + nc;
      const farIdx = fr * 5 + fc;
      if (board[midIdx] === opp && board[farIdx] === mark) {
        board[midIdx] = mark;
      }
    }
  }
}
