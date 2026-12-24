// Node 的 child_process 里灵动岛用到的两样。真正开程序的是外壳（shell/Run.cs）。
import { Emitter, host, later, onHost } from '../host.mjs';
import { Buffer } from './buffer.mjs';

const plain = (env) => (env ? Object.fromEntries(Object.entries(env)) : undefined);

/** 跑完拿输出。done(错误, 标准输出, 标准错误)：退出码不是 0 时错误的 code 是它；没跑起来时是 ENOENT 这类。 */
export function execFile(file, args, { cwd, env, timeout = 0, shell = false, maxBuffer = 1024 * 1024 } = {}, done) {
  const what = { file, args, cwd, env: plain(env ?? process.env), timeout, shell, maxBuffer };
  (async () => {
    let r;
    try {
      r = await later('exec', what);
    } catch (e) {
      return done(Object.assign(e, { killed: false }), '', '');
    }
    const { code, killed, cut } = r.head;
    const [out, err] = [r.body.subarray(0, cut), r.body.subarray(cut)].map((b) => Buffer.from(b).toString());
    if (killed) done(Object.assign(new Error(`Command failed: ${file}`), { killed: true, signal: 'SIGTERM', code: null }), out, err);
    else done(code ? Object.assign(new Error(`Command failed: ${file}\n${err}`), { killed: false, code }) : null, out, err);
  })();
}

const running = new Map();
onHost('exit', (id, code) => {
  const child = running.get(id);
  running.delete(id);
  child?.emit('exit', code);
});
/** 开起来就不等：'spawn' 开起来了，'error' 没开起来，'exit' 退了。 */
export function spawn(file, args, { cwd, env, windowsVerbatimArguments = false } = {}) {
  const id = running.size ? Math.max(...running.keys()) + 1 : 1;
  const child = Object.assign(new Emitter(), { unref() {} });
  running.set(id, child);
  queueMicrotask(() => {
    try {
      child.pid = host('spawn', id, { file, args, cwd, env: plain(env ?? process.env), verbatim: windowsVerbatimArguments });
      child.emit('spawn');
    } catch (e) {
      running.delete(id);
      child.emit('error', e);
    }
  });
  return child;
}
