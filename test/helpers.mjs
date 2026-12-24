// 测试公用的：可重放的随机数、属性测试的跑法、临时目录、源码。
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const T0 = new Date(2026, 11, 11, 9, 30).getTime();
export const MIN = 60_000;
export const HOUR = 60 * MIN;

/** 同一个种子每次给出同样的随机数。 */
export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    real: (lo, hi) => lo + next() * (hi - lo),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    bool: (p = 0.5) => next() < p,
    pick: (xs) => xs[Math.floor(next() * xs.length)],
    some: (xs, p = 0.5) => xs.filter(() => next() < p),
    list: (lo, hi, make) => Array.from({ length: r.int(lo, hi) }, (_, i) => make(i)),
    /** 一段会惹事的字：中文、表情（占两个编码单位）、引号、尖括号、换行、反斜杠。 */
    text: (lo, hi) => r.list(lo, hi, () => r.pick(['a', 'Z', '7', ' ', '中', '文', '😀', '👨‍👩', '"', "'", '<', '>', '&', '\n', '\\', '$&', '`', '#', '*', '-', '/'])).join(''),
    shuffle: (xs) => xs.map((x) => [next(), x]).sort((p, q) => p[0] - q[0]).map(([, x]) => x),
  };
  return r;
}

/**
 * 对 n 组随机输入都成立。种子固定，每次跑的一样；想多跑：ISLAND_RUNS=20 npm test（组数乘 20）。
 */
export async function forAll(n, prop) {
  const only = process.env.ISLAND_CASE;
  const cases = only ? [Number(only)] : Array.from({ length: n * Number(process.env.ISLAND_RUNS || 1) }, (_, i) => i + 1);
  for (const seed of cases) {
    try {
      await prop(random(seed * 7919), seed);
    } catch (e) {
      throw new Error(`第 ${seed} 组不成立（ISLAND_CASE=${seed} 只跑这一组）`, { cause: e });
    }
  }
}

/** 用一个临时目录做事，做完删掉。 */
export async function inTemp(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'island-test-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

export const source = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** 去掉注释的源码：注释里写着的不算。 */
export const code = (file) => source(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '');
export const UI = ['ui/island.js', 'ui/pages.js', 'ui/motion.js', 'ui/patch.js'];
export const CORE = readdirSync(new URL('../core/', import.meta.url)).map((f) => `core/${f}`);
export const SHELL = readdirSync(new URL('../shell/js/', import.meta.url), { recursive: true }).map((f) => `shell/js/${f.replaceAll('\\', '/')}`).filter((f) => /\.m?js$/.test(f));
/** 等到成立（真的异步：文件、网络）。 */
export async function until(ok, ms = 5000) {
  for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 5))) if (Date.now() > end) throw new Error(`等了 ${ms} 毫秒还没成立：${ok}`);
}

// ---------- 造会话和事件 ----------
export const desktop = (sid, host, more = {}) => ({ sessionId: sid, kind: 'interactive', entrypoint: 'claude-desktop', host, cwd: 'D:\\work\\ops', name: 'Ops', nameSource: 'user', status: 'idle', ...more });
export const terminal = (sid, more = {}) => ({ sessionId: sid, kind: 'interactive', entrypoint: 'cli', cwd: 'D:\\work\\daily', status: 'idle', ...more });
/** 从桌面会话里派出去的 claude -p：继承了 entrypoint，但没有 host（实测）。 */
export const background = (sid) => ({ sessionId: sid, kind: 'interactive', entrypoint: 'claude-desktop', cwd: 'D:\\work\\ops', status: 'busy' });
export const CODEX_ID = '01a25db0-3dfc-7281-9661-7c8aa293719f';
export const ASK = {
  questions: [
    { question: '错误提示放在哪？', header: '位置', multiSelect: false, options: [{ label: '输入框下方', description: '不打断输入' }, { label: '弹出提示框', description: '更醒目' }, { label: '页面顶部' }] },
    { question: '顺手一起改哪些？', header: '顺手改', multiSelect: true, options: [{ label: '报错文案' }, { label: '输入校验' }, { label: '记住登录' }] },
  ],
};
