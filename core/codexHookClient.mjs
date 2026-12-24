// Codex 的"等你批准"钩子跑的就是它（命令见 core/codexHooks.mjs 的 codexHook）：把 Codex 给的 JSON 转给灵动岛，
// 等灵动岛答完，再到灵动岛的数据目录里取这一次的决定交给 Codex（在岛上直接答：允许 / 拒绝）。
//   <electron（ELECTRON_RUN_AS_NODE=1）或 node> codexHookClient.mjs <标记> <地址> <回复目录>
// 为什么决定不走 http 的回复：灵动岛关着时，谁都可以占着这个端口冒充灵动岛回"允许"。Codex 的沙箱（本机实测）就以用户自己的身份跑，
// 能读用户读得到的所有文件（放个密钥它也读得到）、也能在本机端口上收请求，但写不了它的工作目录以外的地方。
// 所以灵动岛把决定写进自己的数据目录（文件名是钩子这一次新取的随机数），钩子只认那里的文件：冒充的回什么都没用。
// 什么不对都什么也不打：Codex 照常弹自己的批准框。退出码由外面的命令兜成 0（退出码 2 加错误输出会被 Codex 当成拒绝）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const NONCE_HEADER = 'x-island-nonce'; // 这一次的随机数（钩子每次新取），也是回复文件的名字
const NONCE = /^[0-9a-f]{32}$/;
export const validNonce = (nonce) => NONCE.test(nonce ?? '');

const replyFile = (dir, nonce) => path.join(dir, `${nonce}.json`);

/** 灵动岛把给这一次的决定写进回复目录（先写临时文件再改名，钩子读不到写了一半的）。随机数不对的不写。 */
export function writeReply(dir, nonce, body) {
  if (!dir || !validNonce(nonce) || !body) return false;
  const file = replyFile(dir, nonce);
  fs.writeFileSync(`${file}.tmp`, body);
  fs.renameSync(`${file}.tmp`, file);
  return true;
}

/** 钩子取这一次的决定（取完删掉）；没有就是空。 */
export function takeReply(dir, nonce) {
  const file = replyFile(dir, nonce);
  try {
    const body = fs.readFileSync(file, 'utf8');
    fs.rmSync(file, { force: true });
    return body;
  } catch {
    return '';
  }
}

/**
 * 转给灵动岛、等它答完，返回要交给 Codex 的正文（回复目录里没有这一次的文件就是空）。http 回复的内容一概不看。
 * 连不上 0.3 秒就放弃：灵动岛没开时 Windows 连本机没人听的端口会重试近 1 秒，Codex 弹批准框只晚这么一点。
 * 灵动岛最多扣 2 分钟（core/holds.mjs 的 CODEX_HOLD_MS），这里最多等 125 秒（钩子的超时是 130 秒）。
 * 不走代理：Node 的 http 不看 HTTP_PROXY，要批准的命令、补丁不会离开本机。不留长连接（agent: false），答完进程马上退出。
 */
export function relay({ url, dir, body, connectMs = 300, totalMs = 125_000 }) {
  const nonce = crypto.randomBytes(16).toString('hex');
  return new Promise((resolve) => {
    let settled = false;
    let total = null;
    const done = (text) => {
      if (settled) return;
      settled = true;
      clearTimeout(total);
      resolve(text);
    };
    const req = http.request(url, { method: 'POST', agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'close', [NONCE_HEADER]: nonce } }, (res) => {
      res.resume();
      res.on('end', () => done(takeReply(dir, nonce)));
      res.on('error', () => done(''));
    });
    total = setTimeout(() => {
      req.destroy();
      done('');
    }, totalMs);
    req.on('socket', (s) => {
      const t = setTimeout(() => req.destroy(), connectMs);
      s.once('connect', () => clearTimeout(t));
    });
    req.on('error', () => done(''));
    req.end(body);
  });
}

async function main([, url, dir]) {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  if (!url || !dir) return;
  const out = await relay({ url, dir, body: Buffer.concat(chunks).toString('utf8') });
  if (out) process.stdout.write(out);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch(() => {});
}
