import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, play, playCoord, pass, resign, isLegal, legalMoves, koPoints, cloneGame,
  hashBoard, parseCoord, formatCoord, BLACK, WHITE, EMPTY,
} from '../public/js/engine.js';
import { setup } from './helpers/setup.js';

// 标准劫形：白 K9 只剩 K10 一气，黑下 K10 提子后白不能立即回提
const KO = [
  ['K9', WHITE], ['J9', BLACK], ['L9', BLACK], ['K8', BLACK],
  ['J10', WHITE], ['L10', WHITE], ['K11', WHITE],
];

test('简单劫：黑提一子后，白立即回提被判 ko', () => {
  const g = createGame();
  setup(g, KO, 'b');
  const r1 = play(g, 9, 9); // 黑 K10 提掉 K9
  assert.equal(r1.ok, true);
  assert.equal(r1.captured, 1);
  const r2 = play(g, 9, 10); // 白 K9 回提
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'ko');
  assert.deepEqual(koPoints(g), ['K9']);
  assert.equal(g.board[10 * 19 + 9], EMPTY);
});

test('劫材：别处落子两手后，白可以回提', () => {
  const g = createGame();
  setup(g, KO, 'b');
  play(g, 9, 9); // 黑 K10 提
  play(g, 0, 0); // 白 A19 劫材
  play(g, 0, 18); // 黑 A1 应
  // 劫材生效：轮到白棋时已无劫禁点（白可以回提）
  assert.deepEqual(koPoints(g), []);
  const r = play(g, 9, 10); // 白 K9 回提
  assert.equal(r.ok, true);
  assert.equal(r.captured, 1);
});

test('位置超级劫：重现任意历史盘面（不限于上一手）即禁', () => {
  const g = createGame();
  setup(g, KO, 'b');
  play(g, 9, 9);
  play(g, 0, 0);
  play(g, 0, 18);
  // 手工把"白回提后的盘面"登记为历史，验证机制本身
  const future = cloneGame(g);
  future.board[10 * 19 + 9] = WHITE; // K9 放回白子
  future.board[9 * 19 + 9] = EMPTY; // K10 清空
  g.positionHashes.add(hashBoard(future.board));
  const r = play(g, 9, 10);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ko');
});

test('pass：不改变盘面、不写入历史盘面集合、单方 pass 不终局', () => {
  const g = createGame();
  const before = g.positionHashes.size;
  assert.equal(pass(g).ok, true);
  assert.equal(g.positionHashes.size, before);
  assert.equal(g.turn, 'w');
  assert.equal(g.over, false);
  assert.deepEqual(g.moves.at(-1), { type: 'pass', x: null, y: null, coord: null, color: 'b', captured: 0 });
});

test('双方连续 pass → 终局，winner 留空待数子', () => {
  const g = createGame();
  pass(g);
  pass(g);
  assert.equal(g.over, true);
  assert.equal(g.endReason, 'double_pass');
  assert.equal(g.winner, null);
});

test('认输', () => {
  const g = createGame();
  assert.equal(resign(g, 'w').ok, true);
  assert.equal(g.over, true);
  assert.equal(g.endReason, 'resign');
  assert.equal(g.winner, 'b');
});

test('终局后不能落子 / pass / 认输', () => {
  const g = createGame();
  pass(g);
  pass(g);
  assert.equal(play(g, 3, 3).reason, 'game_over');
  assert.equal(pass(g).reason, 'game_over');
  assert.equal(resign(g, 'b').reason, 'game_over');
  assert.deepEqual(legalMoves(g), []);
});

test('legalMoves 排除已占点、禁入点、劫禁点', () => {
  const g = createGame();
  setup(g, KO, 'b');
  const black = legalMoves(g).map((m) => m.coord);
  assert.ok(black.includes('K10')); // 可提子
  assert.ok(!black.includes('K9')); // 已占
  assert.ok(!black.includes('K8')); // 已占
  play(g, 9, 9);
  const white = legalMoves(g).map((m) => m.coord);
  assert.ok(!white.includes('K9')); // 劫
  assert.ok(white.includes('A1'));
});

test('playCoord：坐标、pass、非法输入', () => {
  const g = createGame();
  assert.equal(playCoord(g, 'Q16').ok, true);
  assert.equal(g.moves.at(-1).coord, 'Q16');
  assert.equal(playCoord(g, 'PASS').ok, true);
  assert.equal(g.moves.at(-1).type, 'pass');
  assert.equal(playCoord(g, '停一手').ok, true);
  // 上面连续两手 pass 已终局；非法输入的判定改用一局新棋
  const g2 = createGame();
  assert.equal(playCoord(g2, 'Z9').reason, 'out_of_range');
  assert.equal(playCoord(g2, '').reason, 'out_of_range');
});

test('cloneGame：改动副本不影响原局', () => {
  const g = createGame();
  play(g, 3, 3);
  const c = cloneGame(g);
  play(c, 15, 15);
  assert.equal(g.moves.length, 1);
  assert.equal(c.moves.length, 2);
  assert.notEqual(hashBoard(g.board), hashBoard(c.board));
  assert.equal(g.positionHashes.size, 2);
});
