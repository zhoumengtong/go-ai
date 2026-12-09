import http from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  replay, candidates, toAscii, koPoints, isLegal, parseCoord, formatCoord, isPassToken,
} from './public/js/engine.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DEFAULT_PORT = 8787;

export const PRESETS = [
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { name: '月之暗面', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { name: '智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus' },
  { name: 'Ollama（本地）', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 3)}****${key.slice(-4)}`;
}

export function chatUrl(baseUrl) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(b)) throw new Error('baseUrl 必须以 http:// 或 https:// 开头');
  return b.endsWith('/chat/completions') ? b : `${b}/chat/completions`;
}

function readConfigFile(configPath) {
  try {
    return JSON.parse(readFileSync(configPath, 'utf8'));
  } catch {
    return {};
  }
}

function effectiveConfig(configPath) {
  const file = readConfigFile(configPath);
  return {
    baseUrl: process.env.GO_AI_BASE_URL || file.baseUrl || '',
    model: process.env.GO_AI_MODEL || file.model || '',
    apiKey: process.env.GO_AI_API_KEY || file.apiKey || '',
    timeoutMs: Number(process.env.GO_AI_TIMEOUT_MS || file.timeoutMs || 60000),
  };
}

function publicConfig(cfg) {
  return {
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    hasKey: Boolean(cfg.apiKey),
    keyMask: maskKey(cfg.apiKey),
    timeoutMs: cfg.timeoutMs,
    presets: PRESETS,
  };
}

async function saveConfig(configPath, patch) {
  const next = { ...readConfigFile(configPath) };
  if (typeof patch.baseUrl === 'string') next.baseUrl = patch.baseUrl.trim();
  if (typeof patch.model === 'string') next.model = patch.model.trim();
  if (patch.clearKey) delete next.apiKey;
  else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) next.apiKey = patch.apiKey.trim();
  if (patch.timeoutMs !== undefined) {
    const t = Number(patch.timeoutMs);
    if (Number.isFinite(t)) next.timeoutMs = Math.min(300000, Math.max(1000, Math.round(t)));
  }
  if (process.env.GO_AI_API_KEY) delete next.apiKey; // 环境变量优先，key 不落盘
  await writeFile(configPath, JSON.stringify(next, null, 2), { mode: 0o600 });
}

export async function callLLM({ baseUrl, model, apiKey, messages, timeoutMs = 60000, fetchImpl = fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(chatUrl(baseUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, messages, temperature: 0.3, max_tokens: 200, stream: false }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LLM HTTP ${res.status}：${text.slice(0, 200)}`);
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('LLM 响应缺少 choices[0].message.content');
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(pathname, res) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const full = path.join(PUBLIC_DIR, rel);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const buf = await readFile(full);
    res.writeHead(200, {
      'content-type': MIME[path.extname(full)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found');
  }
}

const MAX_ATTEMPTS = 3;
const REASON_TEXT = {
  out_of_range: '坐标不合法（列须为 A–T 且不含 I，行须为 1–19）',
  occupied: '该点已有棋子',
  suicide: '该点为禁入点（落子后自己无气且提不掉子）',
  ko: '该点违反劫规则（会让盘面重现历史局面）',
  not_your_turn: '还没轮到你',
  game_over: '对局已终局',
};

const sideName = (c) => (c === 'b' ? '黑' : '白');

export function buildUserMessage(game, cands) {
  const aiColor = game.humanColor === 'b' ? 'w' : 'b';
  const komiText = game.handicap > 0 ? `让 ${game.handicap} 子，黑不贴子` : `黑贴 ${game.komi}`;
  const last = game.moves.at(-1);
  const lastText = !last
    ? '无'
    : last.type === 'pass'
      ? `${sideName(last.color)} 停一手`
      : `${sideName(last.color)} ${last.coord}`;
  const ko = koPoints(game);
  const recent = game.moves.slice(-10)
    .map((m) => `${m.color === 'b' ? 'B' : 'W'} ${m.type === 'pass' ? 'pass' : m.coord}`)
    .join(' · ');
  const candText = cands.length
    ? cands.map((c, i) => `${i + 1}. ${c.coord}  评分 ${c.score.toFixed(1)}  ${c.reason}`).join('\n')
    : '（无候选点）';
  return [
    toAscii(game),
    '',
    `手数 ${game.moves.length}｜你执${sideName(aiColor)}｜贴目 ${komiText}`,
    `上一手 ${lastText}｜提子 黑 ${game.captures.b} / 白 ${game.captures.w}`,
    `本手禁入点（劫）: ${ko.length ? ko.join('、') : '无'}`,
    `最近着法: ${recent || '无'}`,
    '',
    '参考候选点（仅供参考，可采纳也可否决，也可下在任意合法点）:',
    candText,
    '',
    '请只输出一个 JSON 对象：{"move":"<坐标或pass>","reason":"<不超过40字>"}',
  ].join('\n');
}

export function buildMessages(game, cands, systemPrompt) {
  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: buildUserMessage(game, cands) },
  ];
}

export function parseMove(text) {
  if (typeof text !== 'string') return null;
  let start = text.indexOf('{');
  while (start !== -1) {
    const end = text.indexOf('}', start);
    if (end === -1) return null;
    try {
      const obj = JSON.parse(text.slice(start, end + 1));
      if (obj && typeof obj === 'object' && obj.move !== undefined) {
        return {
          move: String(obj.move).trim(),
          reason: typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 60) : '',
        };
      }
    } catch {
      // 继续尝试下一个 '{'
    }
    start = text.indexOf('{', start + 1);
  }
  return null;
}

function validateAiMove(game, moveText) {
  if (isPassToken(moveText)) return { ok: true, coord: 'pass' };
  const p = parseCoord(moveText, game.size);
  if (!p) return { ok: false, reasonText: REASON_TEXT.out_of_range };
  const legal = isLegal(game, p.x, p.y);
  if (!legal.ok) return { ok: false, reasonText: REASON_TEXT[legal.reason] || legal.reason };
  return { ok: true, coord: formatCoord(p.x, p.y, game.size) };
}

export async function requestAiMove({ game, cfg, systemPrompt, fetchImpl = fetch, maxAttempts = MAX_ATTEMPTS }) {
  const cands = candidates(game, 10);
  const messages = buildMessages(game, cands, systemPrompt);
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let content;
    try {
      content = await callLLM({ ...cfg, messages, fetchImpl });
    } catch (err) {
      return {
        move: 'pass',
        reason: '',
        attempts: attempt,
        autoPass: true,
        error: `调用模型失败：${err.message}`,
        candidates: cands,
      };
    }
    const parsed = parseMove(content);
    if (!parsed) {
      lastError = `无法从回复中解析出 JSON：${content.slice(0, 120)}`;
    } else {
      const check = validateAiMove(game, parsed.move);
      if (check.ok) {
        return {
          move: check.coord,
          reason: parsed.reason,
          attempts: attempt,
          autoPass: false,
          error: null,
          candidates: cands,
        };
      }
      lastError = `你上一步的落子 ${parsed.move} 非法：${check.reasonText}`;
    }
    messages.push({ role: 'assistant', content });
    messages.push({ role: 'user', content: `${lastError}。请只输出修正后的 JSON。` });
  }
  return {
    move: 'pass',
    reason: '',
    attempts: maxAttempts,
    autoPass: true,
    error: `连续 ${maxAttempts} 次未得到合法落子：${lastError}`,
    candidates: cands,
  };
}

export function createServer({
  configPath = path.join(ROOT, 'config.json'),
  skillDir = path.join(ROOT, 'skill', 'go-player'),
  fetchImpl = fetch,
} = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');

      if (url.pathname === '/api/config' && req.method === 'GET') {
        return sendJson(res, 200, publicConfig(effectiveConfig(configPath)));
      }

      if (url.pathname === '/api/config' && req.method === 'POST') {
        const body = await readJson(req);
        const b = String(body.baseUrl ?? '').trim();
        if (b !== '' && !/^https?:\/\//i.test(b)) {
          return sendJson(res, 400, { error: 'baseUrl 必须以 http:// 或 https:// 开头' });
        }
        await saveConfig(configPath, body);
        return sendJson(res, 200, publicConfig(effectiveConfig(configPath)));
      }

      if (url.pathname === '/api/test' && req.method === 'POST') {
        const body = await readJson(req);
        const cfg = effectiveConfig(configPath);
        const baseUrl = body.baseUrl || cfg.baseUrl;
        const model = body.model || cfg.model;
        const apiKey = body.apiKey || cfg.apiKey;
        if (!baseUrl || !model) {
          return sendJson(res, 400, { error: '请先填写 Base URL 与 Model' });
        }
        const started = Date.now();
        try {
          const content = await callLLM({
            baseUrl,
            model,
            apiKey,
            timeoutMs: cfg.timeoutMs,
            fetchImpl,
            messages: [{ role: 'user', content: '请只回复 OK' }],
          });
          return sendJson(res, 200, {
            ok: true,
            latencyMs: Date.now() - started,
            model,
            sample: content.slice(0, 50),
          });
        } catch (err) {
          return sendJson(res, 200, {
            ok: false,
            latencyMs: Date.now() - started,
            model,
            error: err.message,
          });
        }
      }

      if (url.pathname === '/api/ai-move' && req.method === 'POST') {
        const body = await readJson(req);
        let game;
        try {
          game = replay({
            size: body.size ?? 19,
            handicap: body.handicap ?? 0,
            komi: body.komi,
            humanColor: body.humanColor ?? 'b',
            moves: Array.isArray(body.moves) ? body.moves : [],
          });
        } catch (err) {
          return sendJson(res, 400, { error: `局面重放失败：${err.message}` });
        }
        if (game.over) return sendJson(res, 400, { error: '对局已终局' });
        const aiColor = game.humanColor === 'b' ? 'w' : 'b';
        if (game.turn !== aiColor) return sendJson(res, 400, { error: '还没轮到 AI' });
        const cfg = effectiveConfig(configPath);
        if (!cfg.baseUrl || !cfg.model) {
          return sendJson(res, 400, { error: '尚未配置模型接口，请先在右侧面板填写 Base URL 与 Model' });
        }
        const systemPrompt = await loadSkillPrompt(skillDir);
        const out = await requestAiMove({ game, cfg, systemPrompt, fetchImpl });
        return sendJson(res, 200, out);
      }

      if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(url.pathname, res);
      return sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || '服务器内部错误' });
    }
  });
}

const SKILL_FILES = [
  'SKILL.md',
  'references/board-format.md',
  'references/strategy.md',
  'references/error-recovery.md',
];
const skillCache = new Map();

function stripFrontmatter(text) {
  if (!text.startsWith('---')) return text.trim();
  const end = text.indexOf('\n---', 3);
  return end === -1 ? text.trim() : text.slice(end + 4).trim();
}

export async function loadSkillPrompt(skillDir) {
  const parts = [];
  for (const rel of SKILL_FILES) {
    const full = path.join(skillDir, rel);
    const { mtimeMs } = await stat(full);
    const cached = skillCache.get(full);
    if (cached && cached.mtimeMs === mtimeMs) {
      parts.push(cached.text);
      continue;
    }
    const raw = await readFile(full, 'utf8');
    const text = rel === 'SKILL.md' ? stripFrontmatter(raw) : raw.trim();
    skillCache.set(full, { mtimeMs, text });
    parts.push(text);
  }
  return parts.join('\n\n---\n\n');
}

function listenWithRetry(server, port, attemptsLeft = 10) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      listenWithRetry(server, port + 1, attemptsLeft - 1);
    } else {
      console.error(`启动失败：${err.message}`);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`围棋对弈已启动：http://127.0.0.1:${server.address().port}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  listenWithRetry(createServer(), Number(process.env.PORT || DEFAULT_PORT));
}
