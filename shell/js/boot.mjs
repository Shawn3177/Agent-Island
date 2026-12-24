// Worker 里最先跑的：把 process、Buffer 这些 Node 里有、浏览器里没有的备好，再开主程序；或者照命令行跑一个脚本，跑完就退出。
import { Emitter, fromPage, heard, host, hostSend, pending, setKey } from './host.mjs';
import { Buffer } from './node/buffer.mjs';

addEventListener('message', ({ data }) => (data.host ? heard(data.host) : fromPage(data))); // 要赶在下面的 await 之前：晚了，先来的就丢了
setKey('__KEY__'); // 外壳第一次给出这个文件时换成真的（shell/Files.cs 的 Assets）
const boot = host('boot');
globalThis.Buffer = Buffer;

/** Windows 的环境变量不分大小写。 */
const nameOf = (o, k) => (typeof k === 'string' ? (Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase()) ?? k) : k);
const env = new Proxy(boot.env, {
  get: (o, k) => o[nameOf(o, k)],
  set: (o, k, v) => ((o[nameOf(o, k)] = String(v)), true),
  has: (o, k) => nameOf(o, k) in o,
  deleteProperty: (o, k) => delete o[nameOf(o, k)],
  getOwnPropertyDescriptor: (o, k) => Object.getOwnPropertyDescriptor(o, nameOf(o, k)),
});

const print = (where) => ({ write: (s) => void hostSend('print', Buffer.from(String(s)), where) });
globalThis.process = Object.assign(new Emitter(), {
  boot,
  env,
  pid: boot.pid,
  platform: 'win32',
  execPath: boot.exe,
  resourcesPath: boot.resources,
  argv: [boot.exe, ...boot.args],
  exitCode: 0,
  stdout: print(1),
  stderr: print(2),
  cwd: () => boot.cwd,
  getCreationTime: () => boot.born,
  /** 只用来问还在不在（信号 0）。 */
  kill(pid) {
    if (host('alive', pid)) return true;
    throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
  },
});

const line = (e) => e?.stack ?? String(e);
addEventListener('error', (e) => (globalThis.process.emit('uncaughtException', e.error ?? e.message) || boot.script ? e.preventDefault() : 0));
addEventListener('unhandledrejection', (e) => globalThis.process.emit('unhandledRejection', e.reason) && e.preventDefault());

if (boot.script) {
  const { process } = globalThis;
  process.on('unhandledRejection', (e) => (process.stderr.write(`${line(e)}\n`), (process.exitCode = 1)));
  Object.assign(console, { log: (s) => process.stdout.write(`${s}\n`), error: (s) => process.stderr.write(`${s}\n`) });
  try {
    const [{ pathToFileURL }, { resolve }] = await Promise.all([import('./node/url.mjs'), import('./node/path.mjs')]);
    process.argv[1] = resolve(boot.args[0]);
    await import(pathToFileURL(process.argv[1]).href);
    // 没有等着的事了就算跑完：命令、联网都从外壳走，数得出来。
    for (let quiet = 0; quiet < 3; quiet = pending() ? 0 : quiet + 1) await new Promise((r) => setTimeout(r, 5));
  } catch (e) {
    process.stderr.write(`${line(e)}\n`);
    process.exitCode = 1;
  }
  host('exit', process.exitCode ?? 0);
} else await import('/main.mjs');
