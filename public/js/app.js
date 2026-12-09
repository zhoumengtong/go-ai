import {
  replay, playCoord, movesAfterUndo, movesToStrings, koPoints, formatCoord, parseCoord,
  score, autoDead, resign, EMPTY, isLegal,
} from './engine.js';
import { createBoardView } from './board-view.js';

const $ = (id) => document.getElementById(id);
const els = {
  status: $('status'),
  canvas: $('board'),
  log: $('log'),
  humanColor: $('human-color'),
  handicap: $('handicap'),
  btnNew: $('btn-new'),
  btnUndo: $('btn-undo'),
  btnPass: $('btn-pass'),
  btnResign: $('btn-resign'),
  btnRetry: $('btn-retry'),
  btnSkip: $('btn-skip'),
  cfgPreset: $('cfg-preset'),
  cfgBaseUrl: $('cfg-base-url'),
  cfgModel: $('cfg-model'),
  cfgKey: $('cfg-key'),
  cfgTimeout: $('cfg-timeout'),
  cfgMsg: $('cfg-msg'),
  btnSaveCfg: $('btn-save-cfg'),
  btnTestCfg: $('btn-test-cfg'),
  btnClearKey: $('btn-clear-key'),
  scorePanel: $('score-panel'),
  scoreBlack: $('score-black'),
  scoreWhite: $('score-white'),
  scoreDetail: $('score-detail'),
  btnRedetect: $('btn-redetect'),
};

const REASON = {
  out_of_range: '坐标越界',
  occupied: '该点已有棋子',
  suicide: '禁入点（落子后自己无气）',
  ko: '劫禁点（全局同形再现）',
  not_your_turn: '还没轮到你',
  game_over: '对局已终局',
};

const state = {
  moves: [],
  humanColor: 'b',
  handicap: 0,
  game: null,
  thinking: false,
  aiFailed: false,
  scoring: false,
  dead: new Set(),
  log: [],
  epoch: 0,
  abort: null,
  resultText: '',
  presets: [],
  hasKey: false,
  keyMask: '',
};

const aiColor = () => (state.humanColor === 'b' ? 'w' : 'b');
const sideName = (c) => (c === 'b' ? '黑' : '白');

const view = createBoardView(els.canvas, { onPlay: humanPlay, onToggleDead: toggleDead });

let flashTimer = null;
function flash(text) {
  els.status.textContent = text;
  els.status.classList.add('warn');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    els.status.classList.remove('warn');
    render();
  }, 2500);
}

function rebuild() {
  state.game = replay({
    handicap: state.handicap,
    humanColor: state.humanColor,
    moves: state.moves,
  });
}

function pushLog(text, kind = '') {
  state.log.push({ text, kind });
}

function render() {
  const g = state.game;
  view.set({
    game: g,
    dead: state.dead,
    scoring: state.scoring,
    koPoints: state.scoring ? [] : koPoints(g),
  });

  let text;
  if (state.resultText) text = state.resultText;
  else if (state.scoring) text = '终局：点击棋子可切换死/活';
  else if (state.thinking) text = 'AI 思考中…';
  else if (g.over) text = '对局结束';
  else if (g.turn === state.humanColor) text = `轮到你（${sideName(g.turn)}）`;
  else text = `轮到 AI（${sideName(g.turn)}）`;
  els.status.textContent = text;

  const noHumanMove = !g.moves.some((m) => m.color === state.humanColor);
  els.btnUndo.disabled = state.thinking || state.scoring || g.over || noHumanMove;
  els.btnPass.disabled = state.thinking || state.scoring || g.over;
  els.btnResign.disabled = state.thinking || state.scoring || g.over;
  els.btnRetry.hidden = !(state.aiFailed && !state.thinking && !state.scoring && !g.over);
  els.btnSkip.hidden = !state.thinking;

  if (state.scoring) {
    const s = score(g, state.dead);
    els.scorePanel.hidden = false;
    els.scoreBlack.textContent = String(s.black);
    els.scoreWhite.textContent = String(s.white);
    els.scoreDetail.textContent =
      `黑子 ${s.blackStones} + 黑空 ${s.blackTerritory}；白子 ${s.whiteStones} + 白空 ${s.whiteTerritory}；黑贴 ${s.komi}；${s.summary}`;
  } else {
    els.scorePanel.hidden = true;
  }

  els.log.replaceChildren(...state.log.map((e) => {
    const li = document.createElement('li');
    li.textContent = e.text;
    if (e.kind) li.className = e.kind;
    return li;
  }));
  els.log.scrollTop = els.log.scrollHeight;
}

function newGame() {
  state.epoch += 1;
  state.abort?.abort();
  state.abort = null;
  state.humanColor = els.humanColor.value;
  state.handicap = Number(els.handicap.value);
  state.moves = [];
  state.log = [];
  state.dead = new Set();
  state.scoring = false;
  state.thinking = false;
  state.aiFailed = false;
  state.resultText = '';
  rebuild();
  pushLog(`新对局：你执${sideName(state.humanColor)}，${state.handicap ? `让 ${state.handicap} 子` : '黑贴 7.5'}`);
  render();
  maybeAi();
}

function humanPlay(cell) {
  const g = state.game;
  if (state.thinking || state.scoring || g.over) return;
  const coord = formatCoord(cell.x, cell.y);
  const r = playCoord(g, coord);
  if (!r.ok) {
    flash(`不能下在 ${coord}：${REASON[r.reason] || r.reason}`);
    return;
  }
  state.moves = movesToStrings(g.moves);
  state.aiFailed = false;
  pushLog(`${g.moves.length}. ${sideName(state.humanColor)} ${coord}${r.captured ? `（提 ${r.captured} 子）` : ''}`);
  render();
  maybeAi();
}

function maybeAi() {
  const g = state.game;
  if (g.over) return enterScoring();
  if (g.turn !== aiColor()) return;
  requestAi();
}

async function requestAi() {
  const epoch = state.epoch;
  state.thinking = true;
  state.abort = new AbortController();
  render();
  let out;
  try {
    const res = await fetch('/api/ai-move', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        handicap: state.handicap,
        humanColor: state.humanColor,
        moves: state.moves,
      }),
      signal: state.abort.signal,
    });
    const data = await res.json().catch(() => ({}));
    out = res.ok
      ? data
      : { move: 'pass', reason: '', attempts: 0, autoPass: true, error: data.error || `HTTP ${res.status}` };
  } catch (err) {
    out = {
      move: 'pass',
      reason: '',
      attempts: 0,
      autoPass: true,
      error: err.name === 'AbortError' ? '已跳过本手' : `网络错误：${err.message}`,
    };
  } finally {
    if (epoch === state.epoch) {
      state.thinking = false;
      state.abort = null;
    }
  }
  if (epoch !== state.epoch) return;

  let r = playCoord(state.game, out.move);
  if (!r.ok) {
    out = { ...out, move: 'pass', autoPass: true, error: `AI 返回的落子非法：${out.move}` };
    r = playCoord(state.game, 'pass');
  }
  state.moves = movesToStrings(state.game.moves);

  const n = state.game.moves.length;
  const tag = out.autoPass
    ? `（自动停一手：${out.error}）`
    : out.attempts > 1
      ? `（重试 ${out.attempts - 1} 次）`
      : '';
  pushLog(
    `${n}. ${sideName(aiColor())} ${out.move === 'pass' ? '停一手' : out.move}${out.reason ? ` — ${out.reason}` : ''}${tag}`,
    out.autoPass ? 'warn' : '',
  );
  state.aiFailed = Boolean(out.autoPass);
  render();
  maybeAi();
}

function undo() {
  const g = state.game;
  if (state.thinking || state.scoring || g.over) return;
  if (!g.moves.some((m) => m.color === state.humanColor)) return;
  state.moves = movesAfterUndo(g);
  state.aiFailed = false;
  state.resultText = '';
  rebuild();
  pushLog('— 悔棋 —');
  render();
  maybeAi();
}

function passTurn() {
  const g = state.game;
  if (state.thinking || state.scoring || g.over) return;
  playCoord(g, 'pass');
  state.moves = movesToStrings(g.moves);
  state.aiFailed = false;
  pushLog(`${g.moves.length}. ${sideName(state.humanColor)} 停一手`);
  render();
  maybeAi();
}

function resignGame() {
  const g = state.game;
  if (state.thinking || state.scoring || g.over) return;
  if (!window.confirm('确定认输吗？')) return;
  resign(g, state.humanColor);
  state.resultText = `${sideName(aiColor())}胜（${sideName(state.humanColor)}认输）`;
  pushLog(`${sideName(state.humanColor)} 认输`);
  render();
}

function updateResult() {
  const s = score(state.game, state.dead);
  state.resultText = `终局：黑 ${s.black} / 白 ${s.white}（黑贴 ${s.komi}）→ ${s.summary}`;
  return s;
}

function enterScoring() {
  state.scoring = true;
  state.dead = autoDead(state.game);
  updateResult();
  pushLog(state.resultText);
  render();
}

function toggleDead(coord) {
  if (!state.scoring) return;
  const p = parseCoord(coord, state.game.size);
  if (!p) return;
  if (state.game.board[p.y * state.game.size + p.x] === EMPTY) return;
  if (state.dead.has(coord)) state.dead.delete(coord);
  else state.dead.add(coord);
  updateResult();
  render();
}

function redetectDead() {
  if (!state.scoring) return;
  state.dead = autoDead(state.game);
  updateResult();
  render();
}

function onSettingChange() {
  if (state.game.moves.length === 0 && !state.thinking) newGame();
  else flash('设置已改动，点击「新对局」生效');
}

els.btnNew.addEventListener('click', newGame);
els.btnUndo.addEventListener('click', undo);
els.btnPass.addEventListener('click', passTurn);
els.btnResign.addEventListener('click', resignGame);
els.btnRetry.addEventListener('click', () => {
  state.aiFailed = false;
  render();
  requestAi();
});
function setCfgMsg(text, kind = '') {
  els.cfgMsg.textContent = text;
  els.cfgMsg.className = `msg ${kind}`;
}

async function loadConfig() {
  const res = await fetch('/api/config');
  const cfg = await res.json();
  state.presets = cfg.presets || [];
  state.hasKey = Boolean(cfg.hasKey);
  state.keyMask = cfg.keyMask || '';
  els.cfgPreset.replaceChildren(
    new Option('自定义', ''),
    ...state.presets.map((p) => new Option(p.name, p.name)),
  );
  els.cfgBaseUrl.value = cfg.baseUrl || '';
  els.cfgModel.value = cfg.model || '';
  els.cfgTimeout.value = String(cfg.timeoutMs);
  els.cfgKey.value = '';
  els.cfgKey.placeholder = state.hasKey ? `已保存：${state.keyMask}` : 'sk-...';
}

function onPresetChange() {
  const p = state.presets.find((x) => x.name === els.cfgPreset.value);
  if (!p) return;
  els.cfgBaseUrl.value = p.baseUrl;
  els.cfgModel.value = p.model;
}

function configBody() {
  const body = {
    baseUrl: els.cfgBaseUrl.value.trim(),
    model: els.cfgModel.value.trim(),
    timeoutMs: Number(els.cfgTimeout.value) || 60000,
  };
  const key = els.cfgKey.value.trim();
  if (key) body.apiKey = key;
  return body;
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function saveConfig() {
  setCfgMsg('保存中…');
  const { ok, status, data } = await postJson('/api/config', configBody());
  if (!ok) {
    setCfgMsg(data.error || `保存失败（HTTP ${status}）`, 'warn');
    return;
  }
  setCfgMsg('已保存', 'ok');
  await loadConfig();
}

async function testConfig() {
  setCfgMsg('测试中…');
  const { ok, status, data } = await postJson('/api/test', configBody());
  if (!ok) {
    setCfgMsg(data.error || `测试失败（HTTP ${status}）`, 'warn');
    return;
  }
  setCfgMsg(
    data.ok
      ? `连接成功（${data.latencyMs} ms，回复：${data.sample}）`
      : `连接失败：${data.error}`,
    data.ok ? 'ok' : 'warn',
  );
}

async function clearKey() {
  const { ok, data } = await postJson('/api/config', { clearKey: true });
  if (!ok) {
    setCfgMsg(data.error || '清除失败', 'warn');
    return;
  }
  setCfgMsg('已清除 Key', 'ok');
  await loadConfig();
}

els.btnSkip.addEventListener('click', () => state.abort?.abort());
els.humanColor.addEventListener('change', onSettingChange);
els.handicap.addEventListener('change', onSettingChange);
els.cfgPreset.addEventListener('change', onPresetChange);
els.btnSaveCfg.addEventListener('click', saveConfig);
els.btnTestCfg.addEventListener('click', testConfig);
els.btnClearKey.addEventListener('click', clearKey);
els.btnRedetect.addEventListener('click', redetectDead);

window.__go = {
  state,
  clickCell(x, y) { humanPlay({ x, y }); },
  isLegal(x, y) { return isLegal(state.game, x, y).ok; },
  pass: passTurn,
  undo,
  resign: resignGame,
  toggleDead,
};

newGame();
loadConfig().catch((err) => setCfgMsg(`读取配置失败：${err.message}`, 'warn'));
