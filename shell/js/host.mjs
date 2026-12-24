// 叫外壳做事的两种办法（另一头是 shell/Host.cs），和外壳报来的事。只在主程序的 Worker 里用。
const utf8 = new TextEncoder();
const text = new TextDecoder('utf-8', { ignoreBOM: true });
let key = '';
export const setKey = (k) => (key = k);

const NONE = new Uint8Array(0);

/** 当场做完就回：同步请求，外壳在它那头就地回答。raw 是跟在参数后面的字节。 */
function call(op, args, raw) {
  const head = utf8.encode(JSON.stringify(args) + (raw ? '\n' : ''));
  const body = new Uint8Array(head.length + (raw?.length ?? 0));
  body.set(head);
  if (raw) body.set(raw, head.length);
  const x = new XMLHttpRequest();
  x.open('POST', `/__host/${op}`, false);
  x.setRequestHeader('x-key', key);
  x.responseType = 'arraybuffer';
  x.send(body);
  const got = new Uint8Array(x.response ?? NONE);
  if (x.status !== 200) throw failure(got.length ? JSON.parse(text.decode(got)) : { message: `外壳没答应（${x.status}）` }, op, args[0]);
  return got;
}
export const host = (op, ...args) => JSON.parse(text.decode(call(op, args)));
/** 拿回来的是字节（读文件）。 */
export const hostBytes = (op, ...args) => call(op, args);
/** 送过去的带着字节（写文件）。 */
export const hostSend = (op, raw, ...args) => JSON.parse(text.decode(call(op, args, raw)));

/** 报错写成 Node 那样：core/ 按 code 判断（ENOENT、EPERM……）。 */
export function failure({ code, message }, op, what) {
  const e = new Error(`${code ? `${code}: ` : ''}${message}${typeof what === 'string' ? `，${op} '${what}'` : ''}`);
  if (code) e.code = code;
  return e;
}

// ---------- 外壳报来的事 ----------

const listeners = new Map();
export function onHost(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
}
export function heard([name, ...args]) {
  for (const fn of listeners.get(name) ?? []) fn(...args);
}

/** 页面发来的：主程序把窗口摆好、说可以收了（load）才交给它，之前来的先存着。 */
let deliver = null;
const early = [];
export const fromPage = (data) => (deliver ? deliver(data) : void early.push(data));
export function acceptPage(fn) {
  deliver = fn;
  early.splice(0).forEach(fn);
}

const waiting = new Map(); // 编号 → 等着的
/** 要等的：叫外壳起头，做完了它报一声，再去取。返回 { head, body }。 */
export function later(op, ...args) {
  const id = host(op, ...args);
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject, op }));
}
export const pending = () => waiting.size;
onHost('done', (id) => {
  const w = waiting.get(id);
  waiting.delete(id);
  const all = hostBytes('take', id);
  const cut = all.indexOf(10);
  const head = JSON.parse(text.decode(all.subarray(0, cut)));
  if (head?.error) w?.reject(failure(head, w.op));
  else w?.resolve({ head, body: all.subarray(cut + 1) });
});

let seq = 0;
/** 外壳按编号认的东西（看着的目录、开的程序、联网）用的编号。 */
export const newId = () => ++seq;

/** 最小的事件：on / once / off / emit。 */
export class Emitter {
  #on = new Map();
  on(name, fn) {
    this.#on.set(name, [...(this.#on.get(name) ?? []), fn]);
    return this;
  }
  once(name, fn) {
    const one = (...a) => (this.off(name, one), fn(...a));
    one.of = fn;
    return this.on(name, one);
  }
  off(name, fn) {
    this.#on.set(name, (this.#on.get(name) ?? []).filter((x) => x !== fn && x.of !== fn));
    return this;
  }
  emit(name, ...a) {
    const list = this.#on.get(name) ?? [];
    for (const fn of list) fn(...a);
    return list.length > 0;
  }
}
