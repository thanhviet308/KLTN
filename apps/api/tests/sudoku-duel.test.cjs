const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initialBoard } = require('../dist/modules/games/game-catalog');

function completions(grid) {
  const empty = grid.indexOf(0);
  if (empty < 0) return [grid];
  const row = Math.floor(empty / 4);
  const column = empty % 4;
  const used = grid.filter((_, index) => {
    const r = Math.floor(index / 4);
    const c = index % 4;
    return (
      r === row ||
      c === column ||
      (Math.floor(r / 2) === Math.floor(row / 2) &&
        Math.floor(c / 2) === Math.floor(column / 2))
    );
  });
  return [1, 2, 3, 4]
    .filter((digit) => !used.includes(digit))
    .flatMap((digit) => {
      const next = [...grid];
      next[empty] = digit;
      return completions(next);
    });
}

test('every sampled Sudoku duel starts with six clues and exactly the scored solution', () => {
  for (let i = 0; i < 100; i++) {
    const board = initialBoard('sudoku_duel');
    const grid = board.slice(0, 16);
    assert.equal(grid.filter(Boolean).length, 6);
    assert.deepEqual(completions(grid), [board.slice(19)]);
  }
});
