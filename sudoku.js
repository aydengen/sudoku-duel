const randomInt = typeof module === 'object' ? require('node:crypto').randomInt : (max) => {
  const buffer = new Uint32Array(1);
  const limit = 2 ** 32 - (2 ** 32 % max);
  do { crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % max;
};

const box = (i) => Math.floor(i / 27) * 3 + Math.floor(i % 9 / 3);
const clues = { easy: 42, medium: 34, hard: 28 };

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function countSolutions(puzzle, limit = 2) {
  const rows = Array(9).fill(0);
  const cols = Array(9).fill(0);
  const boxes = Array(9).fill(0);
  const empty = [];
  for (let i = 0; i < 81; i++) {
    if (puzzle[i]) {
      const bit = 1 << (puzzle[i] - 1);
      const r = Math.floor(i / 9), c = i % 9, b = box(i);
      if ((rows[r] | cols[c] | boxes[b]) & bit) return 0;
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
    } else empty.push(i);
  }

  function search(start, remaining) {
    if (start === empty.length) return 1;
    let best = start, options = 0, fewest = 10;
    for (let j = start; j < empty.length; j++) {
      const i = empty[j];
      const mask = 511 & ~(rows[Math.floor(i / 9)] | cols[i % 9] | boxes[box(i)]);
      if (!mask) return 0;
      let size = 0;
      for (let bits = mask; bits; bits &= bits - 1) size++;
      if (size < fewest) {
        [best, options, fewest] = [j, mask, size];
        if (size === 1) break;
      }
    }
    [empty[start], empty[best]] = [empty[best], empty[start]];
    const i = empty[start], r = Math.floor(i / 9), c = i % 9, b = box(i);
    let count = 0;
    for (let mask = options; mask && count < remaining; mask &= mask - 1) {
      const bit = mask & -mask;
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
      count += search(start + 1, remaining - count);
      rows[r] ^= bit;
      cols[c] ^= bit;
      boxes[b] ^= bit;
    }
    [empty[start], empty[best]] = [empty[best], empty[start]];
    return count;
  }
  return search(0, limit);
}

function generatePuzzle(difficulty) {
  const target = clues[difficulty];
  const digits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const order = () => shuffle([0, 1, 2]).flatMap((group) =>
    shuffle([0, 1, 2]).map((offset) => group * 3 + offset));
  const columns = order();
  const solution = order().flatMap((row) =>
    columns.map((col) => digits[(row * 3 + Math.floor(row / 3) + col) % 9]));
  const puzzle = [...solution];
  let left = 81;
  for (const index of shuffle(Array.from(puzzle.keys()))) {
    puzzle[index] = 0;
    if (countSolutions(puzzle) !== 1) puzzle[index] = solution[index];
    else if (--left === target) break;
  }
  return { puzzle, solution };
}

if (typeof module === 'object') module.exports = { generatePuzzle, countSolutions };
