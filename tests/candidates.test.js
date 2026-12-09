import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, playCoord, toAscii, candidates, isLegal, parseCoord,
  BLACK, WHITE,
} from '../public/js/engine.js';
import { setup } from './helpers/setup.js';

test('toAscii：列标 + 19 行，X/O/. 映射与坐标一致', () => {
  const g = createGame();
  playCoord(g, 'Q16'); // 黑
  playCoord(g, 'D4'); // 白
  const lines = toAscii(g).split('\n');
  assert.equal(lines.length, 20);
  assert.equal(lines[0], '   A B C D E F G H J K L M N O P Q R S T');
  assert.equal(lines[1].startsWith('19 '), true);
  assert.equal(lines[4], '16 . . . . . . . . . . . . . . . X . . .');
  assert.equal(lines[16], ' 4 . . . O . . . . . . . . . . . . . . .');
  assert.equal(lines[19].startsWith(' 1 '), true);
});

test('candidates：全部合法、按分数降序、reason 不超过 40 字', () => {
  const g = createGame();
  const c = candidates(g, 10);
  assert.equal(c.length, 10);
  for (const item of c) {
    const p = parseCoord(item.coord);
    assert.equal(isLegal(g, p.x, p.y).ok, true);
    assert.ok(item.reason.length > 0 && item.reason.length <= 40);
  }
  for (let i = 1; i < c.length; i++) assert.ok(c[i - 1].score >= c[i].score);
});

test('candidates：能提子的点排第一，理由写明提子', () => {
  const g = createGame();
  setup(g, [['K10', WHITE], ['K9', BLACK], ['J10', BLACK], ['L10', BLACK]], 'b');
  const c = candidates(g, 5);
  assert.equal(c[0].coord, 'K11');
  assert.match(c[0].reason, /提掉/);
});

test('candidates：落子后只剩一气且无提子的点被扣分', () => {
  const g = createGame();
  setup(g, [
    ['K10', BLACK],
    ['K9', WHITE], ['J10', WHITE], ['L10', WHITE], ['J11', WHITE], ['L11', WHITE],
  ], 'b');
  const c = candidates(g, 400);
  const tight = c.find((x) => x.coord === 'K11');
  const safe = c.find((x) => x.coord === 'A1');
  assert.ok(tight);
  assert.match(tight.reason, /气紧/);
  assert.ok(tight.score < safe.score);
});

test('candidates：救回将死己方棋子', () => {
  const g = createGame();
  // 黑 K10 只剩 K11 一气；黑下 K11 后整块有 3 气以上
  setup(g, [['K10', BLACK], ['K9', WHITE], ['J10', WHITE], ['L10', WHITE]], 'b');
  const c = candidates(g, 5);
  const rescue = c.find((x) => x.coord === 'K11');
  assert.ok(rescue);
  assert.match(rescue.reason, /救回/);
});

test('candidates：终局返回空数组', () => {
  const g = createGame();
  playCoord(g, 'pass');
  playCoord(g, 'pass');
  assert.deepEqual(candidates(g), []);
});
