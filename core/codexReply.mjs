// 给 Codex 的决定放在哪：灵动岛写进自己的数据目录，Codex 的钩子程序（shell/CodexHook.cs）来取。为什么不走 http 的回复，写在那边。
import fs from 'node:fs';
import path from 'node:path';

export const NONCE_HEADER = 'x-island-nonce'; // 这一次的随机数（钩子每次新取），也是回复文件的名字
const NONCE = /^[0-9a-f]{32}$/;
export const validNonce = (nonce) => NONCE.test(nonce ?? '');

/** 写给这一次的决定（先写临时文件再改名，钩子读不到写了一半的）。随机数不对的不写。 */
export function writeReply(dir, nonce, body) {
  if (!dir || !validNonce(nonce) || !body) return false;
  const file = path.join(dir, `${nonce}.json`);
  fs.writeFileSync(`${file}.tmp`, body);
  fs.renameSync(`${file}.tmp`, file);
  return true;
}
