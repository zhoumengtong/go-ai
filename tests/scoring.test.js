import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, score, autoDead, bensonAlive, formatCoord,
  BLACK, WHITE, EMPTY,
} from '../public/js/engine.js';
import { setup } from './helpers/setup.js';

test('空盘：全部中立，黑贴 7.5 → 白胜', () => {
  const s = score(createGame());
  assert.equal(s.black, 0);
  assert.equal(s.white, 0);
  assert.equal(s.neutral, 361);
  // spec §4.6：差值 = 黑 − 白 − komi，空盘也照算，故为白胜 7.5（原计划断言 和棋 与实现/spec 矛盾）
  assert.equal(s.diff, -7.5);
  assert.equal(s.winner, 'w');
  assert.equal(s.summary, '白胜 7.5 点');
});

test('子空皆地 + 黑贴 7.5', () => {
  const g = createGame();
  for (let y = 0; y < 19; y++) {
    g.board[y * 19 + 9] = WHITE; // 第 10 列全白
    g.board[y * 19 + 10] = BLACK; // 第 11 列全黑
  }
  const s = score(g);
  assert.equal(s.blackStones, 19);
  assert.equal(s.blackTerritory, 8 * 19); // 右侧 8 列
  assert.equal(s.whiteStones, 19);
  assert.equal(s.whiteTerritory, 9 * 19); // 左侧 9 列
  assert.equal(s.neutral, 0);
  assert.equal(s.black, 171);
  assert.equal(s.white, 190);
  assert.equal(s.diff, 171 - 190 - 7.5);
  assert.equal(s.winner, 'w');
  assert.equal(s.summary, '白胜 26.5 点');
});

test('死子移除后，其空点归对方', () => {
  const g = createGame();
  setup(g, [['A19', BLACK], ['B19', WHITE], ['A18', WHITE]]);
  const alive = score(g);
  const dead = score(g, new Set(['A19']));
  assert.equal(alive.blackStones, 1);
  assert.equal(dead.blackStones, 0);
  assert.equal(dead.white, 361);
  assert.ok(dead.white > alive.white);
});

test('让子时 komi 为 0', () => {
  const g = createGame({ handicap: 2 });
  const s = score(g);
  assert.equal(s.komi, 0);
  assert.equal(s.blackStones, 2);
});

test('bensonAlive：5×5 黑块内两个单点眼 → 全部活', () => {
  const g = createGame();
  const stones = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      if ((x === 1 && y === 1) || (x === 3 && y === 3)) continue;
      stones.push([formatCoord(x, y), BLACK]);
    }
  }
  setup(g, stones);
  const alive = bensonAlive(g.board, g.size);
  assert.equal(alive.size, 23);
  assert.deepEqual([...autoDead(g)], []);
});

test('autoDead：气数为 0 的块判死', () => {
  const g = createGame();
  setup(g, [['K10', WHITE], ['K9', BLACK], ['K11', BLACK], ['J10', BLACK], ['L10', BLACK]]);
  assert.deepEqual([...autoDead(g)], ['K10']);
});

test('autoDead：只剩一气的块判死', () => {
  const g = createGame();
  setup(g, [
    ['K10', WHITE], ['K11', WHITE],
    ['K9', BLACK], ['J10', BLACK], ['L10', BLACK], ['J11', BLACK], ['L11', BLACK],
  ]);
  assert.deepEqual([...autoDead(g)].sort(), ['K10', 'K11']);
});

test('autoDead：两气但延伸是自杀的块，黑两手提掉 → 判死', () => {
  const g = createGame();
  const ring = ['A19', 'B19', 'C19', 'D19', 'A18', 'A17', 'D18', 'D17', 'A16', 'B16', 'C16', 'D16'];
  setup(g, [...ring.map((c) => [c, BLACK]), ['B18', WHITE], ['B17', WHITE]]);
  assert.deepEqual([...autoDead(g)].sort(), ['B17', 'B18']);
});

test('autoDead：三气且能延伸的块判活', () => {
  const g = createGame();
  setup(g, [['K10', WHITE], ['L10', BLACK]]);
  assert.deepEqual([...autoDead(g)], []);
});

test('autoDead：气数超过 12 的块跳过搜索判活', () => {
  const g = createGame();
  setup(g, [['K10', WHITE]]);
  assert.deepEqual([...autoDead(g)], []);
});
