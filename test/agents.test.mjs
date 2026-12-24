// 各家智能体：装没装、登没登录、账号、版本、更新（core/providers.mjs），登录、退出、更新背后的流程（core/agents.mjs），跑命令（core/run.mjs）。
// "同一家一次只做一件事、慢的旧结果不盖掉新的"在 test/proofs.test.mjs 里把先后顺序都走了一遍。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createAgents } from '../core/agents.mjs';
import { makeT, STRINGS } from '../core/i18n.mjs';
import { checkProvider, defaultAgents, findApp, findCommand, installUrl, installCommand, isNewer, mergePath, parseUninstall, parseVersion, partVersion, planLabel, PROVIDERS, readAccount, readStatus, safeForCmd, updateCommand } from '../core/providers.mjs';
import { cleanEnv, runCli } from '../core/run.mjs';
import { forAll, inTemp } from './helpers.mjs';

const provider = (vendor) => PROVIDERS.find((p) => p.vendor === vendor);
const cliOf = (vendor) => provider(vendor).parts.find((x) => x.kind === 'cli');

test('只收能用命令行不开界面调用的几家：每家都有命令行；桌面 App 都写明程序名；退出登录只给实测过的三家', () => {
  for (const p of PROVIDERS) {
    assert.ok(p.parts.some((x) => x.kind === 'cli'), `${p.name} 没有命令行：主力 agent 调不动的不收`);
    for (const x of p.parts) assert.ok(x.kind === 'cli' || x.exe);
    for (const lang of ['zh', 'en']) assert.match(installUrl(p, lang), /^https:\/\//);
  }
  assert.ok(!provider('trae'), 'TRAE 的命令行只给企业旗舰版，个人调不动，不收');
  assert.deepEqual(PROVIDERS.filter((p) => p.parts.some((x) => x.logout)).map((p) => p.vendor), ['claude', 'codex', 'gemini']);
  assert.deepEqual(PROVIDERS.filter((p) => p.parts.some((x) => x.loginClears)).map((p) => p.vendor), ['codex']);
  assert.deepEqual([installUrl(provider('qoder'), 'zh'), installUrl(provider('qoder'), 'en')], ['https://docs.qoder.cn/cli/installation', 'https://docs.qoder.com/cli/installation']);
});

test('一键安装：每家都有官方的命令；写死的、经过 cmd 不会变样；装到的地方找得到；要 npm 却没有 npm 的不给', () => {
  const env = { USERPROFILE: 'U:', APPDATA: 'A:', LOCALAPPDATA: 'L:', SystemRoot: 'C:\\Windows' };
  const at = (npm) => ({ env, findCommand: (part) => (part.command === 'npm' ? npm : null) });
  // 各家脚本把程序放在哪（照脚本里写的）；npm 的都在 npm 目录。
  const lands = { claude: ['U:', '.local', 'bin'], codex: ['L:', 'Programs', 'OpenAI', 'Codex', 'bin'], gemini: ['L:', 'agy', 'bin'], grok: ['U:', '.grok', 'bin'], kimi: ['U:', '.kimi-code', 'bin'], qwen: ['L:', 'qwen-code', 'bin'], minimax: ['U:', '.minimax-code'] };
  for (const p of PROVIDERS) for (const lang of ['zh', 'en']) {
    const how = installCommand(p, lang, at('C:\\nodejs\\npm.cmd'));
    assert.ok(safeForCmd([how.file, ...how.args].join(' ')), `${p.name}：命令里有 cmd 会另作解释的字符`);
    const viaScript = how.file.endsWith('powershell.exe');
    const clis = p.parts.filter((x) => x.kind === 'cli');
    if (viaScript) {
      assert.match(how.args.at(-1), /iex \(irm https:\/\/[\w.-]+\/[\w./-]+\.ps1\)/, p.name);
      assert.ok(clis[0].dirs(env).includes(path.join(...lands[p.vendor])), `${p.name} 装完找不到`);
    } else assert.ok(clis.some((x) => x.npm === how.args.at(-1) && x.dirs(env).includes(path.join('A:', 'npm'))), `${p.name}：装的包和登记的命令行对不上`);
    for (const npm of [null, 'C:\\R&D\\npm.cmd']) assert.equal(Boolean(installCommand(p, lang, at(npm))), viaScript, `${p.name}：没有 npm`);
  }
  assert.deepEqual(['zh', 'en'].map((lang) => installCommand(provider('qoder'), lang, at('npm.cmd')).args.at(-1)), ['@qodercn-ai/qoderclicn', '@qoder-ai/qodercli']);
});

test('没定过名单时列哪几家：Claude、登录了的、已经有它东西的、用着的 Codex', () =>
  forAll(200, (r) => {
    const states = Object.fromEntries(PROVIDERS.map((p) => [p.vendor, r.pick(['in', 'out', 'installed', 'missing', 'error', undefined])]));
    const used = r.some(['claude', 'codex', 'gemini', 'grok'], 0.3);
    const codexOn = r.bool();
    const list = defaultAgents((v) => states[v], { codexOn, used });
    for (const { vendor: v } of PROVIDERS) assert.equal(list.includes(v), v === 'claude' || states[v] === 'in' || used.includes(v) || (v === 'codex' && codexOn));
  }));

test('找命令：先看各家常装的目录再看 PATH，同一个目录里优先 .exe', () =>
  inTemp((dir) => {
    const at = (...p) => {
      const file = path.join(dir, ...p);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '');
      return file;
    };
    const env = { PATH: [path.join(dir, 'none'), path.join(dir, 'bin')].join(path.delimiter), APPDATA: dir, LOCALAPPDATA: dir, USERPROFILE: dir };
    assert.equal(findCommand(cliOf('codex'), env), null);
    for (const place of [['bin', 'codex.bat'], ['bin', 'codex.cmd'], ['bin', 'codex.exe'], ['npm', 'codex.cmd']]) {
      const file = at(...place);
      assert.equal(findCommand(cliOf('codex'), env), file);
    }
    assert.equal(findCommand(cliOf('gemini'), { PATH: '', LOCALAPPDATA: dir }), null);
    assert.equal(findCommand(cliOf('gemini'), { PATH: '', LOCALAPPDATA: dir, x: at('agy', 'bin', 'agy.exe') }), path.join(dir, 'agy', 'bin', 'agy.exe'));
    assert.equal(findCommand(cliOf('claude'), { USERPROFILE: dir, APPDATA: dir, x: at('.local', 'bin', 'claude.exe') }), path.join(dir, '.local', 'bin', 'claude.exe'));
  }));

test('各家查登录的真实输出：登了、确定没登、说不清（说不清的不能当没登录：点了登录，Codex 会先清掉原来的）', () => {
  const said = [
    ['claudeJson', 0, '{"loggedIn": true, "email": "user@example.com"}', true],
    ['claudeJson', 1, '{"loggedIn": false}', false],
    ['claudeJson', 1, 'error: something broke', null],
    ['claudeJson', 0, '{"loggedIn": "yes"}', null],
    ['codex', 0, '', true],
    ['codex', 1, 'Not logged in', false],
    ['codex', 1, 'Error reading auth.json: permission denied', null],
    ['exit01', 0, 'Signed in as user@example.com (Google OAuth).', true],
    ['exit01', 1, '', false],
    ['exit01', 1, 'Error: could not verify saved credentials: dial tcp: no such host', null],
    ['exit01', 2, '', null],
  ];
  for (const [read, code, text, want] of said) for (const out of ['stdout', 'stderr']) if (out === 'stdout' || read !== 'claudeJson') assert.equal(readStatus(read, { code, [out]: text }), want, `${read} ${code} ${text}`);
});

test('账号和套餐只从官方命令的输出里读；用密钥登的，密钥一个字不留', () => {
  const claude = { loggedIn: true, authMethod: 'claude.ai', email: 'a@b.com', orgName: "a@b.com's Organization", subscriptionType: 'max', planTier: 'max_20x' };
  assert.deepEqual(readAccount('claudeJson', { stdout: JSON.stringify(claude) }), { email: 'a@b.com', plan: 'Max 20x', method: 'claude' });
  assert.equal(readAccount('claudeJson', { stdout: '{"subscriptionType":"pro"}' }).plan, 'Pro');
  assert.equal(readAccount('claudeJson', { stdout: 'x' }), null);
  assert.deepEqual(readAccount('codex', { stdout: 'Logged in using ChatGPT\n' }), { method: 'chatgpt' });
  assert.deepEqual(readAccount('codex', { stderr: 'Logged in using an API key - sk-proj-***abcd\n' }), { method: 'apikey' });
  assert.deepEqual(readAccount('exit01', { stdout: 'Signed in as a@b.com (Google OAuth).\n' }), { email: 'a@b.com', method: 'google' });
  assert.deepEqual([readAccount('codex', {}), readAccount('exit01', { stdout: 'Not signed in.' })], [null, null]);
  assert.deepEqual(['plus', 'max_20x', '', null, 7].map(planLabel), ['Plus', 'Max 20x', undefined, undefined, undefined]);
});

test('版本号：从各种输出里取，按数字比（不按字符串），预发布的后缀不算新', () =>
  forAll(300, (r) => {
    const v = () => [r.int(0, 12), r.int(0, 200), r.int(0, 200)];
    const [a, b] = [v(), r.bool(0.3) ? v().with(0, 1) : v()];
    const text = (x) => x.join('.');
    const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    assert.equal(isNewer(text(a), text(b)), cmp > 0);
    assert.equal(isNewer(`${text(a)}-beta.1`, text(a)), false);
    for (const wrap of [(x) => x, (x) => `${x} (Claude Code)`, (x) => `codex-cli ${x}\n`, (x) => `v${x}`]) assert.equal(parseVersion(wrap(text(a))), text(a));
    assert.equal(parseVersion(`${text(a)}-alpha.2 x`), `${text(a)}-alpha.2`);
  }));

test('命令行会另作解释的路径不跑：任何一个这样的字符都认得出，平常的路径都放行', () =>
  forAll(300, (r) => {
    const plain = `C:\\Program Files (x86)\\${r.pick(['npm', "O'Neil", '工具', 'a.b-c_d'])}\\codex.cmd`;
    assert.equal(safeForCmd(plain), true);
    const at = r.int(0, plain.length);
    assert.equal(safeForCmd(plain.slice(0, at) + r.pick([...'&|<>^%!"']) + plain.slice(at)), false);
  }));

test('窗口标题都经得起 cmd：停着的那句写在括号里，多一个括号整条命令就断了', () => {
  for (const s of Object.values(STRINGS)) {
    for (const k of Object.keys(s).filter((x) => /_title/.test(x) && !/^today_/.test(x))) assert.ok(safeForCmd(s[k]), s[k]);
    assert.ok(safeForCmd(s.install_stopped) && !/[()]/.test(s.install_stopped), s.install_stopped);
  }
});

test('补 PATH：注册表里新加的目录补到后面，原来有的一个不动、不重复；%变量% 先展开', () =>
  forAll(300, (r) => {
    const env = { USERPROFILE: 'C:\\Users\\u' };
    const all = ['C:\\Windows', 'D:\\a b', '%USERPROFILE%\\.kimi-code\\bin', '%userprofile%\\x', 'C:\\Program Files\\nodejs\\'];
    const real = (d) => d.replace(/%userprofile%/i, env.USERPROFILE);
    const key = (d) => real(d).replace(/\\$/, '').toLowerCase();
    const now = r.some(all, 0.5).map(real);
    const [sys, user] = [r.some(all, 0.5), r.some(all, 0.5)];
    const reg = (root, list, type) => `\r\n${root}\r\n    Path    ${type}    ${list.join(';')}\r\n\r\n`;
    const got = mergePath(now.join(';'), reg('HKEY_LOCAL_MACHINE\\SYSTEM', sys, 'REG_EXPAND_SZ') + reg('HKEY_CURRENT_USER\\Environment', user, r.pick(['REG_SZ', 'REG_EXPAND_SZ'])), env).split(';').filter(Boolean);
    assert.deepEqual(got.slice(0, now.length), now);
    assert.deepEqual(new Set(got.map(key)), new Set([...now, ...sys, ...user].map(key)));
    assert.equal(new Set(got.map(key)).size, got.length);
    assert.equal(mergePath(got.join(';'), '', env), got.join(';'), '读不到注册表就还是原来的');
  }));

// ---------- 一家几样东西合成一行 ----------

// reg query 卸载项的输出，结构照本机：Grok Bot 没写装的位置，只有图标路径。
const REG = [
  'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\8db316bb',
  '    DisplayName    REG_SZ    Grok Bot 1.11.0',
  '    DisplayIcon    REG_SZ    D:\\soft\\Grok Bot\\Grok Bot.exe,0',
  '    DisplayVersion    REG_SZ    1.11.0',
  '',
  'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\x',
  '    UninstallString    REG_SZ    nothing',
].join('\r\n');
const GROK_BOT = 'D:\\soft\\Grok Bot\\Grok Bot.exe';

test('桌面 App 按已安装记录找：先装的位置再图标所在的目录，%变量% 先展开；图标指着卸载程序的不能当程序开', () => {
  const [part] = provider('grok').parts;
  const apps = parseUninstall(REG);
  assert.deepEqual(apps.map((a) => [a.name, a.version]), [['Grok Bot 1.11.0', '1.11.0']]);
  const find = (list, ...files) => findApp(part, list, (f) => files.includes(f), { LOCALAPPDATA: 'L:' })?.file;
  assert.equal(find(apps, GROK_BOT), GROK_BOT);
  assert.equal(find([{ name: 'Grok Bot 1.12', location: 'X:\\gone', icon: '"%LocalAppData%\\g\\u.exe",0' }], 'L:\\g\\Grok Bot.exe'), 'L:\\g\\Grok Bot.exe');
  assert.equal(find([{ name: 'Grok Bot 1.12', icon: 'D:\\g\\Uninstall Grok Bot.exe,0' }], 'D:\\g\\Uninstall Grok Bot.exe'), undefined);
  assert.equal(find([{ name: 'Not Grok Bot', location: 'D:\\g' }], 'D:\\g\\Grok Bot.exe'), undefined);
});

/** 一台假电脑：cmds 装了哪些命令，json / exist / dirs 有哪些文件，run 命令回什么。凭据文件只许看在不在，谁读内容就失败。 */
const machine = ({ cmds = [], json = {}, exist = [], dirs = {}, run = () => null, apps = [] } = {}) => ({
  env: { USERPROFILE: 'U:', APPDATA: path.join('U:', 'AppData') },
  apps,
  findCommand: (part) => (cmds.includes(part.command) ? `C:\\bin\\${part.command}.exe` : null),
  run: async (file, args) => run(path.win32.basename(file, '.exe'), args),
  exists: (f) => exist.includes(f),
  readJson: (f) => {
    assert.ok(!/auth\.json|oauth_creds|credentials/.test(f), `读了凭据文件的内容：${f}`);
    return json[f] ?? null;
  },
  readdir: (d) => dirs[d] ?? assert.fail(new Error('ENOENT')),
});
const BOT_STATUS = path.join('U:', 'AppData', 'Grok Bot', 'desktop-status.json');
const GROK_AUTH = path.join('U:', '.grok', 'auth.json');
const KIMI = path.join('U:', '.kimi-code', 'credentials');

test('一家几样东西合成一行：任何一样登着就算登着（写的是真登着的那样）；说不清的不说没登录；凭据文件只看在不在', async () => {
  const [app, apps] = [[GROK_BOT], parseUninstall(REG)];
  const bot = (signedIn) => ({ [BOT_STATUS]: { signedIn } });
  const notIn = () => ({ code: 1, stdout: 'Not logged in' });
  const rows = [
    ['grok', { cmds: ['grok'], apps, exist: [...app, GROK_AUTH], json: bot(false) }, 'in', 'grok'],
    ['grok', { cmds: ['grok'], apps, exist: app, json: bot(true) }, 'in', 'Grok Bot'],
    ['grok', { cmds: ['grok'], apps, exist: app, json: bot(false) }, 'out', 'Grok Bot'],
    ['grok', { cmds: ['grok'] }, 'out', 'grok'],
    ['grok', { apps, exist: app }, 'installed', 'Grok Bot'],
    ['grok', { apps }, 'missing'],
    ['qoder', { cmds: ['qoder'] }, 'installed', 'qoder'],
    ['kimi', { cmds: ['kimi'], dirs: { [KIMI]: ['a.json'] } }, 'in', 'Kimi Code'],
    ['kimi', { cmds: ['kimi'], dirs: { [KIMI]: ['a.txt'] } }, 'out', 'Kimi Code'],
    ['kimi', { cmds: ['kimi'] }, 'out', 'Kimi Code'],
    ['qwen', { cmds: ['qwen'] }, 'installed', 'Qwen Code'],
    ['codex', { cmds: ['codex'] }, 'error', 'Codex'],
    ['codex', { cmds: ['codex'], run: notIn }, 'out', 'Codex'],
    ['codex', { cmds: ['codex'], run: () => ({ code: 1, stderr: 'permission denied' }) }, 'error', 'Codex'],
    ['minimax', {}, 'missing'],
  ];
  for (const [vendor, has, state, label] of rows) {
    const got = await checkProvider(provider(vendor), machine(has));
    assert.deepEqual([got.state, got.part?.part.label], [state, label], `${vendor} ${JSON.stringify(has)}`);
  }
  const moved = machine({ cmds: ['kimi'], dirs: { [path.join('K:', 'home', 'credentials')]: ['a.json'] } });
  moved.env.KIMI_CODE_HOME = path.join('K:', 'home');
  assert.equal((await checkProvider(provider('kimi'), moved)).state, 'in');
});

test('版本号和更新：npm 装的读它的 package.json、不跑它；没实测过查版本参数的不跑（会被当成一句话发给模型）', async () => {
  const env = { APPDATA: path.join('U:', 'AppData') };
  const npm = path.join(env.APPDATA, 'npm');
  const runs = [];
  const io = { env, readJson: (f) => (f.startsWith(path.join(npm, 'node_modules')) ? { version: '0.175.0' } : null), run: async (file, args) => (runs.push(args), { code: 0, stdout: '1.5.29\n' }) };
  const f = (vendor, where) => ({ part: cliOf(vendor), where });
  const version = (...a) => partVersion(f(...a), io);
  assert.equal(await version('codex', path.join(npm, 'codex.cmd')), '0.175.0');
  assert.deepEqual(runs, []);
  assert.equal(await version('gemini', 'agy.exe'), '1.5.29');
  assert.equal(await version('grok', 'grok.exe'), null);
  assert.deepEqual(runs, [['--version']]);
  assert.equal(await partVersion({ part: provider('grok').parts[0], version: '1.11.0' }, io), '1.11.0');
  const cmd = (...a) => updateCommand(f(...a), env)?.text;
  assert.deepEqual([cmd('codex', 'x.exe'), cmd('qwen', path.join(npm, 'qwen.cmd')), cmd('qwen', 'x.exe'), updateCommand({ part: provider('grok').parts[0] }, env)], ['codex update', 'npm i -g @qwen-code/qwen-code', undefined, null]);
});

// ---------- 登录、退出、更新 ----------

/** 开着的命令行窗口：win.emit('exit') 就是用户关了它。 */
function start(world = {}) {
  const w = { in: true, email: 'a@b.com', where: 'C:\\bin\\claude.exe', windows: [], runs: [], opened: [], npm: 'C:\\npm.cmd', codexPlan: 'plus', ...world };
  const io = {
    env: { USERPROFILE: 'U:', APPDATA: 'U:' },
    exists: (f) => Boolean(w.files?.includes(f)),
    readJson: () => ({ signedIn: w.in }),
    lang: () => w.lang ?? 'zh',
    findCommand: (part) => (part.command === 'npm' ? w.npm : [w.where].find((x) => path.win32.basename(x, '.exe') === part.command) ?? null),
    run: async (_file, args) => {
      w.runs.push(args.join(' '));
      if (args.includes('logout')) return (w.in = w.stuck ?? false), { code: 0, stdout: '' };
      if (args.includes('--version')) return { code: 0, stdout: w.version ?? '1.0.0' };
      if (w.broken) return null;
      return args[0] === 'login' ? { code: w.in ? 0 : 1, stdout: w.in ? 'Logged in using ChatGPT' : 'Not logged in' } : { code: 0, stdout: JSON.stringify({ loggedIn: w.in, email: w.email }) };
    },
    apps: async () => w.apps ?? [],
    openPath: async (f) => (w.opened.push(f), ''),
    openWindow: (file, title, args, more) => (w.windows.push(Object.assign(new EventEmitter(), { file, title, args, ...more })), w.windows.at(-1)),
    latest: async () => w.latest ?? null,
    listed: () => PROVIDERS.map((p) => p.vendor),
    codexPlan: () => w.codexPlan,
    t: makeT('zh'),
    log() {},
    onChange() {},
    onStatus() {},
    onSignedAgain: (v) => (w.again = v),
  };
  const agents = createAgents(io);
  return Object.assign(w, { io, agents, row: (v = 'claude') => agents.view().providers.find((p) => p.vendor === v) });
}

test('退出登录：跑之前再查一次登着谁，和确认时看到的对不上（换了号、已经退了、换了命令）就不退，把新的显示出来', async () => {
  const ok = start();
  await ok.agents.refresh('claude');
  await ok.agents.logout('claude', 'a@b.com');
  assert.ok(ok.runs.includes('auth logout'));
  assert.deepEqual([ok.row().state, ok.row().busy, ok.row().failed], ['out', null, undefined]);
  for (const act of ['logout', 'relogin']) for (const change of [{ email: 'other@b.com' }, { in: false }, { broken: true }, { where: 'D:\\new\\claude.exe' }]) {
    const w = start();
    await w.agents.refresh('claude');
    Object.assign(w, change);
    await w.agents[act]('claude', 'a@b.com');
    assert.deepEqual([w.runs.includes('auth logout'), w.windows.length, w.row().busy], [false, 0, null], `${act} ${JSON.stringify(change)}`);
    if (change.email) assert.equal(w.row().email, 'other@b.com');
  }
  const stuck = start({ stuck: true });
  await stuck.agents.refresh('claude');
  await stuck.agents.logout('claude', 'a@b.com');
  assert.deepEqual([stuck.row().state, stuck.row().failed], ['in', 'logout_failed'], '没退成要写出来，不然看着像没点上');
});

test('查的时候出了意外（读已安装的软件、跑命令、问版本出错）：显示检查出错、能再查，不会一直转圈；没查清楚的不退出登录', async () => {
  for (const broken of ['apps', 'run', 'latest']) {
    const w = start();
    await w.agents.checkAll();
    const was = w.io[broken];
    w.io[broken] = async () => {
      throw new Error('意外');
    };
    await w.agents.checkAll();
    await w.agents.refresh('claude');
    await w.agents.logout('claude', 'a@b.com');
    assert.deepEqual([w.agents.view().providersChecking, w.row().checking, w.row().busy], [false, false, null], broken);
    if (broken !== 'latest') assert.deepEqual([w.row().state, w.runs.includes('auth logout')], ['error', false], broken);
    w.io[broken] = was;
    w.in = true;
    await w.agents.checkAll();
    assert.equal(w.row().state, 'in', `${broken} 好了再查就对了`);
  }
});

test('登录：只有当场查到确定没登录才跑登录命令；窗口关了或登好了才算完；中间点第二下没用', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const settle = () => new Promise(setImmediate);
  const w = start({ in: true, where: 'C:\\bin\\codex.exe' });
  await w.agents.refresh('codex');
  await w.agents.login('codex');
  assert.equal(w.windows.length, 0, '已经登着：不跑（Codex 的登录命令一上来就清掉旧凭据）');
  w.broken = true;
  await w.agents.login('codex');
  assert.deepEqual([w.windows.length, w.row('codex').state], [0, 'error'], '说不清的也不跑');
  Object.assign(w, { broken: false, in: false });
  await Promise.all([w.agents.login('codex'), w.agents.login('codex'), w.agents.logout('codex', 'chatgpt')]);
  assert.deepEqual([w.windows.length, w.windows[0].args, w.row('codex').state], [1, ['login'], 'login']);
  for (let i = 0; i < 5; i++) {
    ctx.mock.timers.tick(3000);
    await settle();
  }
  assert.equal(w.row('codex').busy, 'login', '窗口开着、还没登好');
  w.in = true;
  ctx.mock.timers.tick(3000);
  await settle();
  await settle();
  assert.deepEqual([w.row('codex').state, w.row('codex').busy, w.again], ['in', null, 'codex']);
  const runs = w.runs.length;
  ctx.mock.timers.tick(60_000);
  await settle();
  assert.equal(w.runs.length, runs, '登好以后不再接着看');

  // 重新登录：旧登录还在，查了一直是"登录了"，只跟着窗口；会先清掉旧登录的，标题不说"关掉就是取消"。
  await w.agents.relogin('codex', 'chatgpt');
  ctx.mock.timers.tick(60_000);
  await settle();
  assert.equal(w.row('codex').busy, 'login');
  assert.equal(w.windows[1].title, STRINGS.zh.relogin_title_clears.replace('{name}', 'Codex'));
  for (const lang of ['zh', 'en']) assert.doesNotMatch(STRINGS[lang].relogin_title_clears, /取消|cancel/i);
  w.windows[1].emit('exit');
  await settle();
  assert.equal(w.row('codex').busy, null);

  // 开 App 登录的没有窗口可跟：最多等 3 分钟。
  const app = start({ in: false, where: 'x', apps: parseUninstall(REG), files: [GROK_BOT] });
  await app.agents.login('grok');
  assert.deepEqual([app.opened, app.row('grok').busy], [[GROK_BOT], 'login']);
  for (let i = 0; i < 63; i++) {
    ctx.mock.timers.tick(3000);
    await settle();
  }
  assert.equal(app.row('grok').busy, null);
});

test('只能进它自己界面登录的：开窗口跑它本身，标题写着要输什么；路径带特殊字符的不开', async () => {
  const w = start({ where: 'C:\\bin\\qodercn.exe' });
  await w.agents.login('qoder');
  assert.deepEqual([w.windows[0].args, w.row('qoder').busy, w.row('qoder').hint], [[], null, '/login']);
  assert.match(w.windows[0].title, /\/login/);
  const odd = start({ in: false, where: 'C:\\R&D\\codex.exe' });
  await odd.agents.login('codex');
  assert.deepEqual([odd.windows.length, odd.row('codex').state], [0, 'error'], '不能点了没反应');
});

test('安装：开窗口跑官方命令，窗口关了当场再查，装上了直接接着登录；没装上写出来、能再点；没有 npm 的装不了', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  };
  const w = start({ in: false, where: 'none' });
  await w.agents.refresh('codex');
  assert.deepEqual([w.row('codex').state, w.row('codex').canInstall], ['missing', true]);
  await Promise.all([w.agents.install('codex'), w.agents.install('codex'), w.agents.login('codex')]);
  assert.deepEqual([w.windows.length, w.windows[0].stay, w.windows[0].title, w.row('codex').state], [1, STRINGS.zh.install_stopped, '正在安装 Codex，装完接着登录', 'installing']);
  // 没装上（或者用户关了窗口）：不闪一下"正在打开"
  const shown = [];
  w.io.onChange = () => shown.push(w.row('codex').state);
  w.windows[0].emit('exit', 1);
  await settle();
  assert.deepEqual([w.row('codex').state, w.row('codex').failed, w.row('codex').busy, w.windows.length], ['missing', 'install_failed', null, 1]);
  assert.ok(!shown.includes('opening'), `${shown}`);
  // 再点一次，装上了：登录窗口自己接着开，登好了变绿
  await w.agents.install('codex');
  assert.equal(w.row('codex').failed, undefined);
  w.where = 'C:\\bin\\codex.exe';
  w.windows[1].emit('exit', 0);
  await settle();
  assert.deepEqual([w.windows.length, w.windows[2].args, w.row('codex').state], [3, ['login'], 'login']);
  w.in = true;
  ctx.mock.timers.tick(3000);
  await settle();
  assert.deepEqual([w.row('codex').state, w.row('codex').busy, w.row('codex').version], ['in', null, '1.0.0']);
  // 别处刚装好、还登着（凭据留着）：不再装一遍，也不再登
  const there = start({ where: 'none' });
  await there.agents.refresh('codex');
  there.where = 'C:\\bin\\codex.exe';
  await there.agents.install('codex');
  await settle();
  assert.deepEqual([there.windows.length, there.row('codex').state, there.row('codex').busy, there.row('codex').version], [0, 'in', null, '1.0.0']);
  // 只能进它自己界面登录的：装完打开它，标题写着要输什么
  const q = start({ where: 'none' });
  await q.agents.refresh('codebuddy');
  await q.agents.install('codebuddy');
  assert.deepEqual([q.windows[0].file, q.windows[0].args], [q.npm, ['install', '-g', '@tencent-ai/codebuddy-code']]);
  q.where = 'C:\\bin\\codebuddy.exe';
  q.windows[0].emit('exit', 0);
  await settle();
  assert.deepEqual([q.windows[1].args, q.row('codebuddy').state, q.row('codebuddy').busy], [[], 'installed', null]);
  assert.match(q.windows[1].title, /\/login/);
  // 查不了登录、但有登录命令的：刚装好就跑登录命令，跟着那个窗口
  const mm = start({ where: 'none' });
  await mm.agents.refresh('minimax');
  await mm.agents.install('minimax');
  mm.where = 'C:\\bin\\mcode.exe';
  mm.windows[0].emit('exit', 0);
  await settle();
  assert.deepEqual([mm.windows[1].args, mm.row('minimax').state], [['login'], 'login']);
  mm.windows[1].emit('exit', 0);
  await settle();
  assert.deepEqual([mm.row('minimax').state, mm.row('minimax').busy], ['installed', null]);
  // 窗口没开起来
  const no = start({ where: 'none' });
  await no.agents.refresh('claude');
  await no.agents.install('claude');
  no.windows[0].emit('error', new Error('x'));
  assert.deepEqual([no.row().state, no.row().failed], ['missing', 'install_failed']);
  // 没有 npm：界面上给"官网教程"，不给"安装"
  const bare = start({ where: 'none', npm: null });
  await bare.agents.refresh('qoder');
  assert.equal(bare.row('qoder').canInstall, false);
  await bare.agents.install('qoder');
  assert.deepEqual([bare.windows.length, bare.row('qoder').state, bare.row('qoder').busy], [0, 'missing', null]);
});

test('更新：开窗口跑官方命令，窗口关了再查版本；找不到 npm、窗口没开起来都写出来', async () => {
  const w = start({ version: '1.0.0', latest: '2.0.0' });
  await w.agents.refresh('claude');
  assert.deepEqual([w.row().version, w.row().latest, w.row().newer, w.row().update], ['1.0.0', '2.0.0', true, 'claude update']);
  w.agents.update('claude');
  w.agents.update('claude');
  assert.deepEqual([w.windows.length, w.windows[0].args, w.row().busy], [1, ['update'], 'updating']);
  w.version = '2.0.0';
  w.windows[0].emit('exit');
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.deepEqual([w.row().version, w.row().newer, w.row().busy], ['2.0.0', false, null]);
  w.agents.update('claude');
  w.windows[1].emit('error', new Error('x'));
  assert.equal(w.row().failed, 'update_failed');
  await w.agents.refresh('claude');
  assert.equal(w.row().failed, undefined);
  const gone = start({ where: path.join('U:', 'npm', 'qwen.exe'), npm: null });
  await gone.agents.refresh('qwen');
  gone.agents.update('qwen');
  assert.deepEqual([gone.windows.length, gone.row('qwen').failed], [0, 'npm_missing']);
});

test('Codex 的套餐是 ChatGPT 账号的：用密钥登的不写；没登录的行上没有账号', async () => {
  const w = start({ where: 'C:\\bin\\codex.exe' });
  await w.agents.refresh('codex');
  assert.deepEqual([w.row('codex').plan, w.row('codex').method, w.row('codex').loginClears], ['Plus', 'chatgpt', true]);
  w.in = false;
  await w.agents.refresh('codex');
  assert.deepEqual([w.row('codex').plan, w.row('codex').method, w.row('codex').logout, w.row('codex').relogin], [undefined, undefined, false, false]);
});

// ---------- 真的跑命令 ----------

test('跑命令：要退出码和输出；开不了、超时是没跑成；会话自己的环境变量不漏出去', async () => {
  const node = (code, more) => runCli(process.execPath, ['-e', code], more);
  if (process.platform === 'win32') {
    assert.deepEqual(await node("console.log('好');console.error('坏');process.exit(3)"), { code: 3, stdout: '好\n', stderr: '坏\n' });
    const logs = [];
    assert.equal(await node('setTimeout(() => {}, 9000)', { timeout: 300, log: (m) => logs.push(m) }), null);
    assert.equal(await runCli('C:\\none\\x.exe', [], { log: (m) => logs.push(m) }), null);
    assert.equal(logs.length, 2);
    await inTemp(async (dir) => {
      const cmd = path.join(dir, 'a (b) c.cmd');
      fs.writeFileSync(cmd, '@echo %1 %CLAUDECODE%.\r\n@exit /b 5\r\n');
      process.env.CLAUDECODE = 'leak';
      try {
        assert.deepEqual(await runCli(cmd, ['status']), { code: 5, stdout: 'status .\r\n', stderr: '' }, 'npm 装的 .cmd 也跑得起来');
      } finally {
        delete process.env.CLAUDECODE;
      }
    });
  }
  assert.equal(await runCli('C:\\R&D\\x.cmd', []), null, '路径会被 cmd 误解的不跑');
  assert.deepEqual(cleanEnv({ CLAUDECODE: '1', CLAUDE_PID: '1', CLAUDE_CODE_X: '1', CLAUDE_AGENT_SDK_V: '1', CLAUDE_CONFIG_DIR: 'k', PATH: 'p' }), { CLAUDE_CONFIG_DIR: 'k', PATH: 'p' });
});
