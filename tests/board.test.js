import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, play, isLegal, formatCoord, parseCoord, hashBoard,
  BLACK, WHITE, EMPTY,
} from '../public/js/engine.js';
import { setup } from './helpers/setup.js';

test('坐标：formatCoord/parseCoord 往返，列跳过 I', () => {
  assert.equal(formatCoord(15, 3), 'Q16');
  assert.equal(formatCoord(0, 18), 'A1');
  assert.equal(formatCoord(8, 8), 'J11');
  assert.deepEqual(parseCoord('Q16'), { x: 15, y: 3 });
  assert.deepEqual(parseCoord('q16'), { x: 15, y: 3 });
  assert.deepEqual(parseCoord(' A1 '), { x: 0, y: 18 });
  assert.equal(parseCoord('I5'), null);
  assert.equal(parseCoord('A0'), null);
  assert.equal(parseCoord('A20'), null);
  assert.equal(parseCoord('hello'), null);
  assert.equal(parseCoord(42), null);
  assert.equal(formatCoord(19, 0), null);
});

test('空盘开局：黑先，历史盘面集合含空盘', () => {
  const g = createGame();
  assert.equal(g.turn, 'b');
  assert.equal(g.komi, 7.5);
  assert.equal(g.board.length, 361);
  assert.equal(g.positionHashes.size, 1);
  assert.equal(g.positionHashes.has(hashBoard(g.board)), true);
});

test('落子：写入 moves、切换行棋方、登记新盘面', () => {
  const g = createGame();
  const r = play(g, 15, 3); // Q16
  assert.equal(r.ok, true);
  assert.equal(r.captured, 0);
  assert.equal(g.board[3 * 19 + 15], BLACK);
  assert.equal(g.turn, 'w');
  assert.deepEqual(g.moves.at(-1), { type: 'place', x: 15, y: 3, coord: 'Q16', color: 'b', captured: 0 });
  assert.equal(g.positionHashes.size, 2);
});

test('非法着法不改动任何状态', () => {
  const g = createGame();
  play(g, 15, 3);
  const before = hashBoard(g.board);
  const r1 = play(g, 15, 3); // 已占
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'occupied');
  const r2 = play(g, 19, 0); // 越界
  assert.equal(r2.reason, 'out_of_range');
  assert.equal(hashBoard(g.board), before);
  assert.equal(g.moves.length, 1);
  assert.equal(g.turn, 'w');
});

test('提子：黑下 K11 提掉被围的白子 K10', () => {
  const g = createGame();
  setup(g, [['K10', WHITE], ['K9', BLACK], ['J10', BLACK], ['L10', BLACK]], 'b');
  const r = play(g, 9, 8); // K11
  assert.equal(r.ok, true);
  assert.equal(r.captured, 1);
  assert.equal(g.board[9 * 19 + 9], EMPTY);
  assert.equal(g.captures.b, 1);
  assert.equal(g.captures.w, 0);
});

test('提子：一次提掉多子', () => {
  const g = createGame();
  setup(g, [
    ['K10', WHITE], ['K11', WHITE],
    ['K9', BLACK], ['J10', BLACK], ['L10', BLACK], ['J11', BLACK], ['L11', BLACK],
  ], 'b');
  const r = play(g, 9, 7); // K12
  assert.equal(r.ok, true);
  assert.equal(r.captured, 2);
  assert.equal(g.board[9 * 19 + 9], EMPTY);
  assert.equal(g.board[8 * 19 + 9], EMPTY);
  assert.equal(g.captures.b, 2);
});

test('禁入点：落子后自己无气且提不掉子 → suicide', () => {
  const g = createGame();
  setup(g, [['K9', WHITE], ['K11', WHITE], ['J10', WHITE], ['L10', WHITE]], 'b');
  const r = play(g, 9, 9); // K10
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'suicide');
  assert.equal(g.board[9 * 19 + 9], EMPTY);
  assert.equal(g.moves.length, 0);
});

test('提子后自己有气 → 不算自杀', () => {
  const g = createGame();
  setup(g, [['K10', WHITE], ['K9', BLACK], ['J10', BLACK], ['L10', BLACK]], 'b');
  const r = play(g, 9, 8); // K11 提掉 K10，自己有气
  assert.equal(r.ok, true);
  assert.equal(r.captured, 1);
});

test('不是自己的回合 → not_your_turn', () => {
  const g = createGame();
  assert.equal(isLegal(g, 3, 3, 'w').reason, 'not_your_turn');
  assert.equal(isLegal(g, 3, 3, 'b').ok, true);
});
