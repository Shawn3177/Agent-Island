// 往 Claude Code、Codex 的配置里装卸钩子（core/hooks.mjs、core/codexHooks.mjs）、灵动岛自己的设置（core/settings.mjs）。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mock, test } from 'node:test';
import { codexHook, codexHookAt, codexHookDisabled, codexHookHash, codexHookKey, codexHookTrusted, CODEX_HOOK_MARK, CODEX_HOOK_URL, withCodexHook, withCodexTrust, withoutCodexHook } from '../core/codexHooks.mjs';
import { hasIslandHooks, HOOK_URL, islandHooksCurrent, updateSettingsFile, updateTextFile, withIslandHooks, withoutIslandHooks } from '../core/hooks.mjs';
import { VENDORS } from '../core/model.mjs';
import { PROVIDERS } from '../core/providers.mjs';
import { codexOn, hiddenVendors, LANG_CHOICES, loadSettings, setListed, SHOW_SWITCH, THEME_CHOICES } from '../core/settings.mjs';
import { forAll, inTemp } from './helpers.mjs';

// ---------- Claude Code ----------

/** 别人的配置：各种事件、各种组，有的空着，有的也往本机发（不是我们的地址）。 */
const othersHook = (r) => r.pick([{ type: 'command', command: r.text(0, 10) }, { type: 'http', url: 'http://127.0.0.1:9999/hook' }, { type: 'command', command: `curl ${HOOK_URL}` }]);
const othersHooks = (r) => Object.fromEntries(r.some(['PreToolUse', 'Stop', 'PermissionRequest', 'Notification'], 0.6).map((e) => [e, r.list(1, 3, () => ({ ...(r.bool() && { matcher: r.text(0, 5) }), hooks: r.list(0, 2, () => othersHook(r)) }))]));

test('Claude 的钩子：装上不动别人的、再装不重复、卸了和原来一样；半途坏掉的、旧版的都认得出', () =>
  forAll(300, (r) => {
    const cfg = { theme: r.text(0, 5), ...(r.bool(0.8) && { hooks: othersHooks(r) }) };
    const before = structuredClone(cfg);
    const on = withIslandHooks(cfg);
    assert.deepEqual(cfg, before, '不改传进来的');
    assert.ok(hasIslandHooks(on) && islandHooksCurrent(on));
    assert.deepEqual(withIslandHooks(on), on);
    assert.deepEqual(withoutIslandHooks(on), { ...cfg, hooks: cfg.hooks ?? {} });
    for (const [event, groups] of Object.entries(cfg.hooks ?? {})) assert.deepEqual(on.hooks[event].slice(0, groups.length), groups, '别人的组还在原来的位置');
    for (const [event, groups] of Object.entries(on.hooks)) for (const h of groups.at(-1).hooks) if (h.url === HOOK_URL) assert.equal(h.timeout, event === 'PermissionRequest' ? 3600 : 1, '批准请求等得够久才能在岛上答，别的灵动岛马上回');
    // 少一个事件就不算接上；旧版装的（批准请求只等 1 秒）算接上了，但要重装；用户自己改过 matcher 的不重装。
    const cut = structuredClone(on);
    delete cut.hooks[r.pick(Object.keys(withIslandHooks({}).hooks))];
    assert.equal(hasIslandHooks(cut), false);
    const ours = (s) => s.hooks.PermissionRequest.at(-1);
    const old = structuredClone(on);
    ours(old).hooks[0].timeout = 1;
    assert.deepEqual([hasIslandHooks(old), islandHooksCurrent(old)], [true, false]);
    assert.deepEqual(withIslandHooks(old), on);
    const narrowed = structuredClone(on);
    ours(narrowed).matcher = 'Bash';
    assert.ok(islandHooksCurrent(narrowed));
  }));

test('改设置文件：先写旁边再整体换、留一份备份；没变化不动文件；不留临时文件；链接改它指着的那份', () =>
  inTemp((dir) => {
    const file = path.join(dir, 'settings.json');
    assert.deepEqual(updateSettingsFile(file, () => ({ a: 1 })), { changed: true, backup: undefined }, '没有这个文件：新建，没什么可备份的');
    assert.deepEqual(updateSettingsFile(file, (s) => ({ ...s })), { changed: false });
    const { backup } = updateSettingsFile(file, (s) => ({ ...s, b: 2 }));
    assert.deepEqual([JSON.parse(fs.readFileSync(backup)), JSON.parse(fs.readFileSync(file))], [{ a: 1 }, { a: 1, b: 2 }]);
    const real = path.join(dir, 'real');
    fs.mkdirSync(real);
    fs.renameSync(file, path.join(real, 'settings.json'));
    fs.symlinkSync(real, path.join(dir, 'link'), 'junction');
    updateSettingsFile(path.join(dir, 'link', 'settings.json'), (s) => ({ ...s, c: 3 }));
    assert.ok(fs.lstatSync(path.join(dir, 'link')).isSymbolicLink());
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(real, 'settings.json'))), { a: 1, b: 2, c: 3 });
    // 文件本身是链接的（Windows 上建这种链接要开发者模式，建不了就只验目录的）。
    try {
      fs.symlinkSync(path.join(real, 'settings.json'), path.join(dir, 'file-link'), 'file');
    } catch (e) {
      assert.equal(e.code, 'EPERM');
    }
    if (fs.existsSync(path.join(dir, 'file-link'))) {
      updateSettingsFile(path.join(dir, 'file-link'), (s) => ({ ...s, d: 4 }));
      assert.ok(fs.lstatSync(path.join(dir, 'file-link')).isSymbolicLink());
      assert.equal(JSON.parse(fs.readFileSync(path.join(real, 'settings.json'))).d, 4);
    }
    assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.tmp')), []);
  }));

test('连着改：每次都留得下改之前那一份，同一秒里的、别的进程同时留的都不会互相盖掉', () =>
  inTemp((dir) => {
    const file = path.join(dir, 'settings.json');
    mock.timers.enable({ apis: ['Date'], now: 1000 });
    try {
      fs.writeFileSync(file, '{"n":0}');
      const backups = [1, 2, 3, 4].map((n) => (mock.timers.tick(1), updateSettingsFile(file, () => ({ n })).backup));
      assert.deepEqual(backups.map((b) => JSON.parse(fs.readFileSync(b)).n), [0, 1, 2, 3]);
      for (const b of backups) assert.ok(b.includes(String(process.pid)));
    } finally {
      mock.timers.reset();
    }
  }));

test('改设置文件的时候别人也在存：按新内容重算，谁的都不丢；一直在变就放弃，原样不动、不留备份', () =>
  inTemp((dir) => {
    const file = path.join(dir, 'settings.json');
    for (const others of [0, 1, 5, 6]) {
      fs.writeFileSync(file, '{"n":0}');
      let calls = 0;
      const run = () =>
        updateSettingsFile(file, (s) => {
          // 我们算的时候，别人又存了一次（共 others 次）。第一次还存成了半截。
          if (calls++ < others) fs.writeFileSync(file, `{"n":${calls}}`);
          return { ...s, island: true };
        });
      if (others < 6) {
        assert.equal(run().changed, true);
        assert.deepEqual(JSON.parse(fs.readFileSync(file)), { n: others, island: true });
      } else {
        assert.throws(run, { code: 'CHANGED' });
        assert.deepEqual(JSON.parse(fs.readFileSync(file)), { n: 6 });
      }
      const left = fs.readdirSync(dir).filter((f) => f !== 'settings.json');
      assert.equal(left.length, others < 6 ? 1 : 0, `只留成功那次的备份：${left}`);
      left.forEach((f) => fs.rmSync(path.join(dir, f)));
    }
    fs.writeFileSync(file, '{"half":');
    assert.throws(() => updateSettingsFile(file, () => ({})), SyntaxError);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"half":', '坏的 JSON 不动它');
  }));

// ---------- Codex ----------

const HOOK = codexHook({ exe: 'C:\\Island\\Agent Island.exe', client: 'C:\\Island\\core\\codexHookClient.mjs', replyDir: 'C:\\Users\\a\\island\\codex-replies', platform: 'win32', tmp: '' });
const FILE = 'C:\\Users\\a\\.codex\\hooks.json';
const HASH = codexHookHash(HOOK);
const orca = { hooks: [{ type: 'command', command: 'orca-hook.cmd', timeout: 10 }] };

test('Codex 的钩子：装了、升级、卸了，别人的钩子的组号和序号都不变（变了就要重新信任）', () =>
  forAll(400, (r) => {
    // 别的程序的钩子：发到别的端口的、也往我们的地址发但没有我们的标记的，都不算我们的。
    const theirs = () => r.pick([orca.hooks[0], { type: 'command', command: `curl ${CODEX_HOOK_URL}; curl http://x/y`, commandWindows: `curl ${CODEX_HOOK_URL} & curl http://x/y` }, { type: 'command', command: `echo ${CODEX_HOOK_MARK}`, commandWindows: 'x' }]);
    const groups = r.list(0, 4, () => ({ hooks: r.list(0, 2, theirs) }));
    const cfg = { hooks: { ...(groups.length && { PermissionRequest: groups }), Stop: [orca] } };
    const on = withCodexHook(cfg, HOOK);
    const at = codexHookAt(on);
    assert.equal(at, `${groups.length}:0`, '加在最后，别人的不挪');
    assert.deepEqual(on.hooks.PermissionRequest.slice(0, -1), groups);
    assert.deepEqual(withCodexHook(on, HOOK), on);
    assert.deepEqual(withoutCodexHook(on), cfg);
    assert.equal(codexHookAt(cfg), null);
    // 旧版装的命令、我们后面又有了别人的组：就地换成新的；卸掉时留一个空组占着位置。
    const stale = { ...HOOK, command: `curl -A ${CODEX_HOOK_MARK} ${CODEX_HOOK_URL}`, commandWindows: `curl.exe -A ${CODEX_HOOK_MARK} ${CODEX_HOOK_URL}`, timeout: 3 };
    const later = r.list(1, 2, () => ({ hooks: [theirs()] }));
    const crowded = { hooks: { PermissionRequest: [...groups, { hooks: [stale] }, ...later] } };
    const upgraded = withCodexHook(crowded, HOOK);
    assert.deepEqual(upgraded.hooks.PermissionRequest, [...groups, { hooks: [HOOK] }, ...later]);
    assert.deepEqual(withoutCodexHook(upgraded).hooks.PermissionRequest, [...groups, { hooks: [] }, ...later]);
    // 有人加进了我们这组、排在后面：不删，报错；排在前面的不碍事。
    const shared = structuredClone(on);
    shared.hooks.PermissionRequest.at(-1).hooks.push(theirs());
    assert.throws(() => withoutCodexHook(shared), /重新信任/);
    shared.hooks.PermissionRequest.at(-1).hooks.reverse();
    assert.equal(codexHookAt(shared), `${groups.length}:1`);
    assert.equal(withoutCodexHook(shared).hooks.PermissionRequest.at(-1).hooks.length, 1);
  }));

test('Codex 的钩子命令：用灵动岛自己的程序当 Node 跑、错误全吞、永远退出 0；路径会被命令行另作解释的、在临时目录里的不装', () => {
  assert.equal(HOOK.commandWindows, `set "ELECTRON_RUN_AS_NODE=1"&& "C:\\Island\\Agent Island.exe" "C:\\Island\\core\\codexHookClient.mjs" ${CODEX_HOOK_MARK} ${CODEX_HOOK_URL} "C:\\Users\\a\\island\\codex-replies" 2>NUL & exit /b 0`);
  assert.match(HOOK.command, /^ELECTRON_RUN_AS_NODE=1 ".+" 2>\/dev\/null; exit 0$/);
  assert.ok(HOOK.timeout > 125, 'Codex 等得比钩子脚本久（它最多等灵动岛 125 秒），不然岛上答了也送不回去');
  const root = path.parse(process.cwd()).root;
  const at = (...p) => path.join(root, ...p);
  const make = (more) => codexHook({ exe: at('I', 'e.exe'), client: at('I', 'c.mjs'), replyDir: at('U', 'r'), platform: 'win32', tmp: at('T'), ...more });
  assert.ok(make({}) && make({ replyDir: at('Tx', 'r') }), '只是名字开头一样的不算在临时目录里');
  for (const key of ['exe', 'client', 'replyDir']) for (const bad of [at('T', 'x'), at('T', 'a', 'b'), at('50%', 'x'), `${root}a"b`, `${root}a\nb`, '', null]) assert.equal(make({ [key]: bad }), null, `${key} = ${bad}`);
  for (const c of ['$', '`', '\\']) assert.equal(codexHook({ exe: `/i${c}x`, client: '/c', replyDir: '/r', platform: 'linux', tmp: '' }), null);
  assert.throws(() => withCodexHook({}, null), /没装/);
});

test('信任指纹照 Codex 的算法（本机 9 个事件的记录都是这么算出来的）', () => {
  const sha = (s) => `sha256:${crypto.createHash('sha256').update(s).digest('hex')}`;
  assert.equal(codexHookHash({ type: 'command', command: 'echo hi', timeout: 10 }, 'linux'), sha('{"event_name":"permission_request","hooks":[{"async":false,"command":"echo hi","timeout":10,"type":"command"}]}'));
  assert.equal(codexHookHash({ type: 'command', command: 'x' }, 'linux'), codexHookHash({ type: 'command', command: 'x', timeout: 600, async: false }, 'linux'), '没写的按 Codex 的默认算');
  assert.notEqual(codexHookHash(HOOK, 'win32'), codexHookHash(HOOK, 'linux'), 'Windows 上算的是 commandWindows');
  assert.equal(codexHookHash(null), '');
  assert.equal(codexHookKey('1:0', FILE), `${FILE}:permission_request:1:0`);
});

const table = (body, { at = '1:0', file = FILE, quote = "'" } = {}) => `[hooks.state.${quote}${quote === '"' ? codexHookKey(at, file).replace(/\\/g, '\\\\') : codexHookKey(at, file)}${quote}]\n${body}`;
const trust = (toml, at = '1:0', file = FILE) => withCodexTrust(toml, at, file, HASH);

test('替用户信任：只动自己那一个键，配置里别的一个字不变；已经信任的不再写；用户关掉的不替他打开', () =>
  forAll(400, (r) => {
    const nl = r.pick(['\n', '\r\n']);
    // 别的内容：别的表、别的位置和别的项目的信任记录、叫 hooks 或 state 但不相干的键、注释。
    const chunks = r.shuffle(['model = "gpt-6"', '# 说明 [hooks]', ...r.some(["[projects.'D:\\work']\ntrust_level = \"trusted\"", '[features]\nhooks = true', '[projects.x]\nstate = 1', table('trusted_hash = "sha256:orca"\n', { at: '0:0' }), table(`trusted_hash = "${HASH}"\n`, { file: 'D:\\p\\.codex\\hooks.json' }), table(`trusted_hash = "${HASH}"\n`, { file: 'C:/Users/a/.codex/hooks.json' })])]).sort((a, b) => a.includes('[') - b.includes('['));
    const rest = r.bool(0.1) ? '' : chunks.join('\n\n') + r.pick(['', '\n', '\n\n']);
    const quote = r.pick(["'", '"']);
    const mine = r.pick([null, 'old', 'ours', 'off', 'none']);
    const body = { old: 'note = 1\ntrusted_hash = "sha256:old" # 旧\n', ours: `trusted_hash = "${HASH}"\n`, off: `enabled = false\ntrusted_hash = "${HASH}"\n`, none: 'note = 1\n' }[mine];
    const toml = (mine ? `${rest.trimEnd()}\n\n${table(body, { quote })}\n[tui]\nx = 1\n` : rest).replaceAll('\n', nl);
    assert.equal(codexHookTrusted(toml, '1:0', FILE, HASH), mine === 'ours');
    assert.equal(codexHookDisabled(toml, '1:0', FILE), mine === 'off');
    const next = trust(toml);
    if (mine && mine !== 'old') return assert.equal(next, null, mine);
    assert.ok(codexHookTrusted(next, '1:0', FILE, HASH) && trust(next) === null);
    if (mine) assert.equal(next, toml.replace('trusted_hash = "sha256:old" # 旧', `trusted_hash = "${HASH}"`), '只换那一行');
    else assert.ok(next.startsWith(toml) && next.slice(toml.length).trim() === table(`trusted_hash = "${HASH}"`).replaceAll('\n', toml.includes('\r\n') ? '\r\n' : '\n'), '只在末尾加一张表');
  }));

test('替用户信任：会把配置写坏的情况一律不动', () => {
  const inline = `'${codexHookKey('1:0', FILE)}' = { trusted_hash = "sha256:old" }`;
  for (const toml of [
    `[hooks.state]\n${inline}\n`,
    '[hooks]\nstate = {}\n',
    '[hooks]\nstate.x.enabled = true\n',
    'hooks = { state = {} }\n',
    "hooks.state.'x'.enabled = true\n\n[tui]\n",
    '[hooks.state."C:\\u005CUsers\\u005Ca:permission_request:1:0"]\n',
    table('"trusted_hash" = "sha256:old"\n'),
    table('trusted_hash = "sha256:old"\n') + table('trusted_hash = "sha256:old"\n', { quote: '"' }),
  ]) assert.equal(trust(toml), null, toml);
  assert.equal(trust('', '1:0', "C:\\Users\\O'Neil\\hooks.json"), null);
  assert.equal(trust('', null), null);
  assert.ok(codexHookTrusted(trust(null), '1:0', FILE, HASH), '没有 config.toml 也行');
});

test('两份配置连着改：装上就信任，再开关几次还是那一个键', () =>
  inTemp((dir) => {
    const [hooks, toml] = [path.join(dir, 'hooks.json'), path.join(dir, 'config.toml')];
    fs.writeFileSync(hooks, JSON.stringify({ hooks: { PermissionRequest: [orca] } }));
    const [first, config] = [fs.readFileSync(hooks, 'utf8'), () => fs.readFileSync(toml, 'utf8')];
    for (let i = 0; i < 3; i++) {
      updateSettingsFile(hooks, (c) => withCodexHook(c, HOOK));
      updateTextFile(toml, (t) => withCodexTrust(t, '1:0', hooks, HASH));
      assert.ok(codexHookTrusted(config(), codexHookAt(JSON.parse(fs.readFileSync(hooks))), hooks, HASH));
      assert.equal(config().split('trusted_hash').length, 2);
      updateSettingsFile(hooks, withoutCodexHook);
      assert.deepEqual(JSON.parse(fs.readFileSync(hooks)), JSON.parse(first));
    }
  }));

// ---------- 灵动岛自己的设置 ----------

const junk = (r) => r.pick([undefined, null, 0, 7, '', 'x', 'en', 'dark', true, false, [], ['codex', 'nope', 'codex', 7], {}, { edge: 'left' }, { edge: null, along: 0.2, x: 'y', y: 0 }, { display: 3, edge: 'top', along: 0.2, x: 0.5, y: 0 }]);

test('设置文件写坏成什么样都打得开：每一项都是认得的值，好的那几项照用', () =>
  forAll(500, (r) => {
    const keys = ['muted', 'dock', 'codexSessions', 'lang', 'theme', 'position', 'agents', 'hidden'];
    const raw = r.bool(0.1) ? junk(r) : Object.fromEntries(r.some(keys, 0.8).map((k) => [k, junk(r)]));
    const s = loadSettings(raw);
    for (const k of ['muted', 'dock', 'codexSessions']) assert.equal(s[k], typeof raw?.[k] === 'boolean' ? raw[k] : k !== 'muted');
    assert.ok(LANG_CHOICES.includes(s.lang) && THEME_CHOICES.includes(s.theme));
    const p = s.position;
    assert.ok(['top', 'left', 'right', null].includes(p.edge) && [p.along, p.x, p.y].every(Number.isFinite));
    for (const list of [s.hidden, s.agents ?? []]) assert.ok(new Set(list).size === list.length && list.every((v) => PROVIDERS.some((x) => x.vendor === v)));
    assert.equal(s.agents != null, Array.isArray(raw?.agents));
    assert.deepEqual(loadSettings(JSON.parse(JSON.stringify(s))), s, '存下来再读还是它');
  }));

test('加进来、移出去：名单、显示开关、Codex 接入始终对得上', () =>
  forAll(300, (r) => {
    let s = loadSettings({});
    assert.deepEqual([hiddenVendors(s), codexOn(s)], [[], true], '没定过名单时都显示');
    for (let i = 0; i < 12; i++) {
      const { vendor } = r.pick(PROVIDERS);
      const on = r.bool();
      const list = s.agents ?? ['claude', 'codex'];
      s = setListed(s, list, vendor, on);
      assert.equal(s.agents.includes(vendor), on);
      assert.deepEqual(s.agents.filter((v) => v !== vendor), list.filter((v) => v !== vendor), '别人的先后不变');
      if (on && !list.includes(vendor)) assert.equal(s.agents.at(-1), vendor, '新加的排最后');
      assert.equal(codexOn(s), s.agents.includes('codex'));
      if (r.bool(0.3)) s = { ...s, hidden: [r.pick(SHOW_SWITCH)] };
      for (const v of Object.keys(VENDORS)) assert.equal(hiddenVendors(s).includes(v), !s.agents.includes(v) || s.hidden.includes(v));
    }
    assert.equal(codexOn({ ...s, agents: ['claude'], codexSessions: true }), false, '开关的值没存上也不接');
    assert.deepEqual(SHOW_SWITCH, ['gemini', 'grok']);
  }));
