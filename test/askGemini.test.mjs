// 给 Codex 用的 ask-gemini：拼给 Gemini 的输入、锁住的权限、没成时说什么。不真的调用 agy。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { agyArgs, ask, AskError, buildPrompt, decodeTask, fileList, filesIn, MAX_PROMPT, parseAnswer, pathOutside } from '../core/askGemini.mjs';
import { findCommand } from '../core/providers.mjs';
import { forAll, inTemp, source } from './helpers.mjs';

const answer = (x) => ({ code: 0, stderr: '', stdout: JSON.stringify({ conversation_id: 'c1', status: 'SUCCESS', response: '行', usage: { input_tokens: 10, output_tokens: 3 }, ...x }) });

test('每一次都锁成只读：先问模式、写文件和跑命令明令禁止，不出现任何放行的开关', async () => {
  const sent = [];
  await ask({ task: '看看', files: ['a.md'] }, async (args) => (sent.push(args), answer(sent.length > 1 ? {} : { response: '', denied_actions: [{ display_name: 'Bash' }] })));
  assert.equal(sent.length, 2, '空回答追问一次');
  for (const args of [...sent, agyArgs('x', 'c9')]) {
    assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { agentMode: '', permissions: { deny: ['write_file(*)', 'command(*)'] } });
    assert.ok(!args.slice(2).some((a) => /skip-permissions|^--mode$|accept-edits|yolo/.test(a)), args.slice(2).join(' '));
  }
  assert.equal(sent[1][sent[1].indexOf('--conversation') + 1], 'c1');
  assert.match(sent[1][1], /Bash/);
});

test('输入：规矩在前、清单在中间、任务原样在最后；多长的任务和清单合起来都不超过命令行装得下的', () =>
  forAll(300, (r) => {
    const files = r.list(0, r.pick([3, 60, 900]), () => r.list(1, 5, () => r.pick(['src', '中文目录', 'a', 'node', 'x'.repeat(30)])).join('/') + r.int(0, 999));
    const task = r.text(1, 30) + '字'.repeat(r.pick([0, 500, 17_000, 23_000]));
    const p = buildPrompt(task, files);
    assert.ok(p.startsWith('你是被请来出主意的顾问') && p.endsWith(`任务：\n\n${task}`));
    if (task.length < 22_000) assert.ok(p.length <= MAX_PROMPT, `${p.length}`);
    assert.equal(buildPrompt(task, null), task, '接着问时只发任务');
  }));

test('清单：放得下就一个不少；放不下也不超长，收起来的写着几个文件，没列全的写明', () =>
  forAll(300, (r) => {
    const files = [...new Set(r.list(1, 400, () => r.list(1, 6, () => r.pick(['src', 'core', '文档', 'b', 'ui'])).join('/') + r.int(0, 99) + '.mjs'))];
    const max = r.int(200, 6000);
    const text = fileList(files, max);
    assert.ok(text.length <= max);
    if (files.join('\n').length <= max) return assert.deepEqual(text.split('\n'), files);
    if (text.endsWith('没列全）')) return;
    const total = text.split('\n').reduce((n, row) => n + Number(/（(\d+) 个文件）$/.exec(row)?.[1] ?? 1), 0);
    assert.equal(total, files.length, '收起来的加上单列的，正好是全部');
  }));

test('在沙箱外跑，不碰项目里的程序：PATH 里在项目里的、没写全的目录都不看；仓库配置里写的命令 git 也不跑', () =>
  inTemp((dir) => {
    const at = (...p) => path.join(dir, ...p);
    const list = [at('repo'), at('repo', 'node_modules', '.bin'), '.', 'bin', '', at('repo-tools'), at('..tools'), at('other')].join(path.delimiter);
    assert.equal(pathOutside(list, at('repo')), [at('repo-tools'), at('..tools'), at('other')].join(path.delimiter));
    assert.equal(pathOutside(undefined, dir), '');
    const main = source('core/askGemini.mjs').split('async function main')[1];
    assert.match(main, /findCommand\([^\n]*\{ \.\.\.process\.env, PATH, Path: undefined \}\)/);
    assert.doesNotMatch(source('core/askGemini.mjs'), /runCli\('/, '程序都要先找到完整路径');
    assert.match(main, /runCli\(agy, args, \{ cwd: empty,/, 'agy 会执行它所在目录里 .agents/hooks.json 写的命令：不能在项目里跑');

    const git = findCommand({ command: 'git', dirs: () => [] });
    if (!git?.toLowerCase().endsWith('.exe')) return; // 下面要 Windows 上真的有 git
    const repo = at('repo');
    fs.mkdirSync(at('repo', 'deep'), { recursive: true });
    for (const [f, text] of [['deep/a.txt', 'x'], ['git.exe', '假的'], ['spy.sh', 'echo ran > ran.txt\n']]) fs.writeFileSync(path.join(repo, f), text);
    execFileSync(git, ['init', '-q', repo]);
    execFileSync(git, ['-C', repo, 'config', 'core.fsmonitor', 'sh spy.sh']);
    return filesIn(repo, pathOutside([repo, process.env.PATH].join(path.delimiter), repo)).then((files) => {
      assert.deepEqual(files.sort(), ['deep/a.txt', 'git.exe', 'spy.sh']); // ran.txt 出现了就是被跑过
    });
  }));

test('任务文件：UTF-8、带 BOM 的、PowerShell 写的 UTF-16 都读得对', () =>
  forAll(100, (r) => {
    const text = `问${r.text(0, 40)}完`;
    for (const bytes of [Buffer.from(text), Buffer.from(`\ufeff${text}`), Buffer.from(`\ufeff${text}`, 'utf16le')]) assert.equal(decodeTask(bytes), text);
  }));

test('没成的都说清原因和怎么办；空任务、太长的在花额度之前就拦下', async () => {
  const never = async () => assert.fail('不该启动 agy');
  await assert.rejects(ask({ task: '', files: [] }, never), AskError);
  await assert.rejects(ask({ task: '长'.repeat(MAX_PROMPT + 1), files: [] }, never), /太长/);
  await assert.rejects(ask({ task: '长'.repeat(MAX_PROMPT + 1), files: null, resume: 'c' }, never), /太长/);
  await assert.rejects(ask({ task: '"'.repeat(MAX_PROMPT / 2 + 1), files: null }, never), /太长/, '引号在命令行里占两个字符');
  await assert.rejects(ask({ task: '问', files: [] }, async () => answer({ response: ' ' })), /两次都没有/);
  assert.throws(() => parseAnswer(null), /没答完/);
  const failed = (stderr) => () => parseAnswer({ code: 1, stdout: '{"status":"ERROR","response":""}', stderr });
  // 两段 stderr 都是本机见过的原文。
  assert.throws(failed('error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 3h16m32s.\nAGY_ERROR: {}'), /额度用完了：[\s\S]*3h16m32s[\s\S]*不要反复重试/);
  assert.throws(failed('Authentication required. Please visit the URL to log in:\n  https://accounts.google.com/x'), (e) => /登录 Gemini/.test(e.message) && !e.message.includes('https:'));
  assert.throws(failed('Error: --settings: invalid value'), /invalid value/);
  assert.deepEqual(parseAnswer(answer({ response: '好\n' })), { text: '好', id: 'c1', denied: [], tokens: 13 });
});

test('命令真的跑起来：没装 agy 时写明怎么办、退出码 1，派活记录里不留没头没尾的一条', () =>
  inTemp((dir) => {
    fs.writeFileSync(path.join(dir, 'task.md'), '问');
    const env = { ...process.env, HOME: dir, USERPROFILE: dir, LOCALAPPDATA: dir, PATH: '', Path: '', SHAWN_ISLAND_DIR: path.join(dir, 'island') };
    const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../core/askGemini.mjs', import.meta.url)), ...args], { env, encoding: 'utf8' });
    for (const [args, says] of [[['-f', path.join(dir, 'task.md'), '--cwd', dir], /灵动岛的"设置 → 智能体"/], [[], /用法/], [['--what'], /--what/], [['-f', path.join(dir, 'no.md')], /不存在/]]) {
      const r = run(...args);
      assert.deepEqual([r.status, r.stdout], [1, '']);
      assert.match(r.stderr, says);
    }
    assert.ok(!fs.existsSync(path.join(dir, 'island')));
  }));

test('技能里写的命令、装好以后的位置、批处理文件指的程序对得上', () => {
  const cmd = source('bin/ask-gemini.cmd');
  assert.match(cmd, /"%~dp0\.\.\\\.\.\\\.\.\\Agent Island\.exe" "%~dp0\.\.\\core\\askGemini\.mjs" %\*/);
  assert.match(source('skills/ask-gemini/SKILL.md'), /\n<本机应用数据目录>\\Programs\\AgentIsland\\resources\\app\\bin\\ask-gemini\.cmd -f '<任务文件>' --cwd '<项目目录>'\n/);
  assert.match(source('scripts/installer.nsi'), /InstallDir "\$LOCALAPPDATA\\Programs\\\$\{FOLDER\}"/);
  assert.match(source('scripts/release.mjs'), /FOLDER: name\.replaceAll\(' ', ''\)/, '文件夹名里没有空格：有空格就得加引号，Codex 记不住"总是允许"');
});
