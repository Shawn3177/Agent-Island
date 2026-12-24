// 收 Claude Code 的 http 钩子（/hook）和 Codex 的"等你批准"钩子转过来的事件（/hook/codex，见 core/codexHooks.mjs）。只听 127.0.0.1，回空的 200：
// 空回复就是"没意见"，不会拦操作，也不会往模型的上下文里加任何东西。
import http from 'node:http';
import { NONCE_HEADER, validNonce, writeReply } from './codexHookClient.mjs';

export const HOOK_PORT = 4519;
const MAX_BODY = 32 * 1024 * 1024;

/**
 * onEvent(ev, t, source, hold)：批准请求（PermissionRequest）带着 hold，返回真就是扣着不回（core/holds.mjs），以后用 hold.reply(决定) 回；别的马上回空。
 * codexReplyDir：给 Codex 的决定不放在 http 回复里，写进这个目录（文件名是钩子这一次的随机数），钩子只认那里的
 * （灵动岛关着时有人占着端口冒充也没用，见 core/codexHookClient.mjs）。没给目录、没带随机数的 Codex 请求只提醒、不能扣。
 */
export function startHookServer({ port = HOOK_PORT, onEvent, codexReplyDir = '' }) {
  const server = http.createServer(async (req, res) => {
    const end = (status, body = '') => {
      if (res.writableEnded || res.destroyed) return false;
      res.writeHead(status, { 'content-length': Buffer.byteLength(body), ...(body && { 'content-type': 'application/json' }) }).end(body);
      return true;
    };
    // 网页也能往本机端口发请求：只认本机地址的 Host 和 JSON 正文（网页发 JSON 要先过预检，这里不答应）。
    const source = { '/hook': 'claude', '/hook/codex': 'codex' }[req.url];
    const local = ['127.0.0.1', 'localhost'].some((h) => req.headers.host === `${h}:${server.address().port}`);
    if (req.method !== 'POST' || !source || !local || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) return end(404);
    let ev = null;
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) if ((size += c.length) <= MAX_BODY) chunks.push(c);
      if (size <= MAX_BODY) ev = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {} // 半路断了、不是 JSON
    if (!ev || typeof ev !== 'object') return end(200);
    const nonce = req.headers[NONCE_HEADER];
    const answerable = ev.hook_event_name === 'PermissionRequest' && (source === 'claude' || (codexReplyDir && validNonce(nonce)));
    const hold = answerable && {
      /** 回复：决定（对象）或 null（没意见，照常走 Claude / Codex 自己的批准）。已经回过、连接断了的返回 false。 */
      reply(out) {
        if (source === 'claude' || !out) return end(200, out ? JSON.stringify(out) : '');
        if (res.writableEnded || res.destroyed) return false;
        try {
          writeReply(codexReplyDir, nonce, JSON.stringify(out));
        } catch {} // 写不进去：钩子什么都取不到，Codex 照常弹自己的批准框
        return end(200);
      },
      /** 对方先断了（Claude 的钩子超时、会话关了）。 */
      onClose: (fn) => res.on('close', () => !res.writableEnded && fn()),
    };
    let kept = false;
    try {
      kept = onEvent(ev, Date.now(), source, hold || null);
    } finally {
      if (!kept) end(200);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}
