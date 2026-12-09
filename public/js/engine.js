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

export function score(game, deadStones = new Set()) {
  const { size } = game;
  const b = game.board.slice();
  for (const coord of deadStones) {
    const p = parseCoord(coord, size);
    if (p) b[p.y * size + p.x] = EMPTY;
  }
  let blackStones = 0;
  let whiteStones = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === BLACK) blackStones++;
    else if (b[i] === WHITE) whiteStones++;
  }
  let blackTerritory = 0;
  let whiteTerritory = 0;
  let neutral = 0;
  const seen = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== EMPTY || seen[i]) continue;
    const region = [];
    const stack = [i];
    seen[i] = 1;
    let touchesBlack = false;
    let touchesWhite = false;
    while (stack.length > 0) {
      const cur = stack.pop();
      region.push(cur);
      for (const n of neighborsOf(size, cur)) {
        if (b[n] === EMPTY) {
          if (!seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        } else if (b[n] === BLACK) touchesBlack = true;
        else if (b[n] === WHITE) touchesWhite = true;
      }
    }
    if (touchesBlack && !touchesWhite) blackTerritory += region.length;
    else if (touchesWhite && !touchesBlack) whiteTerritory += region.length;
    else neutral += region.length;
  }
  const black = blackStones + blackTerritory;
  const white = whiteStones + whiteTerritory;
  const diff = black - white - game.komi;
  const winner = diff > 0 ? 'b' : diff < 0 ? 'w' : null;
  return {
    black,
    white,
    blackStones,
    whiteStones,
    blackTerritory,
    whiteTerritory,
    neutral,
    komi: game.komi,
    diff,
    winner,
    summary: winner === null ? '和棋' : `${winner === 'b' ? '黑' : '白'}胜 ${Math.abs(diff)} 点`,
  };
}

function chainsOf(board, size, color) {
  const seen = new Uint8Array(board.length);
  const chains = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i] !== color || seen[i]) continue;
    const g = groupAt(board, size, i);
    for (const s of g.stones) seen[s] = 1;
    chains.push({ start: i, stones: g.stones, liberties: new Set(g.liberties) });
  }
  return chains;
}

function regionsOf(board, size, color) {
  const seen = new Uint8Array(board.length);
  const regions = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i] === color || seen[i]) continue;
    const points = [];
    const boundary = new Set();
    const stack = [i];
    seen[i] = 1;
    while (stack.length > 0) {
      const cur = stack.pop();
      points.push(cur);
      for (const n of neighborsOf(size, cur)) {
        if (board[n] === color) boundary.add(n);
        else if (!seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    regions.push({ points, empties: points.filter((p) => board[p] === EMPTY), boundary });
  }
  return regions;
}

/** Benson 算法：返回"无条件活棋"的棋子索引集合 */
export function bensonAlive(board, size) {
  const alive = new Set();
  for (const color of [BLACK, WHITE]) {
    const dead = new Uint8Array(board.length);
    let changed = true;
    while (changed) {
      changed = false;
      const work = board.slice();
      for (let i = 0; i < work.length; i++) if (dead[i]) work[i] = EMPTY;
      const chains = chainsOf(work, size, color);
      const regions = regionsOf(work, size, color);
      const chainByStone = new Map();
      for (const c of chains) for (const s of c.stones) chainByStone.set(s, c);
      for (const c of chains) {
        let vital = 0;
        for (const r of regions) {
          if (![...r.boundary].every((p) => chainByStone.get(p) === c)) continue;
          if (r.empties.length > 0 && r.empties.every((p) => c.liberties.has(p))) vital++;
        }
        if (vital < 2) {
          for (const s of c.stones) dead[s] = 1;
          changed = true;
        }
      }
    }
    for (let i = 0; i < board.length; i++) if (board[i] === color && !dead[i]) alive.add(i);
  }
  return alive;
}

const xyOf = (size, i) => ({ x: i % size, y: (i - (i % size)) / size });

function attackerCandidates(board, size, group, attackerColor) {
  const set = new Set(group.liberties);
  for (const lib of group.liberties) {
    for (const n of neighborsOf(size, lib)) {
      if (board[n] !== attackerColor) continue;
      for (const p of groupAt(board, size, n).liberties) set.add(p);
    }
  }
  return [...set].filter((p) => board[p] === EMPTY).sort((a, b) => a - b).slice(0, 10);
}

function defenderCandidates(board, size, group) {
  const opp = group.color === BLACK ? WHITE : BLACK;
  const set = new Set(group.liberties);
  for (const s of group.stones) {
    for (const n of neighborsOf(size, s)) {
      if (board[n] !== opp) continue;
      for (const p of groupAt(board, size, n).liberties) set.add(p);
    }
  }
  return [...set].filter((p) => board[p] === EMPTY).sort((a, b) => a - b).slice(0, 10);
}

/** 防守方选使本块气数最大的应手；没有能增加气数的应手则视为 pass（原盘面返回） */
function bestDefense(board, size, start) {
  const group = groupAt(board, size, start);
  let best = board;
  let bestLib = group.liberties.length;
  for (const p of defenderCandidates(board, size, group)) {
    const { x, y } = xyOf(size, p);
    const placed = placeOnBoard(board, size, x, y, group.color);
    if (!placed || placed.board[start] === EMPTY) continue;
    const lib = groupAt(placed.board, size, start).liberties.length;
    if (lib > bestLib) {
      bestLib = lib;
      best = placed.board;
    }
  }
  return best;
}

/** 攻击方在 movesLeft 手内能否强制提掉 start 所在的块（不检查劫禁） */
function killSearch(board, size, start, attackerColor, movesLeft) {
  const group = groupAt(board, size, start);
  if (group.liberties.length === 0) return true;
  if (movesLeft === 0) return false;
  for (const p of attackerCandidates(board, size, group, attackerColor)) {
    const { x, y } = xyOf(size, p);
    const placed = placeOnBoard(board, size, x, y, attackerColor);
    if (!placed) continue;
    if (placed.board[start] === EMPTY) return true;
    const afterDefense = bestDefense(placed.board, size, start);
    if (killSearch(afterDefense, size, start, attackerColor, movesLeft - 1)) return true;
  }
  return false;
}

export function autoDead(game) {
  const { board, size } = game;
  const dead = new Set();
  const alive = bensonAlive(board, size);
  const seen = new Uint8Array(board.length);
  for (let i = 0; i < board.length; i++) {
    if (board[i] === EMPTY || seen[i]) continue;
    const group = groupAt(board, size, i);
    for (const s of group.stones) seen[s] = 1;
    if (alive.has(i)) continue;
    const attacker = group.color === BLACK ? WHITE : BLACK;
    const capturable = group.liberties.length === 0
      || (group.liberties.length <= 12 && killSearch(board, size, i, attacker, 2));
    if (capturable) {
      for (const s of group.stones) {
        const { x, y } = xyOf(size, s);
        dead.add(formatCoord(x, y, size));
      }
    }
  }
  return dead;
}

export function toAscii(game) {
  const { board, size } = game;
  const lines = ['   ' + COLS.slice(0, size).split('').join(' ')];
  for (let y = 0; y < size; y++) {
    const cells = [];
    for (let x = 0; x < size; x++) {
      const v = board[y * size + x];
      cells.push(v === BLACK ? 'X' : v === WHITE ? 'O' : '.');
    }
    lines.push(`${String(size - y).padStart(2, ' ')} ${cells.join(' ')}`);
  }
  return lines.join('\n');
}

function positionValue(x, y, size) {
  if (x === 9 && y === 9) return 3; // 天元
  const starX = x === 3 || x === 15;
  const starY = y === 3 || y === 15;
  if (starX && starY) return 3; // 星位
  const sanX = x === 2 || x === 16;
  const sanY = y === 2 || y === 16;
  if (sanX && sanY) return 2.5; // 三三
  if ((sanX && starY) || (starX && sanY)) return 2.5; // 小目
  const d = Math.min(x, y, size - 1 - x, size - 1 - y);
  if (d <= 1) return 1; // 一、二路
  return 0.5; // 中腹
}

function emptyRegionSizes(board, size) {
  const sizes = new Int32Array(board.length);
  const seen = new Uint8Array(board.length);
  for (let i = 0; i < board.length; i++) {
    if (board[i] !== EMPTY || seen[i]) continue;
    const region = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length > 0) {
      const cur = stack.pop();
      region.push(cur);
      for (const n of neighborsOf(size, cur)) {
        if (board[n] === EMPTY && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    for (const p of region) sizes[p] = region.length;
  }
  return sizes;
}

function nearestOwnDistance(board, size, x, y, color) {
  let best = Infinity;
  for (let i = 0; i < board.length; i++) {
    if (board[i] !== color) continue;
    const sx = i % size;
    const sy = (i - sx) / size;
    const d = Math.max(Math.abs(sx - x), Math.abs(sy - y));
    if (d < best) best = d;
  }
  return best;
}

function reasonFor({ captured, rescue, atari, selfLib, bigArea, nearLast, posValue }) {
  if (captured > 0) return `提掉 ${captured} 子`;
  if (rescue) return '救回将死的己方棋子';
  if (atari > 0) return `打吃对方 ${atari} 块`;
  if (selfLib === 1) return '气紧，落子后只剩一气';
  if (bigArea) return '占大场';
  if (nearLast) return '局部应手';
  if (posValue >= 2.5) return '占角/守角';
  return '扩张';
}

export function candidates(game, n = 10) {
  if (game.over) return [];
  const { board, size } = game;
  const color = colorOf(game.turn);
  const opp = color === BLACK ? WHITE : BLACK;
  const last = game.moves.findLast((m) => m.type === 'place');
  const regionSizes = emptyRegionSizes(board, size);
  const out = [];
  for (const m of legalMoves(game)) {
    const i = m.y * size + m.x;
    const placed = placeOnBoard(board, size, m.x, m.y, color);
    const captured = placed.captured.length;
    const selfLib = placed.selfLiberties;

    let rescue = 0;
    for (const nb of neighborsOf(size, i)) {
      if (board[nb] !== color) continue;
      if (groupAt(board, size, nb).liberties.length <= 1 && selfLib >= 2) rescue = 1;
    }

    const atariGroups = new Set();
    for (const nb of neighborsOf(size, i)) {
      if (placed.board[nb] !== opp) continue;
      const g = groupAt(placed.board, size, nb);
      if (g.liberties.length === 1) atariGroups.add(Math.min(...g.stones));
    }
    const atari = atariGroups.size;

    const posValue = positionValue(m.x, m.y, size);
    const nearLast = last
      ? Math.max(Math.abs(last.x - m.x), Math.abs(last.y - m.y)) <= 3
      : false;
    const bigArea = regionSizes[i] >= 20
      && nearestOwnDistance(board, size, m.x, m.y, color) >= 4;

    let score = 12 * captured + 10 * rescue + 8 * atari + 1.5 * Math.min(selfLib, 4);
    if (selfLib === 1 && captured === 0) score -= 20;
    score += posValue;
    if (nearLast) score += 2;
    if (bigArea) score += 3;

    out.push({
      coord: m.coord,
      x: m.x,
      y: m.y,
      score,
      reason: reasonFor({ captured, rescue, atari, selfLib, bigArea, nearLast, posValue }),
    });
  }
  out.sort((a, b) => b.score - a.score || (a.coord < b.coord ? -1 : a.coord > b.coord ? 1 : 0));
  return out.slice(0, n);
}
