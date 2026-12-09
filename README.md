# 围棋对弈（19×19 · 中国规则 · AI 由 API key 驱动）

一个本地运行的人机对弈围棋软件：页面简单，点击棋盘即落子；AI 一方通过你填入的 API key 调用大模型（OpenAI 兼容 `chat/completions`）落子。规则采用中国围棋规则（子空皆地，黑贴 7.5 点 / 3¾ 子）。

## 运行

需要 Node.js ≥ 22，无需安装任何依赖。

```bash
node server.js
```

终端会打印 `围棋对弈已启动：http://127.0.0.1:8787`，用浏览器打开该地址即可。端口被占用时会自动顺延到下一个可用端口，以终端打印的地址为准；也可用 `PORT=9000 node server.js` 指定。

## 配置 AI

右侧"AI 配置"面板：

| 字段 | 说明 |
| --- | --- |
| 厂商预设 | 一键填入 OpenAI / DeepSeek / 阿里云百炼 / 月之暗面 / 智谱 / Ollama 的 Base URL 与示例模型 |
| Base URL | OpenAI 兼容接口根地址，必须以 `http://` 或 `https://` 开头 |
| Model | 模型名，如 `gpt-4o`、`deepseek-chat` |
| API Key | 只保存在本机服务端 `config.json`（权限 600，已加入 `.gitignore`），页面只回显掩码如 `sk-****7890` |
| 超时 | 单次请求超时毫秒数，默认 60000，范围 1000–300000 |

点"保存"后生效；点"测试连接"会向接口发一句"请只回复 OK"，用来确认 Base URL / Model / Key 可用。

也可以用环境变量覆盖（优先级高于 `config.json`，逐字段生效）：

```bash
GO_AI_BASE_URL=https://api.deepseek.com/v1 \
GO_AI_MODEL=deepseek-chat \
GO_AI_API_KEY=sk-... \
node server.js
```

设置了 `GO_AI_API_KEY` 时，服务端不再读写 `config.json` 里的 `apiKey`。

## 怎么下

- 点棋盘交叉点即落子；悬停会预览落子，禁入点显示红叉。
- **停一手**：pass。双方连续停一手即终局，自动进入数子。
- **悔棋**：撤回到你上一手之前（AI 的应手一并撤销）。
- **认输**：直接结束对局。
- **让子**：2–9 子，黑方先在星位摆子，白方先行，黑不贴子。
- **执白**：你执白时 AI（黑）先行。

终局后进入数子界面：软件会自动判定死子（半透明 + 红叉），你可以点击任意棋子切换死/活，分数实时重算；点"重新自动判定"恢复自动结果。中国规则按子空皆地计，黑贴 7.5 点。

## AI 是怎么落子的

1. 服务端把你的着法列表重放成局面（前后端共用同一份 `public/js/engine.js`，规则完全一致）。
2. 服务端把盘面转成 19 行文本，并附上本地启发式算出的最多 10 个候选点（含评分与理由），作为参考。
3. 系统提示词来自 `skill/go-player/`（`SKILL.md` + 三份 references），要求模型只输出 `{"move":"<坐标或pass>","reason":"<不超过40字>"}`。
4. 服务端校验落子合法性；非法则在下一轮把原因反馈给模型重试，最多 3 次。
5. 3 次仍非法，或请求超时/报错 → AI 自动停一手，日志里写明原因，并出现"重试 AI 落子"按钮；对局不会卡死。

## skill 包

`skill/go-player/` 同时是一份可独立安装的 skill：

```
skill/go-player/
├── SKILL.md              # 规则要点、坐标体系、输出格式、常见错误
└── references/
    ├── board-format.md   # 盘面文本编码规范
    ├── strategy.md       # 行棋思路与策略
    └── error-recovery.md # 收到非法手反馈时怎么改
```

修改这些文件后无需重启服务，下次请求会自动重新加载。

## 目录结构

```
server.js                  静态文件 + /api/config、/api/test、/api/ai-move + skill 加载 + LLM 调用
public/index.html          页面骨架
public/style.css           样式
public/js/engine.js        规则引擎（坐标、落子提子、劫、终局、重放、数子、判死、盘面文本、候选点）
public/js/board-view.js    Canvas 棋盘渲染与命中
public/js/app.js           对局状态、接口调用、面板与日志
skill/go-player/           给模型的系统提示词包
tests/                     node --test 单测（引擎、服务端、skill、AI 落子接口）
tools/mock-llm.js          自测用假模型服务
```

## 测试

```bash
node --test tests/*.test.js
```

不消耗 key 额度跑通全链路：

```bash
node tools/mock-llm.js        # 假模型：http://127.0.0.1:8788/v1
node server.js                # 另开一个终端
```

然后在页面里把 Base URL 填成 `http://127.0.0.1:8788/v1`、Model 填 `mock`、API Key 随便填一串，点"测试连接"应提示连接成功，接着就能对弈。

## 已知局限

- 死子自动判定是启发式（Benson 无条件活棋 + 有界杀棋搜索），复杂死活可能判错，务必手动核对。
- 模型棋力取决于所选模型；候选点只是参考，不保证质量。
- 不支持 SGF 导入导出、不支持本地 AI、不支持联网对弈。
- 禁全局同形再现按"盘面哈希"实现（不含轮到谁），因此比单纯的劫更严格。
