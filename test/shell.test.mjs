// 外壳（shell/*.cs）：真的编出来跑。只在 Windows 上测：编译器和 Edge 内核都是系统自带的。
// 读写文件、开程序那些：同一段脚本用 Node 跑一遍、用灵动岛的程序跑一遍，两边打出来的要一模一样。
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CODEX_HOOK_MARK, codexHook } from '../core/codexHooks.mjs';
import { NONCE_HEADER, writeReply } from '../core/codexReply.mjs';
import { buildExe } from '../scripts/app-exe.mjs';
import { source } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = path.join(ROOT, 'build', `test-${process.pid}`); // 和真的一样：程序在仓库的 build 里，源码是上一层
const skip = process.platform !== 'win32' && '外壳只有 Windows 版';
let exe = '';

before(() => {
  if (skip) return;
  // 程序的上一层要是源码：抄一份代码，和编出来的程序摆成从源码跑的样子。
  for (const f of ['main.mjs', 'core', 'shell/js', 'ui']) fs.cpSync(path.join(ROOT, f), path.join(TMP, f), { recursive: true });
  fs.cpSync(path.join(ROOT, 'test', 'shell-probe.mjs'), path.join(TMP, 'core', 'probe.mjs'));
  exe = buildExe(path.join(TMP, 'build'));
});
after(() => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const env = (dir, more) => ({ ...process.env, SHAWN_ISLAND_DIR: path.join(dir, 'island'), ...more });
const run = (file, args, dir, more, timeout = 60_000) => new Promise((done) => execFile(file, args, { env: env(dir, more), timeout }, (e, out, err) => done({ code: e?.code ?? 0, out, err })).stdin.end());
const work = (name) => (fs.mkdirSync(path.join(TMP, name), { recursive: true }), path.join(TMP, name));

test('同一段脚本，Node 跑和灵动岛的程序跑，打出来的一样：读写文件、报错的代码、跑命令、退出码', { skip, timeout: 90_000 }, async () => {
  const probe = path.join(TMP, 'core', 'probe.mjs');
  const [a, b] = await Promise.all([run(process.execPath, [probe, work('n'), 'a b"c', '\\'], TMP), run(exe, [probe, work('i'), 'a b"c', '\\'], TMP)]);
  assert.deepEqual([a.err, a.code, b.err, b.code], ['', 3, '', 3]);
  assert.deepEqual(JSON.parse(b.out), JSON.parse(a.out));
  assert.deepEqual(fs.readdirSync(path.join(TMP, 'island')).filter((f) => f.startsWith('edge')), [], '跑完把自己的缓存删了');
});

/** 照 Codex 的样子跑钩子：cmd /C 一整句，JSON 从标准输入给。 */
const hook = (url, dir, body) =>
  new Promise((done) => {
    const { commandWindows } = codexHook({ exe, replyDir: dir, tmp: '' });
    const p = spawn(process.env.ComSpec, ['/C', `"${commandWindows.replace(/http:\S+/, url)}"`], { windowsVerbatimArguments: true, env: env(dir) });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', (code) => done([code, out]));
    p.stdin.end(body);
  });

test('Codex 的钩子只认灵动岛写进回复目录的决定：端口被人占着冒充"允许"、写在别的随机数名下、灵动岛没开，都什么也不交给 Codex；永远退出 0', { skip, timeout: 60_000 }, async () => {
  const dir = work('replies');
  const allow = '{"hookSpecificOutput":{"decision":{"behavior":"allow"}},"字":"中"}';
  const body = JSON.stringify({ hook_event_name: 'PermissionRequest', 命令: '删掉"旧的"' });
  for (const [write, want] of [[(nonce) => writeReply(dir, nonce, allow), allow], [() => {}, ''], [() => writeReply(dir, 'b'.repeat(32), allow), '']]) {
    let got = '';
    const fake = http.createServer(async (req, res) => {
      for await (const c of req) got += c;
      write(req.headers[NONCE_HEADER]);
      res.end(allow);
    });
    await new Promise((up) => fake.listen(0, '127.0.0.1', up));
    const url = `http://127.0.0.1:${fake.address().port}/hook/codex`;
    assert.deepEqual(await hook(url, dir, body), [0, want]);
    assert.equal(got, body, '原样转过去');
    fake.closeAllConnections();
    await new Promise((down) => fake.close(down));
    const from = Date.now();
    assert.deepEqual(await hook(url, dir, body), [0, ''], '没人听');
    assert.ok(Date.now() - from < 2000, 'Codex 的批准框不能晚很多才出来');
  }
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.json')), [`${'b'.repeat(32)}.json`], '取过的就没了');
  // 换底子之前装的命令写的是脚本的路径：开着的 Codex 对话要等重开才换成新的，照样要认。
  const old = await run(exe, [path.join(TMP, 'core', 'codexHookClient.mjs'), CODEX_HOOK_MARK, 'http://127.0.0.1:9/hook/codex', dir], TMP);
  assert.deepEqual([old.code, old.out], [0, '']);
});

test('Edge 内核起不来：马上退出、报没成，不留一个看不见的进程（卸载、装钩子、ask-gemini 都在等它）', { skip }, async () => {
  const { code } = await run(exe, [path.join(TMP, 'core', 'hooks.mjs'), 'status'], work('none'), { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: 'C:\\没有这个目录' }, 8000);
  assert.equal(code, 1);
});

test('没开着的时候 --quit 马上退出 0：安装包、卸载都要先跑它', { skip }, async () => {
  assert.deepEqual(await run(exe, ['--quit'], work('q')), { code: 0, out: '', err: '' });
});

test('外壳只听主程序的：页面叫不动它，文件只给得出界面和代码那几个目录', () => {
  const shell = source('shell/Shell.cs');
  assert.match(shell, /GetHeader\("x-key"\) != Assets\.Key\) r = Reply\.Status\(403\)/);
  assert.match(source('shell/Files.cs'), /static readonly string\[\] Open = \{ "main\.mjs", "core\\\\", "ui\\\\", "shell\\\\js\\\\" \}/);
  assert.equal(source('shell/js/boot.mjs').split('__KEY__').length, 2, '钥匙只写在这一处');
});
