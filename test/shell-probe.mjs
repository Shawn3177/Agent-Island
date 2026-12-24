// shell.test.mjs 拿它在 Node 和灵动岛的程序里各跑一遍，比打出来的。会变的（时间、目录名）不打。
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [dir, ...rest] = process.argv.slice(2);
const at = (...p) => path.join(dir, ...p);
const out = { args: rest, cwd: process.cwd(), platform: process.platform, home: os.homedir(), tmp: os.tmpdir(), pathInsensitive: process.env.pAtH === process.env.PATH && 'PATH' in process.env };
/** 做一件事，出错的只记代码。 */
const code = (fn) => {
  try {
    return fn() ?? 'ok';
  } catch (e) {
    return e.code;
  }
};

fs.mkdirSync(at('a', '中 文'), { recursive: true });
fs.writeFileSync(at('a', '中 文', '字.txt'), '\ufeff第一行\n😀"<&');
fs.appendFileSync(at('a', '中 文', '字.txt'), '\n接着写');
fs.writeFileSync(at('空.txt'), '');
out.read = fs.readFileSync(at('a', '中 文', '字.txt'), 'utf8');
out.size = fs.statSync(at('a', '中 文', '字.txt')).size;
out.fresh = Math.abs(fs.statSync(at('空.txt')).mtimeMs - Date.now()) < 5000;
out.list = [fs.readdirSync(dir), fs.readdirSync(dir, { withFileTypes: true }).map((e) => [e.name, e.isDirectory()])];
out.exists = [fs.existsSync(at('空.txt')), fs.existsSync(at('没有')), fs.existsSync(at('a'))];
out.none = fs.statSync(at('没有'), { throwIfNoEntry: false }) ?? null;
out.link = fs.lstatSync(at('a')).isDirectory();
out.errors = [
  () => fs.readFileSync(at('没有')),
  () => fs.statSync(at('没有')),
  () => fs.readdirSync(at('没有')),
  () => fs.readdirSync(at('空.txt')),
  () => fs.mkdirSync(at('a')),
  () => fs.mkdirSync(at('x', 'y')),
  () => fs.mkdirSync(at('a'), { recursive: true }) && 'made',
  () => fs.rmSync(at('没有')),
  () => fs.rmSync(at('没有'), { force: true }),
  () => fs.renameSync(at('没有'), at('b')),
  () => fs.writeFileSync(at('没有', 'x'), ''),
  () => fs.realpathSync(at('没有')),
  () => fs.openSync(at('没有'), 'r') && 'opened',
  () => process.kill(process.pid, 0) && 'alive',
  () => process.kill(2 ** 22 - 3, 0) && 'alive',
].map(code);
const fd = fs.openSync(at('a', '中 文', '字.txt'), 'r');
const buf = Buffer.alloc(20);
out.part = [fs.readSync(fd, buf, 0, 9, 3), buf.toString('utf8', 0, 9), fs.readSync(fd, buf, 0, 20, 30)];
fs.closeSync(fd);
fs.renameSync(at('空.txt'), at('a', '中 文', '字.txt')); // 盖掉已有的
out.replaced = fs.readFileSync(at('a', '中 文', '字.txt'), 'utf8');
out.real = fs.realpathSync(at('A')).toLowerCase() === at('a').toLowerCase();
out.sha = crypto.createHash('sha256').update('灵动岛').digest('hex');

const run = (file, args, options) => new Promise((done) => execFile(file, args, { windowsHide: true, ...options }, (e, a, b) => done([e?.code ?? 0, Boolean(e?.killed), String(a), String(b)])));
const echo = 'console.log(JSON.stringify([process.argv.slice(1), process.env.ISLAND_X, process.cwd()])); console.error("错"); process.exit(7)';
const node = process.env.ISLAND_NODE ?? 'node.exe';
const found = String(process.env.PATH).split(path.delimiter).map((d) => path.join(d, node)).find((f) => fs.existsSync(f));
const tricky = ['a b', '', 'c"d', 'e\\', 'f\\"g', 'h\\\\', '中文 😀', '%PATH%', '^&|<>', '换\n行'];
out.exec = await Promise.all([
  run(found, ['-e', echo, ...tricky], { cwd: dir, env: { ...process.env, ISLAND_X: '值 1' } }).then(([c, k, a, b]) => [c, k, JSON.parse(a).with(2, null), b]),
  run(at('没有.exe'), [], {}).then(([c]) => c),
  run(found, ['-e', 'setTimeout(() => {}, 20000)'], { timeout: 700 }).then(([, killed]) => killed),
  run(`echo "一 二" & exit /b 4`, [], { shell: true }).then(([c, , a]) => [c, a]),
]);
out.spawn = await Promise.all([
  new Promise((done) => spawn(found, ['-e', 'process.exit(5)'], { stdio: 'ignore' }).on('exit', (c) => done(c))),
  new Promise((done) => spawn(at('没有.exe'), []).on('error', (e) => done(e.code))),
  new Promise((done) => spawn('cmd.exe', ['/d', '/s', '/c', '"exit /b 6"'], { windowsVerbatimArguments: true, stdio: 'ignore' }).on('exit', (c) => done(c))),
]);
out.pause = Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30); // core/hooks.mjs 等一下再试用的
fs.rmSync(at('a'), { recursive: true });
out.left = fs.readdirSync(dir);
console.log(JSON.stringify(out));
process.exitCode = 3;
