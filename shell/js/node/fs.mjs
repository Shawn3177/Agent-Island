// Node 的 fs 里灵动岛用到的几样，真正读写的是外壳（shell/Files.cs）。
import { Emitter, host, hostBytes, hostSend, newId, onHost } from '../host.mjs';
import { Buffer } from './buffer.mjs';

const bytes = (x) => (typeof x === 'string' ? Buffer.from(x) : x);
const missing = (op, p) => Object.assign(new Error(`ENOENT: no such file or directory, ${op} '${p}'`), { code: 'ENOENT' });

export function readFileSync(file, enc) {
  const b = Buffer.from(hostBytes('read', String(file)));
  return enc ? b.toString(enc.encoding ?? enc) : b;
}
export const writeFileSync = (file, body) => void hostSend('write', bytes(body), String(file), false);
export const appendFileSync = (file, body) => void hostSend('write', bytes(body), String(file), true);
export const existsSync = (p) => (p ? host('exists', String(p)) : false);

const kind = (k) => ({ isDirectory: () => k === 'd', isFile: () => k === 'f', isSymbolicLink: () => k === 'l' });
function stat(p, follow, { throwIfNoEntry = true } = {}) {
  const s = host('stat', String(p), follow);
  if (s) return { size: s[0], mtimeMs: s[1], ...kind(s[2]) };
  if (throwIfNoEntry) throw missing('stat', p);
}
export const statSync = (p, o) => stat(p, true, o);
export const lstatSync = (p, o) => stat(p, false, o);
/** Node 没有的：一次问好几个文件的大小，没有的是 -1。 */
export const sizesSync = (files) => (files.length ? host('stats', files) : []);
export const readdirSync = (dir, { withFileTypes = false } = {}) => host('readdir', String(dir)).map(([name, k]) => (withFileTypes ? { name, ...kind(k) } : name));
export const mkdirSync = (dir, { recursive = false } = {}) => void host('mkdir', String(dir), recursive);
export const rmSync = (p, { recursive = false, force = false } = {}) => void host('rm', String(p), recursive, force);
export const renameSync = (from, to) => void host('rename', String(from), String(to));
export const realpathSync = Object.assign((p) => host('real', String(p)), { native: (p) => host('real', String(p)) });
export const rm = (p, o, done) => {
  try {
    rmSync(p, o);
    done(null);
  } catch (e) {
    done(e);
  }
};

// 打开只记下是哪个文件，读的时候一次要到：每叫一次外壳都有一两毫秒。
export function openSync(file) {
  if (!existsSync(file)) throw missing('open', file);
  return { file };
}
export function readSync(fd, buf, at, n, from) {
  const got = hostBytes('read-at', fd.file, from, n);
  buf.set(got, at);
  return got.length;
}
export const closeSync = () => {};

/** 看着一个目录：fn('change' | 'rename', 相对路径 | null)。 */
const watching = new Map();
onHost('watch', (id, what, name) => watching.get(id)?.fn(what, name));
onHost('watch-error', (id, message) => watching.get(id)?.emit('error', new Error(message)));
export function watch(dir, options, fn) {
  const id = newId();
  const w = Object.assign(new Emitter(), { fn, close: () => watching.delete(id) && host('unwatch', id) });
  watching.set(id, w);
  try {
    host('watch', id, String(dir), Boolean(options?.recursive));
  } catch (e) {
    watching.delete(id);
    throw e;
  }
  return w;
}

export const promises = {
  async rm(p, { maxRetries = 0, retryDelay = 100, ...o } = {}) {
    for (let i = 0; ; i++) {
      try {
        return rmSync(p, o);
      } catch (e) {
        if (i >= maxRetries) throw e;
        await new Promise((r) => setTimeout(r, retryDelay * (i + 1)));
      }
    }
  },
};

export default { readFileSync, writeFileSync, appendFileSync, existsSync, statSync, lstatSync, sizesSync, readdirSync, mkdirSync, rmSync, rm, renameSync, realpathSync, openSync, readSync, closeSync, watch, promises };
