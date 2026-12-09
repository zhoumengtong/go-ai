// 围棋规则引擎：浏览器与 Node 共用。坐标：x 自左向右 0..size-1，y 自上而下 0..size-1。
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export const COLS = 'ABCDEFGHJKLMNOPQRST'; // 跳过 I
export const DEFAULT_KOMI = 7.5;

export const colorOf = (name) => (name === 'b' ? BLACK : name === 'w' ? WHITE : EMPTY);
export const nameOf = (color) => (color === BLACK ? 'b' : 'w');

export function formatCoord(x, y, size = 19) {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (x < 0 || y < 0 || x >= size || y >= size) return null;
  return COLS[x] + String(size - y);
}

export function parseCoord(text, size = 19) {
  if (typeof text !== 'string') return null;
  const m = /^\s*([A-Za-z])\s*(\d{1,2})\s*$/.exec(text);
  if (!m) return null;
  const x = COLS.indexOf(m[1].toUpperCase());
  const row = Number(m[2]);
  if (x < 0 || x >= size || row < 1 || row > size) return null;
  return { x, y: size - row };
}

export function hashBoard(board) {
  let s = '';
  for (let i = 0; i < board.length; i++) s += board[i];
  return s;
}

export function neighborsOf(size, i) {
  const x = i % size;
  const y = (i - x) / size;
  const out = [];
  if (x > 0) out.push(i - 1);
  if (x < size - 1) out.push(i + 1);
  if (y > 0) out.push(i - size);
  if (y < size - 1) out.push(i + size);
  return out;
}

export function groupAt(board, size, start) {
  const color = board[start];
  const stones = [];
  const liberties = new Set();
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length > 0) {
    const i = stack.pop();
    stones.push(i);
    for (const n of neighborsOf(size, i)) {
      if (board[n] === EMPTY) liberties.add(n);
      else if (board[n] === color && !seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
  }
  return { color, stones, liberties: [...liberties] };
}

/**
 * 在 board 的副本上落子并提子。
 * 返回 null 表示该点已被占，或落子后自己无气（自杀）。
 */
export function placeOnBoard(board, size, x, y, color) {
  const i = y * size + x;
  if (board[i] !== EMPTY) return null;
  const next = board.slice();
  next[i] = color;
  const opp = color === BLACK ? WHITE : BLACK;
  const captured = new Set();
  for (const n of neighborsOf(size, i)) {
    if (next[n] !== opp) continue;
    const g = groupAt(next, size, n);
    if (g.liberties.length === 0) for (const s of g.stones) captured.add(s);
  }
  for (const s of captured) next[s] = EMPTY;
  const self = groupAt(next, size, i);
  if (self.liberties.length === 0) return null;
  return { board: next, captured: [...captured], selfLiberties: self.liberties.length };
}

export function createGame({ size = 19, handicap = 0, komi = DEFAULT_KOMI, humanColor = 'b' } = {}) {
  const board = new Int8Array(size * size);
  const game = {
    size,
    handicap,
    komi,
    humanColor,
    board,
    turn: 'b',
    moves: [],
    captures: { b: 0, w: 0 },
    positionHashes: new Set(),
    over: false,
    endReason: null,
    winner: null,
  };
  if (handicap !== 0 && (handicap < 2 || handicap > 9)) {
    throw new Error(`unsupported handicap: ${handicap}`);
  }
  if (handicap > 0) {
    for (const p of handicapPoints(handicap)) board[p.y * size + p.x] = BLACK;
    game.turn = 'w';
    game.komi = 0;
  }
  game.positionHashes.add(hashBoard(board));
  return game;
}

export function isLegal(game, x, y, color = game.turn) {
  if (game.over) return { ok: false, reason: 'game_over' };
  if (color !== game.turn) return { ok: false, reason: 'not_your_turn' };
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= game.size || y >= game.size) {
    return { ok: false, reason: 'out_of_range' };
  }
  if (game.board[y * game.size + x] !== EMPTY) return { ok: false, reason: 'occupied' };
  const placed = placeOnBoard(game.board, game.size, x, y, colorOf(color));
  if (!placed) return { ok: false, reason: 'suicide' };
  if (game.positionHashes.has(hashBoard(placed.board))) return { ok: false, reason: 'ko' };
  return { ok: true, reason: null };
}

export function play(game, x, y) {
  const legal = isLegal(game, x, y);
  if (!legal.ok) return { ok: false, reason: legal.reason, captured: 0 };
  const placed = placeOnBoard(game.board, game.size, x, y, colorOf(game.turn));
  game.board = placed.board;
  game.captures[game.turn] += placed.captured.length;
  game.moves.push({
    type: 'place',
    x,
    y,
    coord: formatCoord(x, y, game.size),
    color: game.turn,
    captured: placed.captured.length,
  });
  game.positionHashes.add(hashBoard(game.board));
  game.turn = game.turn === 'b' ? 'w' : 'b';
  return { ok: true, reason: null, captured: placed.captured.length };
}

export function cloneGame(game) {
  return {
    ...game,
    board: game.board.slice(),
    moves: game.moves.map((m) => ({ ...m })),
    captures: { ...game.captures },
    positionHashes: new Set(game.positionHashes),
  };
}

export function legalMoves(game) {
  const out = [];
  if (game.over) return out;
  for (let i = 0; i < game.board.length; i++) {
    if (game.board[i] !== EMPTY) continue;
    const x = i % game.size;
    const y = (i - x) / game.size;
    if (isLegal(game, x, y).ok) out.push({ x, y, coord: formatCoord(x, y, game.size) });
  }
  return out;
}

export function koPoints(game) {
  const out = [];
  if (game.over) return out;
  const color = colorOf(game.turn);
  for (let i = 0; i < game.board.length; i++) {
    if (game.board[i] !== EMPTY) continue;
    const x = i % game.size;
    const y = (i - x) / game.size;
    const placed = placeOnBoard(game.board, game.size, x, y, color);
    if (placed && game.positionHashes.has(hashBoard(placed.board))) {
      out.push(formatCoord(x, y, game.size));
    }
  }
  return out;
}

export function pass(game) {
  if (game.over) return { ok: false, reason: 'game_over' };
  game.moves.push({ type: 'pass', x: null, y: null, coord: null, color: game.turn, captured: 0 });
  if (game.moves.length >= 2 && game.moves.at(-2).type === 'pass') {
    game.over = true;
    game.endReason = 'double_pass';
  }
  game.turn = game.turn === 'b' ? 'w' : 'b';
  return { ok: true, reason: null };
}

export function resign(game, color) {
  if (game.over) return { ok: false, reason: 'game_over' };
  game.over = true;
  game.endReason = 'resign';
  game.winner = color === 'b' ? 'w' : 'b';
  return { ok: true, reason: null };
}

const PASS_TOKENS = new Set(['pass', '停一手', '虚着']);

export function isPassToken(text) {
  return typeof text === 'string' && PASS_TOKENS.has(text.trim().toLowerCase());
}

export function playCoord(game, text) {
  if (game.over) return { ok: false, reason: 'game_over', captured: 0 };
  if (isPassToken(text)) {
    const r = pass(game);
    return { ok: r.ok, reason: r.reason, captured: 0 };
  }
  const p = parseCoord(text, game.size);
  if (!p) return { ok: false, reason: 'out_of_range', captured: 0 };
  return play(game, p.x, p.y);
}

// 让子星位表（19 路，坐标按 [x, y] 记录）：四角星位、边星、天元
const HANDICAP_TABLE = {
  2: [[15, 3], [3, 15]],
  3: [[15, 3], [3, 15], [15, 15]],
  4: [[3, 3], [15, 3], [3, 15], [15, 15]],
  5: [[3, 3], [15, 3], [3, 15], [15, 15], [9, 9]],
  6: [[3, 3], [15, 3], [3, 15], [15, 15], [9, 3], [9, 15]],
  7: [[3, 3], [15, 3], [3, 15], [15, 15], [9, 3], [9, 15], [9, 9]],
  8: [[3, 3], [15, 3], [3, 15], [15, 15], [9, 3], [9, 15], [3, 9], [15, 9]],
  9: [[3, 3], [15, 3], [3, 15], [15, 15], [9, 3], [9, 15], [3, 9], [15, 9], [9, 9]],
};

export function handicapPoints(n) {
  return (HANDICAP_TABLE[n] || []).map(([x, y]) => ({ x, y }));
}

export function replay({ size = 19, handicap = 0, komi = DEFAULT_KOMI, humanColor = 'b', moves = [] } = {}) {
  const game = createGame({ size, handicap, komi, humanColor });
  for (const text of moves) {
    const r = playCoord(game, text);
    if (!r.ok) {
      throw new Error(`illegal move "${text}" at index ${game.moves.length}: ${r.reason}`);
    }
  }
  return game;
}

export function movesToStrings(moves) {
  return moves.map((m) => (m.type === 'pass' ? 'pass' : m.coord));
}

export function movesAfterUndo(game) {
  const i = game.moves.findLastIndex((m) => m.color === game.humanColor);
  if (i < 0) return movesToStrings(game.moves);
  return movesToStrings(game.moves.slice(0, i));
}
