import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, chatUrl, maskKey } from '../server.js';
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

test('chatUrl：补全 /chat/completions 且幂等，非 http(s) 抛错', () => {
  assert.equal(chatUrl('https://api.example.com/v1'), 'https://api.example.com/v1/chat/completions');
  assert.equal(chatUrl('https://api.example.com/v1/'), 'https://api.example.com/v1/chat/completions');
  assert.equal(chatUrl('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1/chat/completions');
  assert.throws(() => chatUrl('file:///etc/passwd'), /http/);
  assert.throws(() => chatUrl(''), /http/);
});

test('maskKey：不泄露原文', () => {
  assert.equal(maskKey(''), '');
  assert.equal(maskKey('short'), '****');
  assert.equal(maskKey(KEY), 'sk-****7890');
});

test('未配置时 GET /api/config：hasKey 为 false，带厂商预设', async () => {
  await withServer(async ({ base }) => {
    const cfg = await (await fetch(base + '/api/config')).json();
    assert.equal(cfg.hasKey, false);
    assert.equal(cfg.keyMask, '');
    assert.equal(cfg.timeoutMs, 60000);
    assert.ok(Array.isArray(cfg.presets) && cfg.presets.length >= 5);
  });
});

test('POST /api/config：保存后只回显掩码，不回传 key 原文', async () => {
  await withServer(async ({ base, configPath }) => {
    const text = await (await post(base, '/api/config', {
      baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: KEY,
    })).text();
    assert.ok(!text.includes(KEY));
    const cfg = JSON.parse(text);
    assert.equal(cfg.hasKey, true);
    assert.equal(cfg.keyMask, 'sk-****7890');
    assert.equal(cfg.model, 'm1');
    const saved = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(saved.apiKey, KEY);
  });
});

test('POST /api/config：省略 apiKey 保留原值，clearKey 删除', async () => {
  await withServer(async ({ base, configPath }) => {
    await post(base, '/api/config', { baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: KEY });
    await post(base, '/api/config', { model: 'm2' });
    let saved = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(saved.apiKey, KEY);
    assert.equal(saved.model, 'm2');
    await post(base, '/api/config', { clearKey: true });
    saved = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(saved.apiKey, undefined);
  });
});

test('POST /api/config：拒绝非法 baseUrl', async () => {
  await withServer(async ({ base }) => {
    const res = await post(base, '/api/config', { baseUrl: 'file:///etc/passwd' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /http/);
  });
});

test('配置文件权限 600（非 Windows）', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 不支持 POSIX 权限位');
  await withServer(async ({ base, configPath }) => {
    await post(base, '/api/config', { baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: KEY });
    assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  });
});

test('POST /api/test：成功', async () => {
  const mock = await startMockLLM(() => ({ content: 'OK' }));
  try {
    await withServer(async ({ base }) => {
      const out = await (await post(base, '/api/test', { baseUrl: mock.baseUrl, model: 'm1', apiKey: KEY })).json();
      assert.equal(out.ok, true);
      assert.equal(out.sample, 'OK');
      assert.ok(out.latencyMs >= 0);
      assert.equal(mock.requests[0].model, 'm1');
      assert.equal(mock.requests[0].messages[0].content, '请只回复 OK');
      assert.equal(mock.requests[0].stream, false);
    });
  } finally {
    await mock.close();
  }
});

test('POST /api/test：失败时返回错误且不含 key', async () => {
  const mock = await startMockLLM(() => ({ status: 500, raw: '{"error":"boom"}' }));
  try {
    await withServer(async ({ base }) => {
      const text = await (await post(base, '/api/test', { baseUrl: mock.baseUrl, model: 'm1', apiKey: KEY })).text();
      assert.ok(!text.includes(KEY));
      const out = JSON.parse(text);
      assert.equal(out.ok, false);
      assert.match(out.error, /HTTP 500/);
    });
  } finally {
    await mock.close();
  }
});

test('POST /api/test：缺少 baseUrl / model → 400', async () => {
  await withServer(async ({ base }) => {
    const res = await post(base, '/api/test', {});
    assert.equal(res.status, 400);
  });
});

test('静态文件：存在的 200、不存在的 404、路径穿越被拒', async () => {
  await withServer(async ({ base }) => {
    const ok = await fetch(base + '/js/engine.js');
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(base + '/nope.txt')).status, 404);
    const trav = await fetch(base + '/..%2f..%2fpackage.json');
    assert.ok([403, 404].includes(trav.status));
  });
});
