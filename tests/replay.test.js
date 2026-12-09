import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, playCoord, replay, handicapPoints, movesAfterUndo, movesToStrings,
  hashBoard, formatCoord, BLACK,
} from '../public/js/engine.js';

test('handicapPoints：2~9 子标准星位', () => {
  const expect = {
    2: ['Q16', 'D4'],
    3: ['Q16', 'D4', 'Q4'],
    4: ['D16', 'Q16', 'D4', 'Q4'],
    5: ['D16', 'Q16', 'D4', 'Q4', 'K10'],
    6: ['D16', 'Q16', 'D4', 'Q4', 'K16', 'K4'],
    7: ['D16', 'Q16', 'D4', 'Q4', 'K16', 'K4', 'K10'],
    8: ['D16', 'Q16', 'D4', 'Q4', 'K16', 'K4', 'D10', 'Q10'],
    9: ['D16', 'Q16', 'D4', 'Q4', 'K16', 'K4', 'D10', 'Q10', 'K10'],
  };
  for (const [n, coords] of Object.entries(expect)) {
    assert.deepEqual(
      handicapPoints(Number(n)).map((p) => formatCoord(p.x, p.y)),
      coords,
      `让 ${n} 子`,
    );
  }
  assert.deepEqual(handicapPoints(0), []);
  assert.deepEqual(handicapPoints(1), []);
  assert.deepEqual(handicapPoints(10), []);
});

test('让子对局：黑子已摆、白先、komi 为 0', () => {
  const g = createGame({ handicap: 4 });
  assert.equal(g.turn, 'w');
  assert.equal(g.komi, 0);
  assert.equal(g.board[3 * 19 + 3], BLACK); // D16
  assert.equal(g.board[3 * 19 + 15], BLACK); // Q16
  assert.equal(g.board[15 * 19 + 3], BLACK); // D4
  assert.equal(g.board[15 * 19 + 15], BLACK); // Q4
  assert.equal(g.moves.length, 0);
  assert.equal(playCoord(g, 'D16').reason, 'occupied');
});

test('让子 1 子或 10 子 → 抛错', () => {
  assert.throws(() => createGame({ handicap: 1 }), /unsupported handicap/);
  assert.throws(() => createGame({ handicap: 10 }), /unsupported handicap/);
});

test('replay：与逐步落子结果一致', () => {
  const g = createGame();
  for (const c of ['Q16', 'D4', 'C6', 'F17', 'pass', 'Q4']) playCoord(g, c);
  const r = replay({ moves: ['Q16', 'D4', 'C6', 'F17', 'pass', 'Q4'] });
  assert.equal(hashBoard(r.board), hashBoard(g.board));
  assert.equal(r.turn, g.turn);
  assert.deepEqual(r.captures, g.captures);
  assert.deepEqual(movesToStrings(r.moves), ['Q16', 'D4', 'C6', 'F17', 'pass', 'Q4']);
});

test('replay：非法着法抛错', () => {
  assert.throws(() => replay({ moves: ['Q16', 'Q16'] }), /illegal move/);
  assert.throws(() => replay({ moves: ['ZZ'] }), /illegal move/);
  assert.throws(() => replay({ moves: ['pass', 'pass', 'Q16'] }), /illegal move/);
});

test('replay：支持让子与双 pass 终局', () => {
  const r = replay({ handicap: 2, moves: ['pass', 'pass'] });
  assert.equal(r.over, true);
  assert.equal(r.endReason, 'double_pass');
  assert.equal(r.komi, 0);
  // 让子局白先：白、黑各 pass 一次后轮到白（计划原断言 'b' 与 createGame/pass 的实现矛盾）
  assert.equal(r.turn, 'w');
});

test('悔棋：人类执黑，撤销最后一手及 AI 应手', () => {
  const g = replay({ humanColor: 'b', moves: ['Q16', 'D4', 'C6', 'F17'] });
  assert.deepEqual(movesAfterUndo(g), ['Q16', 'D4']);
});

test('悔棋：AI 尚未应手', () => {
  const g = replay({ humanColor: 'b', moves: ['Q16'] });
  assert.deepEqual(movesAfterUndo(g), []);
});

test('悔棋：人类执白', () => {
  const g = replay({ humanColor: 'w', moves: ['Q16', 'D4', 'C6', 'F17'] });
  assert.deepEqual(movesAfterUndo(g), ['Q16', 'D4', 'C6']);
});

test('悔棋：人类尚未落子时原样返回', () => {
  const g = replay({ humanColor: 'b', moves: [] });
  assert.deepEqual(movesAfterUndo(g), []);
});
