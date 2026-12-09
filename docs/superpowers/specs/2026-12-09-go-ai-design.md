# 围棋人机对弈软件（19×19，中国规则）设计文档

日期：2026-12-09
状态：已与用户确认，待实现

## 1. 目标与范围

做一个可以人机对弈的 19×19 围棋软件：

- 页面简单，点击交叉点即落子。
- 对弈的另一方是一个大模型，通过 API key 接入（OpenAI 兼容 `chat/completions` 协议）。
- 使用中国围棋规则（子空皆地，黑贴 7.5 点，禁止全局同形再现）。
- 为这个模型写一个对应的 skill（提示词包），指导它如何读盘面、如何输出落子。

### 明确不做（YAGNI）

- 内置本地 AI 对手（用户未选）。AI 失败时的兜底见 §6.4。
- SGF 导入/导出、棋谱保存。
- Anthropic messages 等其它协议；function calling / structured outputs（为兼容 Ollama 与国产模型，一律用纯文本 JSON）。
- 联机对战、账号、排行榜、音效、手数显示开关。
- 死活的精确判定（采用启发式 + 手动修正，见 §4.6）。

## 2. 技术选型与理由

| 项 | 选择 | 理由 |
|---|---|---|
| 形态 | 本地 Node 小服务 + 静态页面 | API key 不暴露给浏览器；避开浏览器直连 LLM 的 CORS 限制 |
| 依赖 | 零 npm 依赖（只用 Node 内置模块） | 一句 `node server.js` 启动，不需要 `npm install` |
| 前端 | 原生 JS + Canvas，无框架 | 页面简单、点击即下；避免构建步骤 |
| 规则引擎 | 单一 ESM 模块，浏览器与 Node 共用 | 前后端规则完全一致；可脱离浏览器做单元测试 |
| 测试 | `node --test`（Node 内置） | 零依赖 |
| 对局状态真源 | 着法列表（move list） | 任何一方重放即可得到同一局面；悔棋 = 截断列表 |

未采用 Vite + React + TypeScript + Express：需要安装依赖与构建，对"简单"是负担，离线环境可能装不上。

## 3. 文件结构

```
97ccf3cf/
├─ server.js                 # Node 内置 http：静态文件 + 4 个接口
├─ public/
│  ├─ index.html             # 单页
│  ├─ style.css
│  └─ js/
│     ├─ engine.js           # 规则引擎（ESM，浏览器与 Node 共用）
│     └─ app.js              # 交互、渲染、请求
├─ skill/go-player/
│  ├─ SKILL.md               # 给模型的系统提示词主体（带 name/description frontmatter）
│  └─ references/
│     ├─ board-format.md     # 盘面编码规范 + 完整示例回合
│     ├─ strategy.md         # 棋理：布局、中盘、官子、何时 pass
│     └─ error-recovery.md   # 收到"非法手"反馈时如何修正
├─ tests/
│  ├─ engine.test.js         # 规则引擎单测
│  ├─ llm.test.js            # mock LLM 端到端
│  └─ helpers/mock-llm.js    # 假的 OpenAI 兼容服务
├─ docs/superpowers/specs/2026-12-09-go-ai-design.md
├─ config.json               # 本地接口配置（权限 600，不入库）
├─ .gitignore                # 忽略 config.json、node_modules
└─ README.md                 # 启动方式、配置说明、skill 说明
```

## 4. 规则引擎（`public/js/engine.js`）

ESM 模块，导出下列函数。内部坐标：`x` 为列 0..18（从左到右），`y` 为行 0..18（从上到下）。棋子取值 `0` 空 / `1` 黑 / `2` 白。

### 4.1 坐标体系

- 显示坐标：列 `A B C D E F G H J K L M N O P Q R S T`（**跳过 I**），行 `1..19`（**从下到上**）。
- `formatCoord(x, y)` → 如 `(15, 3)` → `"Q16"`；`parseCoord("Q16")` → `{x:15, y:3}`。
- 大小写不敏感；`parseCoord` 对越界、非法字母返回 `null`。

### 4.2 核心数据结构

`createGame({ size = 19, handicap = 0, komi = 7.5, humanColor = 'b' })` 返回：

```
{
  size, handicap, komi, humanColor,
  board: Int8Array(size*size),
  turn: 'b' | 'w',            // 轮到谁
  moves: [ {type:'place', x, y, color} | {type:'pass', color} ],
  captures: {b: 0, w: 0},     // b = 黑方提掉的白子数，反之
  positionHashes: Set<string>, // 已出现过的盘面哈希（不含行棋方）
  over: false,                // 是否已终局
  endReason: null | 'double_pass' | 'resign',
  winner: null | 'b' | 'w'    // 仅认输时直接确定；双 pass 终局时由数子决定
}
```

盘面哈希 = `board` 的 361 个字符拼接字符串（`'0'/'1'/'2'`）。**只含盘面、不含行棋方**，即位置超级劫（positional superko）。

### 4.3 落子与提子

`play(game, x, y)`：

1. 合法性检查（见 §4.4），非法则返回 `{ok:false, reason}`，不改动任何状态。
2. 落子。
3. 对该点四邻的对方块逐一检查：无气则整块提掉，计入 `captures`。
4. 检查己方是否无气：若落子后己方所在块无气（且第 3 步没有提到任何子）→ 判为自杀，**回滚**并返回非法。
5. 把新盘面哈希加入 `positionHashes`。
6. 切换 `turn`，把着法压入 `moves`。

### 4.4 合法性

`isLegal(game, x, y, color = game.turn)` 返回 `{ok, reason}`，`reason` 取值（同时用于给模型的报错文案）：

| reason | 含义 |
|---|---|
| `out_of_range` | 坐标越界 |
| `occupied` | 该点已有棋子 |
| `suicide` | 落子后自己无气且提不掉任何子（禁入点） |
| `ko` | 落子后盘面与历史上出现过的某个盘面完全相同（禁止全局同形再现） |
| `not_your_turn` | `color` 不是当前行棋方 |
| `game_over` | 已终局 |

劫的判定实现：在**临时副本**上执行 §4.3 的第 2–4 步，若最终盘面哈希 ∈ `positionHashes`，则判 `ko`。pass 不改变盘面，因此**不加入** `positionHashes`，也不会触发劫禁。

`legalMoves(game)` 返回当前行棋方所有合法落点 `[{x, y, coord}]`（不含 pass）。

`koPoints(game)` 返回当前行棋方因劫而禁入的坐标列表（通常为空或 1 个点），用于在 user message 与界面上标注。

### 4.5 停一手、认输、终局

- `pass(game)`：压入 `{type:'pass'}`，切换 `turn`。若**连续两次 pass**，置 `over = true`、`endReason = 'double_pass'`，`winner` 保持 `null`（由数子决定）。
- `resign(game, color)`：置 `over = true`、`endReason = 'resign'`、`winner` = 另一方。
- 终局只标记状态，**不预填分数**：死子需要人工确认，所以分数一律由数子阶段调用 `score(game, deadStones)` 计算（见 §4.6）。

### 4.6 数子与死活

**数子（中国规则，子空皆地）** `score(game, deadStones = new Set())`：

1. 把 `deadStones` 中的棋子从盘面移除（移除后可能产生新的空点，正常参与地域计算）。
2. 遍历所有连通空点区域：
   - 只与黑子相邻 → 计入黑方地域；
   - 只与白子相邻 → 计入白方地域；
   - 同时与黑白相邻，或不与任何棋子相邻 → 中立（公气），不计。
3. 黑方得分 = 黑活子数 + 黑地域；白方得分 = 白活子数 + 白地域。
4. 差值 = 黑 − 白 − komi。`> 0` 黑胜，` < 0` 白胜，`== 0` 和棋（`winner` 为 `null`）。胜负以"点"（目）表示。
5. 返回 `{black, white, blackTerritory, whiteTerritory, neutral, komi, diff, winner, summary}`，`summary` 为可直接显示的中文结果句，如「黑胜 3.5 点」。

**自动判死** `autoDead(game)`（确定性算法，结果仅作建议）：

0. 气数为 0 的块（已被围死但仍在盘上）直接判死。
1. 用 **Benson 算法**标出"无条件活棋"（pass-alive）的块 → 判活。
2. 对其余每块 G，若 G 的气数 > 12，跳过搜索，判活（避免组合爆炸）。
3. 否则做**局部杀棋搜索**：在 G 的气点及相邻对方块的气点范围内（每个候选列表最多取 10 个点，按索引升序保证确定性），枚举"对方连下 2 手、G 的行棋方每手选最优应手（提子 / 延伸 / 补气，取使 G 气数最大者；无合法应手视为 pass）"；若存在一条强制路线能在 2 手内提掉 G → 判死。搜索不检查劫禁。
4. 未被判死 → 判活。
5. 返回死子坐标集合（`Set<string>`，元素为 `"Q16"` 形式）。

界面必须展示判定结果，并允许点击任意棋子切换死/活；**手动修改优先级最高**，且修改后不再自动重判，除非用户点击"重新自动判定"。

### 4.7 让子棋

- 让子 0 / 2..9 子（1 子不提供）。
- 摆放位置（0 基坐标，星位为 3、9、15）：
  - 2 子：`(15,3) (3,15)`
  - 3 子：2 子 + `(15,15)`
  - 4 子：四角 `(3,3) (15,3) (3,15) (15,15)`
  - 5 子：4 子 + 天元 `(9,9)`
  - 6 子：4 子 + `(9,3) (9,15)`
  - 7 子：6 子 + 天元
  - 8 子：4 子 + `(9,3) (9,15) (3,9) (15,9)`
  - 9 子：8 子 + 天元
- 让子时：黑方先在星位摆好让子，**轮到白方先行**；komi = 0（黑不贴子）。此时若数子相等，判和棋。
- 非让子：黑先，komi = 7.5。

### 4.8 重放与悔棋

- `replay({size, handicap, komi, humanColor, moves})` 从空盘重放全部着法，返回终态 game。`moves` 为字符串数组，元素是坐标（大小写不敏感）或 `"pass"`，行棋方由引擎按顺序推导（非让子黑先，让子白先）。重放中任何一步非法 → 抛错（用于服务端校验客户端上报的状态）。
- 悔棋：在重放得到的 `game.moves`（对象形式）里找到最后一次 `color === humanColor` 的下标 `i`，取 `game.moves.slice(0, i)` 再重放——即撤销人类最后一手以及其后 AI 的应手；若 AI 尚未应手，效果相同。

### 4.9 盘面文本与候选点

**`toAscii(game)`** 输出给模型看的棋盘：

```
   A B C D E F G H J K L M N O P Q R S T
19 . . . . . . . . . . . . . . . . . . .
18 . . . . . . . . . . . . . . . . . . .
...
 1 . . . . . . . . . . . . . . . . . . .
```

`X` = 黑，`O` = 白，`.` = 空。行号标注在每行左侧，列标在首行。

**`candidates(game, n = 10)`** 对每个合法点打分，取前 n 个（分值相同的按坐标字典序，保证确定性）：

```
score =
  + 12 × 落子后提掉的对方子数
  + 10    若救回己方某块（该块落子前气数 ≤ 1，落子后 ≥ 2）
  + 8  ×  落子后被打吃（气数变为 1）的对方块数
  + 1.5 × min(落子后本块气数, 4)
  − 20    若落子后本块气数 == 1 且没有提到子（送吃）
  + 位置价值：星位 3、三三 2.5、小目 2.5、边上 1、中腹 0.5
  + 2     若与上一手距离 ≤ 3 格（局部应手）
  + 3     若所在空区域 ≥ 20 点且离最近己方子 ≥ 4 格（占大场）
```

每个候选点附一句中文 `reason`（不超过 40 字），按固定优先级取最显著的一项套用模板：提子 > 救子 > 打吃 > 气紧警告 > 占大场 > 局部应手 > 占角/守角 > 扩张。权重可在实现时微调，但各项语义与相对次序不变。

## 5. Skill 设计（`skill/go-player/`）

### 5.1 定位与双重用途

- `server.js` 读取它，拼成发给模型的 **system prompt**。
- 同时是一个标准 skill 包（`SKILL.md` 带 `name: go-player` / `description` frontmatter），可原样安装到 Qoder 独立使用。

### 5.2 内容分工

`SKILL.md`（主体，静态）：

1. 角色与目标：你是围棋对弈的一方，目标是赢下这盘棋。
2. 中国规则要点：不可自杀、禁止全局同形再现（劫）、可 pass、终局数子（子空皆地）、贴目。
3. 坐标体系：列 A–T 跳过 I、从左到右；行 1–19、从下到上。
4. 盘面文本格式：`X` 黑 / `O` 白 / `.` 空。
5. 输出格式：只输出一个 JSON 对象 `{"move":"Q16","reason":"不超过40字"}`；停一手写 `"move":"pass"`。
6. 常见错误清单：不下已占点、不自杀、不立即回提劫、不下无意义的单官、不在开局下二路。
7. 候选点使用原则：候选点是参考，可以采纳也可以否决；否决时理由要自洽；也可以下在候选之外的任意合法点。

`references/`（同样静态，由服务端按固定顺序拼接进 system prompt）：

- `board-format.md`：盘面编码规范 + 一个完整示例回合（含输入与期望输出）。
- `strategy.md`：布局（占角→守角/挂角→拆边）、中盘（攻击弱子、围空、破空）、官子（先大后小、收单官）、何时该 pass（无争之处、已无有价值的着点）。
- `error-recovery.md`：收到"非法手"反馈时，只输出修正后的 JSON，不要解释。

### 5.3 动态信息不进 skill

谁执子、贴目、让子数、盘面、候选点、最近着法等**一律由服务端拼进 user message**。这样 skill 保持静态可复用。服务端每次请求都读文件（按 mtime 缓存），**改 skill 立即生效，不用重启**。

## 6. LLM 对接

### 6.1 请求体

`POST /api/ai-move`，请求：

```json
{ "size": 19, "handicap": 0, "komi": 7.5, "humanColor": "b", "moves": ["Q16", "D4", "pass"] }
```

服务端处理：

1. `replay()` 重建局面（校验 moves 全部合法，且当前轮到 AI）。
2. 若对局已终局 → 返回错误。
3. 组装 system prompt（skill）与 user message（见 §6.2）。
4. 调用 `{baseUrl}/chat/completions`，参数：`model`、`messages`、`temperature: 0.3`、`max_tokens: 200`、`stream: false`。超时默认 60s（可配置）。
5. 解析并校验落子（见 §6.3），非法则重试（见 §6.4）。
6. 返回：

```json
{ "move": "D16", "reason": "守住左上角", "attempts": 1,
  "autoPass": false, "error": null, "candidates": [ ... ] }
```

`move` 为合法坐标或 `"pass"`。

### 6.2 User message 模板

```
   A B C D E F G H J K L M N O P Q R S T
19 . . . . . . . . . . . . . . . . . . .
...
 1 . . . . . . . . . . . . . . . . . . .

手数 12｜你执白｜贴目 黑贴 7.5（让子时：让 N 子，黑不贴子）
上一手 黑 Q16｜提子 黑 3 / 白 1
本手禁入点（劫）: 无
最近着法: B Q16 · W D4 · B C6

参考候选点（仅供参考，可采纳也可否决，也可下在任意合法点）:
1. D16  评分 8.2  守住左上角，呼应右边
2. Q4   评分 7.9  占右下空角
...

请只输出一个 JSON 对象：{"move":"<坐标或pass>","reason":"<不超过40字>"}
```

"本手禁入点"一行：若无劫禁点写"无"；若有，列出坐标。

### 6.3 解析与校验

- 从模型回复中取**第一个能解析的 JSON 对象**（允许被 ```json 包裹，允许前后有废话）。
- `move` 接受：`"Q16"`（大小写不敏感）、`"pass"` / `"PASS"` / `"停一手"` / `"虚着"`。
- `reason` 可缺省，缺省按空字符串处理，截断到 60 字。
- 解析失败、坐标非法、违反规则 → 进入重试。

### 6.4 重试与失败兜底（用户选定方案 A）

- 最多 **3 次**尝试。第 2、3 次时，把上一条 assistant 回复和一条 user 纠错消息追加进对话，例如：
  `你上一步的落子 Q16 非法：occupied（该点已有棋子）。请只输出修正后的 JSON。`
- 以下情况直接进入兜底，不再重试：网络错误、HTTP 非 2xx、超时、**AI 侧连续 3 次都非法**。
- **兜底行为**：AI 方自动 **pass**（`autoPass: true`，`error` 写明原因），对局继续不卡死；界面与日志明确显示失败原因，并提供「重试 AI 落子」按钮（重试会重新发起一次完整的 3 次尝试流程）。
- 用户在 AI 思考中点「跳过本手」→ 客户端 `AbortController` 取消请求，等价于 AI pass。
- 每次返回都带 `attempts`，日志里显示是否重试过。

### 6.5 配置接口

- `GET /api/config` → `{baseUrl, model, hasKey, keyMask, timeoutMs, presets}`。**永不回传 key 原文**；`keyMask` 形如 `sk-****abcd`。
- `POST /api/config` `{baseUrl, model, apiKey?, timeoutMs?, clearKey?}` → 保存到 `config.json`（权限 600）。`apiKey` 省略则保留原值；`clearKey: true` 则删除。
- `POST /api/test` `{baseUrl?, model?, apiKey?}` → 发一条极短请求验证连通性，返回 `{ok, latencyMs, model, error}`。
- `POST /api/ai-move` 见 §6.1。

厂商预设（仅填 Base URL，模型名为示例，用户可自行修改）：

| 厂商 | Base URL | 模型名示例 |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 阿里云百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 月之暗面 | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |
| 智谱 | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-plus` |
| Ollama（本地） | `http://localhost:11434/v1` | `qwen2.5:7b` |

baseUrl 拼接规则：去掉尾部 `/`；若已以 `/chat/completions` 结尾则不再追加，否则追加。

## 7. 前端（`public/`）

### 7.1 布局

- 左侧：Canvas 棋盘（自适应窗口，保持正方形），含星位、行列坐标、最后一手红点标记、劫禁点标记。
- 右侧面板：
  - 对局设置：执黑 / 执白、让子数（0 / 2–9）。
  - AI 配置：厂商预设下拉、Base URL、Model、API Key（密码框）、超时、「保存」「测试连接」。
  - 操作按钮：新对局、悔棋、停一手、认输、重试 AI 落子、跳过本手（AI 思考中可用）、重新自动判定（终局时）。
  - 对局日志：每手一行，显示手数、方、坐标、AI 的 reason、是否重试（`重试 n 次`）、自动 pass 的原因。
- 顶部状态条：轮到谁；AI 思考时显示"AI 思考中…"。

### 7.2 交互

- 鼠标悬停：半透明落子预览 + 坐标提示；非法点显示禁止样式。
- 点击交叉点：若合法立即落子并渲染，随后请求 AI 落子；若非法则状态条提示原因（对应 §4.4 的 reason）。
- AI 思考中：人类点击被忽略。
- 终局：进入数子模式，自动判死结果画在盘上（死子半透明 + 叉号），点击棋子切换死/活，分数实时重算；结果显示"黑地 X / 白地 Y / 黑贴 7.5 / 黑胜 N 点"。
- 认输：确认后终局。

### 7.3 状态管理

客户端持有 `moves` 列表与由 `replay()` 得出的 game 对象；任何操作都是"改 moves → replay → 渲染"。请求 `/api/ai-move` 时只上报 `{size, handicap, komi, humanColor, moves}`。

## 8. 配置与安全

- `config.json` 存 `{baseUrl, model, apiKey, timeoutMs}`，权限 600，写入 `.gitignore`。
- 环境变量 `GO_AI_BASE_URL` / `GO_AI_API_KEY` / `GO_AI_MODEL` / `GO_AI_TIMEOUT_MS` **各自单独覆盖**对应字段。只要 `GO_AI_API_KEY` 存在，服务端就不从 `config.json` 读取 `apiKey`，也不会把任何 key 写进 `config.json`。
- 服务端只监听 `127.0.0.1`；端口取 `PORT` 环境变量，默认 `8787`；端口被占用时自动递增（最多 +10）并打印实际 URL。
- `baseUrl` 必须以 `http://` 或 `https://` 开头，其它协议拒绝。
- 日志与错误信息中不打印 key；`GET /api/config` 不回传 key 原文。
- 前端保存配置时，若用户没有改动 key，则不提交 `apiKey` 字段。

## 9. 测试与验证

| 层 | 内容 |
|---|---|
| 规则引擎单测（`node --test`） | 坐标解析与格式化；提子（含多块同时被提）；自杀禁入；简单劫；全局同形禁手（含三劫循环）；pass 不触发劫、连续两次 pass 终局；数子（含贴 7.5、让子 komi 0、和棋）；让子摆放位置；重放与悔棋；候选点全部合法且有序；自动判死在几个典型形状上的结果（两眼活棋、被包死的一块、双活） |
| LLM 对接（mock） | 起一个假的 OpenAI 兼容服务，脚本化返回：正常坐标 / 非法坐标（已占、自杀、违劫）/ 乱码 / HTTP 500 / 超时。断言：正常落子；非法后重试并成功；3 次非法后自动 pass 且带 `autoPass` 与 `error`；超时自动 pass；`/api/test` 成功与失败；key 不出现在任何响应与日志中 |
| 浏览器实测 | 用浏览器工具打开页面，实际点击：落子、提子、劫、悔棋、让子、终局数子与手动改死活、配置保存与测试连接；截图确认 |
| 真实厂商连通性 | **无法由我验证**（没有用户的 key）。交付时说明：需用户填 key 后点「测试连接」确认 |

## 10. 验收标准

1. `node server.js` 一条命令启动，浏览器打开即玩，不需要 `npm install`。
2. 未配 key：人类能下黑；AI 侧报错后自动 pass，界面显示原因和「重试 AI 落子」按钮，对局不卡死。
3. 配好 key：AI 每手返回合法坐标，日志显示它的理由和重试次数。
4. 规则正确：不可自杀、劫禁手、提子、双方连续 pass 终局。
5. 终局按中国规则数子（子空皆地，黑贴 7.5），死子自动标注且可手动修正。
6. 悔棋、让子、选边可用。
7. `node --test` 全部通过。

## 11. 已知局限

- 大模型读文本盘面下围棋，棋力很弱，这是模型能力所限，不是实现缺陷。
- 自动判死是启发式，可能判错；界面提供手动修正作为最终依据。
- 让子时 komi 为 0，可能出现和棋。
