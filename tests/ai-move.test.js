import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, parseMove, buildUserMessage } from '../server.js';
import { replay, candidates } from '../public/js/engine.js';
import { startMockLLM } from './helpers/mock-llm.js';

const KEY = 'sk-test-1234567890';

async function withServer(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'go-ai-'));
  const configPath = path.join(dir, 'config.json');
  const server = createServer({ configPath });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn({ base, configPath });
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const post = (base, p, body) => fetch(base + p, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function withAi(handler, fn) {
  const mock = await startMockLLM(handler);
  try {
    await withServer(async ({ base }) => {
      await post(base, '/api/config', { baseUrl: mock.baseUrl, model: 'm1', apiKey: KEY });
      await fn({ base, mock });
    });
  } finally {
    await mock.close();
  }
}

test('parseMove：容忍代码块与多余文字', () => {
  assert.deepEqual(parseMove('{"move":"Q16","reason":"占角"}'), { move: 'Q16', reason: '占角' });
  assert.deepEqual(parseMove('好的\n```json\n{"move":"D4","reason":"x"}\n```'), { move: 'D4', reason: 'x' });
  assert.deepEqual(parseMove('前缀 {"move":"pass"} 后缀'), { move: 'pass', reason: '' });
  assert.equal(parseMove('没有 JSON'), null);
  assert.equal(parseMove('{"move":'), null);
  assert.equal(parseMove(null), null);
});

test('buildUserMessage：含棋盘、手数、执子、贴目、候选点与输出要求', () => {
  const game = replay({ moves: ['Q16'] });
  const msg = buildUserMessage(game, candidates(game, 10));
  assert.match(msg, /^ {3}A B C D E F G H J K L M N O P Q R S T\n/);
  assert.ok(msg.includes('手数 1｜你执白｜贴目 黑贴 7.5'));
  assert.ok(msg.includes('上一手 黑 Q16'));
  assert.ok(msg.includes('本手禁入点（劫）: 无'));
  assert.ok(msg.includes('参考候选点'));
  assert.ok(msg.includes('请只输出一个 JSON 对象'));
});

test('正常落子：返回合法坐标与理由，attempts=1，系统提示词来自 skill', async () => {
  await withAi(() => ({ content: '```json\n{"move":"Q16","reason":"占右上星位"}\n```' }), async ({ base, mock }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
    assert.equal(out.move, 'Q16');
    assert.equal(out.reason, '占右上星位');
    assert.equal(out.attempts, 1);
    assert.equal(out.autoPass, false);
    assert.equal(out.error, null);
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0].messages[0].role, 'system');
    assert.ok(mock.requests[0].messages[0].content.includes('你是一方棋手'));
    assert.equal(mock.requests[0].temperature, 0.3);
    assert.equal(mock.requests[0].stream, false);
  });
});

test('非法手重试：第一次已占点，第二次合法，纠错消息写入对话', async () => {
  let n = 0;
  await withAi(() => {
    n += 1;
    return { content: n === 1 ? '{"move":"D4","reason":"x"}' : '{"move":"Q16","reason":"占角"}' };
  }, async ({ base, mock }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
    assert.equal(out.move, 'Q16');
    assert.equal(out.attempts, 2);
    assert.equal(out.autoPass, false);
    assert.equal(mock.requests.length, 2);
    const retry = mock.requests[1].messages.at(-1);
    assert.equal(retry.role, 'user');
    assert.match(retry.content, /已有棋子/);
  });
});

test('三次非法 → 自动 pass 并写明原因', async () => {
  await withAi(() => ({ content: '{"move":"D4","reason":"x"}' }), async ({ base, mock }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
    assert.equal(out.move, 'pass');
    assert.equal(out.autoPass, true);
    assert.equal(out.attempts, 3);
    assert.match(out.error, /连续 3 次/);
    assert.equal(mock.requests.length, 3);
  });
});

test('乱码回复 → 重试三次后自动 pass', async () => {
  await withAi(() => ({ content: '我不知道该下哪里' }), async ({ base }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
    assert.equal(out.move, 'pass');
    assert.equal(out.autoPass, true);
    assert.match(out.error, /无法从回复中解析出 JSON/);
  });
});

test('模型主动 pass → 直接 pass，不算失败', async () => {
  await withAi(() => ({ content: '{"move":"pass","reason":"没有价值了"}' }), async ({ base }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
    assert.equal(out.move, 'pass');
    assert.equal(out.autoPass, false);
    assert.equal(out.reason, '没有价值了');
  });
});

test('HTTP 500 → 立即自动 pass，不重试', async () => {
  await withAi(() => ({ status: 500, raw: '{"error":"boom"}' }), async ({ base, mock }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
    assert.equal(out.move, 'pass');
    assert.equal(out.autoPass, true);
    assert.equal(out.attempts, 1);
    assert.match(out.error, /HTTP 500/);
    assert.equal(mock.requests.length, 1);
  });
});

test('超时 → 自动 pass', async () => {
  const mock = await startMockLLM(() => ({ content: '{"move":"Q16"}', delayMs: 2000 }));
  try {
    await withServer(async ({ base }) => {
      await post(base, '/api/config', { baseUrl: mock.baseUrl, model: 'm1', apiKey: KEY, timeoutMs: 1000 });
      const out = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).json();
      assert.equal(out.move, 'pass');
      assert.equal(out.autoPass, true);
      assert.match(out.error, /调用模型失败/);
    });
  } finally {
    await mock.close();
  }
});

test('未配置接口 → 400 并提示', async () => {
  await withServer(async ({ base }) => {
    const res = await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /尚未配置/);
  });
});

test('还没轮到 AI → 400', async () => {
  await withServer(async ({ base }) => {
    const res = await post(base, '/api/ai-move', { humanColor: 'b', moves: [] });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /还没轮到 AI/);
  });
});

test('非法 moves → 400', async () => {
  await withServer(async ({ base }) => {
    const res = await post(base, '/api/ai-move', { humanColor: 'b', moves: ['Q16', 'Q16'] });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /局面重放失败/);
  });
});

test('对局已终局 → 400', async () => {
  await withServer(async ({ base }) => {
    const res = await post(base, '/api/ai-move', { humanColor: 'b', moves: ['pass', 'pass'] });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /终局/);
  });
});

test('响应中不含 api key', async () => {
  await withAi(() => ({ content: '{"move":"Q16","reason":"x"}' }), async ({ base }) => {
    const text = await (await post(base, '/api/ai-move', { humanColor: 'b', moves: ['D4'] })).text();
    assert.ok(!text.includes(KEY));
  });
});

test('人类执白：AI 执黑先手', async () => {
  await withAi(() => ({ content: '{"move":"Q16","reason":"x"}' }), async ({ base, mock }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'w', moves: [] })).json();
    assert.equal(out.move, 'Q16');
    assert.ok(mock.requests[0].messages[1].content.includes('你执黑'));
  });
});

test('让子棋：AI 执白先手，提示词写明不贴子', async () => {
  await withAi(() => ({ content: '{"move":"K10","reason":"x"}' }), async ({ base, mock }) => {
    const out = await (await post(base, '/api/ai-move', { humanColor: 'b', handicap: 4, moves: [] })).json();
    assert.equal(out.move, 'K10');
    assert.equal(out.autoPass, false);
    assert.ok(mock.requests[0].messages[1].content.includes('让 4 子，黑不贴子'));
  });
});
