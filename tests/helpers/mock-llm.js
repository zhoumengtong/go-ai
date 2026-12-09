import http from 'node:http';

/**
 * 假的 OpenAI 兼容服务。
 * handler(body, index) 返回 { content?, status?, raw?, delayMs? }。
 * requests 数组按顺序记录每次请求体。
 */
export function startMockLLM(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    req.on('error', () => {});
    res.on('error', () => {});
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => {
      const body = data ? JSON.parse(data) : {};
      requests.push(body);
      const out = handler(body, requests.length - 1) || {};
      const send = () => {
        const payload = out.raw !== undefined
          ? out.raw
          : JSON.stringify({ choices: [{ message: { role: 'assistant', content: out.content ?? '' } }] });
        try {
          res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
          res.end(payload);
        } catch {
          // 客户端已断开（例如超时测试），忽略
        }
      };
      if (out.delayMs) setTimeout(send, out.delayMs);
      else send();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        requests,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}
