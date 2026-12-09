import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkillPrompt } from '../server.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SKILL_DIR = path.join(ROOT, 'skill', 'go-player');

test('SKILL.md 带 name / description frontmatter', async () => {
  const raw = await readFile(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  assert.match(raw, /^---\n/);
  assert.match(raw, /name:\s*go-player/);
  assert.match(raw, /description:\s*\S/);
});

test('SKILL.md 覆盖规则、坐标、输出格式、常见错误', async () => {
  const raw = await readFile(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  const keywords = [
    '中国规则', 'A B C D E F G H J K L M N O P Q R S T',
    '"move"', '"reason"', 'pass', '禁入点', '全局同形再现', '子空皆地', '7.5',
  ];
  for (const kw of keywords) assert.ok(raw.includes(kw), `缺少关键词：${kw}`);
});

test('三个 references 存在且内容充实', async () => {
  for (const f of ['board-format.md', 'strategy.md', 'error-recovery.md']) {
    const text = await readFile(path.join(SKILL_DIR, 'references', f), 'utf8');
    assert.ok(text.trim().length > 200, `${f} 内容过短`);
  }
});

test('loadSkillPrompt：剥离 frontmatter，按固定顺序拼接', async () => {
  const prompt = await loadSkillPrompt(SKILL_DIR);
  assert.ok(prompt.includes('你是一方棋手'));
  assert.ok(!prompt.includes('name: go-player'));
  const a = prompt.indexOf('# 盘面编码规范');
  const b = prompt.indexOf('# 行棋思路与策略');
  const c = prompt.indexOf('# 收到非法手反馈时');
  assert.ok(a > 0, '缺少 board-format.md');
  assert.ok(b > a, 'strategy.md 顺序不对');
  assert.ok(c > b, 'error-recovery.md 顺序不对');
});

test('loadSkillPrompt：文件改动后立即生效', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'go-skill-'));
  await mkdir(path.join(dir, 'references'), { recursive: true });
  const files = {
    'SKILL.md': '---\nname: go-player\ndescription: d\n---\n\n# 主体\n原主体\n',
    'references/board-format.md': '# 盘面编码规范\n原内容 A\n',
    'references/strategy.md': '# 行棋思路与策略\n原内容 B\n',
    'references/error-recovery.md': '# 收到非法手反馈时\n原内容 C\n',
  };
  for (const [rel, text] of Object.entries(files)) await writeFile(path.join(dir, rel), text);
  const first = await loadSkillPrompt(dir);
  assert.ok(first.includes('原内容 B'));
  const target = path.join(dir, 'references', 'strategy.md');
  await writeFile(target, '# 行棋思路与策略\n新内容 B\n');
  await utimes(target, new Date(), new Date(Date.now() + 5000));
  const second = await loadSkillPrompt(dir);
  assert.ok(second.includes('新内容 B'));
  assert.ok(!second.includes('原内容 B'));
});
