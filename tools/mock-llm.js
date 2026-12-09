// 自测用的假 OpenAI 兼容服务：不消耗 API key 额度。
// 用法：node tools/mock-llm.js   →  http://127.0.0.1:8788/v1
import http from 'node:http';

const PORT = Number(process.env.MOCK_PORT || 8788);
const CANDIDATE = /^\s*\d+\.\s+([A-T]\d{1,2})\s+评分/m;

const server = http.createServer((req, res) => {
  let data = '';
  req.on('error', () => {});
  res.on('error', () => {});
  req.on('data', (c) => { data += c; });
  req.on('end', () => {
    let body = {};
    try { body = data ? JSON.parse(data) : {}; } catch { body = {}; }
    const content = String(body?.messages?.at(-1)?.content ?? '');
    const reply = content.includes('请只回复 OK')
      ? 'OK'
      : JSON.stringify({
          move: CANDIDATE.exec(content)?.[1] ?? 'pass',
          reason: '自测脚本落子',
        });
    try {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: reply } }] }));
    } catch {
      // 客户端已断开，忽略
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`假模型已启动：http://127.0.0.1:${PORT}/v1`);
});
