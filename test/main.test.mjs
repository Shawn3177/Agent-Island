// 主程序（main.mjs）配一个假的外壳（shell/js/app.mjs 那一层）真的跑起来：窗口、鼠标、键盘、快捷方式、退出和重开都看它实际做了什么。
// 用户目录、数据目录都是临时的，PATH 是空的（找不到任何一家的命令，不会真的去查登录、查额度），钩子的端口随便挑一个空着的。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hasIslandHooks, withIslandHooks } from '../core/hooks.mjs';
import { layoutFor, WIN } from '../core/layout.mjs';
import { code, CODEX_ID, desktop, forAll, inTemp, random, until } from './helpers.mjs';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const APP_EXE = path.join(HERE, 'build', 'Agent Island.exe');
const ICON = path.join(HERE, 'assets', 'icon.ico');
const DISPLAYS = [
  { id: 1, primary: true, bounds: { x: 0, y: 0, width: 2560, height: 1440 } },
  { id: 2, bounds: { x: 2560, y: 0, width: 1920, height: 1080 } },
];

registerHooks({
  resolve: (name, ctx, next) => (name === './shell/js/app.mjs' ? { url: `fake:shell${new URL(ctx.parentURL).search}`, shortCircuit: true } : next(name, ctx)),
  load(url, ctx, next) {
    if (!url.startsWith('fake:shell')) return next(url, ctx);
    const objects = ['app', 'ipc', 'screen', 'shell'].map((k) => `export const ${k} = globalThis.island.${k};`);
    const functions = ['netFetch', 'registerHotkey', 'setTheme', 'setTray'].map((k) => `export const ${k} = globalThis.island.${k};`);
    return { format: 'module', shortCircuit: true, source: [...objects, ...functions, 'export const IslandWindow = globalThis.island.IslandWindow;'].join('\n') };
  },
});
process.getCreationTime ??= () => Date.now();

// 主程序一直开着的那些（计时、端口、看目录）不拦着测试结束，每条测试完了收掉。
const real = { setInterval, watch: fs.watch, createServer: http.createServer };
let opened = [];
globalThis.setInterval = (...a) => {
  const t = real.setInterval(...a).unref();
  opened.push(() => clearInterval(t));
  return t;
};
fs.watch = (dir, options, fn) => {
  if (dir === HERE) return (globalThis.island.source = fn), new EventEmitter();
  const w = real.watch(dir, options, fn).unref();
  opened.push(() => w.close());
  return w;
};
http.createServer = (...a) => {
  const s = real.createServer(...a).unref();
  const listen = s.listen.bind(s);
  s.listen = (_port, ...rest) => listen(0, ...rest); // 不占灵动岛真用的端口：你开着的那个还在收
  opened.push(() => (s.close(), s.closeAllConnections()));
  globalThis.island.server = s;
  return s;
};
afterEach(() => {
  for (const close of opened) close();
  opened = [];
});

const guards = Object.fromEntries(['uncaughtException', 'unhandledRejection'].map((ev) => [ev, process.listeners(ev)]));
afterEach(() => Object.entries(guards).forEach(([ev, kept]) => process.listeners(ev).filter((x) => !kept.includes(x)).forEach((x) => process.off(ev, x))));

let runs = 0;
/** 起一个灵动岛。settings 是存着的设置，files 是用户目录里已有的文件；did 是依次对外壳做过的事。 */
async function start(dir, { settings = {}, files = {}, execPath = process.execPath, link = null } = {}) {
  const did = [];
  const on = {};
  const write = (name, x) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(x));
  };
  const put = (name) => (...a) => void did.push([name, ...a]);
  class IslandWindow extends EventEmitter {
    constructor(bounds) {
      super();
      Object.assign(this, { sent: [], at: bounds, small: false, shown: false, passing: true });
      m.win = this;
      for (const name of ['onTop', 'keyboard', 'dragging']) this[name] = put(name);
      this.hide = () => (did.push(['hide']), (this.shown = false));
      this.show = () => (did.push(['show']), Object.assign(this, { small: false, shown: true }));
    }
    load() {}
    send(...a) { this.sent.push(a); }
    place(b) { this.at = b; }
    bounds() { return this.at; }
    minimized() { return this.small; }
    visible() { return this.shown; }
    through(on) { this.passing = on; }
  }
  const app = Object.assign(new EventEmitter(), {
    languages: () => ['zh-CN'], appData: () => dir, restart: put('restart'),
    exit: (n) => (did.push(['exit', n, fs.existsSync(path.join(dir, '.claude', 'settings.json')) && hasIslandHooks(JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')))])),
  });
  const m = {
    dir, did, cursor: { x: -500, y: -500 }, write,
    stored: () => JSON.parse(fs.readFileSync(path.join(dir, 'island', 'settings.json'), 'utf8')),
    claude: () => JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')),
    send: (channel, ...args) => on[channel](...args),
    /** 鼠标挪到这里（外壳报来的）。 */
    move: (x, y) => ((m.cursor = { x, y }), island.screen.emit('cursor')),
    last: (channel) => m.win.sent.findLast((x) => x[0] === channel)?.slice(1),
    done: (name) => did.filter((x) => x[0] === name),
    post: (body) => fetch(`http://127.0.0.1:${island.server.address().port}/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) }).then((r) => r.text()),
    channels: on,
  };
  globalThis.island = {
    app, IslandWindow,
    ipc: { on: (channel, fn) => (on[channel] = fn) },
    registerHotkey: (key, fn) => ((m.hotkey = { key, fn }), true),
    setTheme: (name) => (m.theme = name),
    setTray: (icon, tip, items) => (did.push(['tray', icon]), (m.menu = items)),
    netFetch: async () => assert.fail('测试里不联网'),
    screen: Object.assign(new EventEmitter(), { displays: () => DISPLAYS, primary: () => DISPLAYS[0], cursor: () => m.cursor, nearest: (p) => DISPLAYS[Number(p.x >= 2560)] }),
    shell: { openExternal: async (url) => { did.push(['openExternal', url]); if (m.noJump) throw new Error('没装'); }, writeLink: (_f, x) => did.push(['link', x]), readLink: () => link },
  };
  write('island/settings.json', settings);
  for (const [name, x] of Object.entries(files)) write(name, x);
  if (link) write('Microsoft/Windows/Start Menu/Programs/Startup/Agent Island.lnk', {});
  Object.assign(process.env, { HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir, PATH: '', SHAWN_ISLAND_DIR: path.join(dir, 'island') });
  const node = process.execPath;
  process.execPath = execPath;
  try {
    await import(`../main.mjs?${++runs}`);
    await until(() => m.menu && m.hotkey, 3000).catch((e) => assert.fail(`没起来：${fs.readFileSync(path.join(dir, 'island', 'island.log'), 'utf8')}${e.message}`));
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    process.execPath = node;
  }
  m.send('ready');
  m.win.shown = true;
  return m;
}

const SEND = [...new RegExp(/const SEND = \[([^\]]+)\]/).exec(code('shell/js/page.js'))[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);
const RECEIVE = [...new RegExp(/const RECEIVE = \[([^\]]+)\]/).exec(code('shell/js/page.js'))[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);

test('通道三头对得上：页面能发的主程序都接、主程序发的页面都收；窗口建出来让点击穿透', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    assert.deepEqual(Object.keys(m.channels).sort(), [...SEND, 'answer'].sort());
    const sends = [...code('main.mjs').matchAll(/(?<![.\w])send\('([\w-]+)'/g)].map((x) => x[1]);
    assert.deepEqual([...new Set(sends)].sort(), [...RECEIVE].sort());
    const heard = [...code('ui/island.js').matchAll(/(?<![.\w])on\('([\w-]+)'/g)].map((x) => x[1]);
    assert.deepEqual(heard.sort(), [...RECEIVE].sort());
    assert.equal(m.win.passing, true);
    assert.deepEqual(m.done('tray')[0], ['tray', ICON]);
    assert.equal(m.hotkey.key, 'Ctrl+Alt+Q');
    assert.ok(m.last('layout') && m.last('view') && m.last('settings'));
  }));

test('安装包、卸载叫它退出：退出，不重开；从源码跑的不查更新，只写版本', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    const s = m.last('settings')[0];
    assert.deepEqual([s.version, s.update], [JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version, null]);
    m.send('check-update');
    assert.equal(m.done('exit').length, 0);
    island.app.emit('quit-asked');
    await until(() => m.done('exit').length);
    assert.deepEqual([m.done('exit')[0].slice(0, 2), m.done('restart')], [['exit', 0], []]);
  }));

test('键盘：借了才还、还了才借；点了别的程序，外壳已经改好了，这里只告诉页面', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    const asked = () => m.done('keyboard').map((x) => x[1]);
    for (const on of [true, true, false, false, true]) m.send('keyboard', on);
    assert.deepEqual(asked(), [true, false, true]);
    m.win.emit('blur');
    assert.ok(m.last('keyboard-off'));
    m.send('keyboard', false);
    assert.deepEqual(asked(), [true, false, true], '已经交回去了，不再去动前台');
  }));

test('鼠标、贴边、拖动随便来：窗口始终摆在记下的位置该在的地方；只有界面说在岛上时才接点击，挪过窗口就先放开；拖着时听主程序的', () =>
  inTemp((dir) =>
    forAll(6, async (r, seed) => {
      const m = await start(path.join(dir, String(seed)), { settings: { position: { display: 1, edge: r.pick([null, 'top', 'left']), along: 0.3, x: 0.4, y: 0 } } });
      let through = true;
      const settled = () => {
        const { position, dock } = m.stored();
        const at = m.last('layout')[0];
        const want = layoutFor(position, DISPLAYS.find((d) => d.id === position.display) ?? DISPLAYS[0], at.mode === 'peek');
        assert.deepEqual([m.win.at, at.mode, at.origin], [want.bounds, want.mode, { x: want.bounds.x, y: want.bounds.y }]);
        if (dock === false) assert.equal(position.edge, null);
      };
      m.send('set-lang', 'zh'); // 存一份完整的设置
      for (let i = 0; i < 40; i++) {
        const op = r.pick(['on', 'off', 'peek', 'back', 'drag', 'reset', 'dock', 'desktop']);
        if (op === 'on' || op === 'off') m.send('interactive', op === 'on');
        if (op === 'peek' || op === 'back') m.send('peek', op === 'peek');
        if (op === 'reset') m.send('reset-position');
        if (op === 'dock') m.send('setting', 'dock', r.bool());
        if (op === 'desktop') {
          m.win.small = true; // Win+D
          m.win.emit('minimize');
          assert.ok(!m.win.small && m.win.shown, '显示桌面之后自己回来');
        }
        if (op === 'drag') {
          m.move(m.win.at.x + 360, m.win.at.y + 30);
          m.send('drag-start', 360, 26, 40);
          assert.equal(m.win.passing, false, '拖着时要接鼠标');
          m.send('interactive', false);
          assert.equal(m.win.passing, false);
          const before = m.win.at;
          m.move(...r.pick([[r.int(0, 2559), r.int(0, 1439)], [r.int(100, 2000), 2], [1, r.int(100, 1300)], [3000, 500]]));
          assert.notEqual(m.win.at, before, '鼠标一动窗口就跟着');
          m.send('drag-end');
        }
        if (['on', 'off'].includes(op)) through = op === 'off';
        else through = m.win.passing;
        assert.equal(m.win.passing, through);
        if (['reset', 'drag'].includes(op)) assert.equal(m.win.passing, true, '挪过窗口一律先放开点击');
        settled();
      }
      m.send('drag-end');
      m.send('drag-start', NaN, 0, 0);
      settled();
      assert.equal(m.win.at.width, WIN.width);
    }),
  ));

test('好好在着的时候不重新置顶：每次置顶都会排到所有置顶窗口上面，盖住截图工具的遮罩', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    m.did.length = 0;
    m.win.emit('minimize'); // 5 秒一次的检查走的是同一处
    assert.deepEqual(m.did, []);
    m.win.shown = false;
    m.win.emit('minimize');
    assert.deepEqual(m.did.map((x) => x[0]), ['show', 'onTop']);
  }));

test('Claude 的设置文件读不了（正写到一半、被占用）：钩子连没连沿用上次确定的，从没读到过就说读不到，不乱报"未连接"', () =>
  inTemp(async (dir) => {
    const file = path.join(dir, '.claude', 'settings.json');
    const half = () => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, '{"hooks":'));
    half();
    const m = await start(dir);
    const hooks = () => (m.send('settings-open'), m.last('settings')[0].hooks);
    assert.equal(hooks(), null);
    fs.writeFileSync(file, JSON.stringify(withIslandHooks({})));
    assert.equal(hooks(), true);
    half();
    assert.equal(hooks(), true);
    fs.rmSync(file);
    assert.equal(hooks(), false, '没有这个文件就是没连');
  }));

test('外壳报来鼠标在哪：窗口里的换成页面的坐标送过去，穿不穿透变了也送一次；没动、一直在外面就不发', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    const { x, y } = m.win.at;
    m.move(x + 360, y + 20);
    assert.deepEqual(m.last('cursor'), [360, 20, true]);
    m.send('interactive', true);
    assert.deepEqual(m.last('cursor'), [360, 20, false]);
    const n = m.win.sent.length;
    m.move(x + 360, y + 20);
    assert.equal(m.win.sent.length, n);
    m.move(-9, -9);
    m.move(-19, -9);
    assert.deepEqual(m.win.sent.slice(n), [['cursor', -1, -1, false]]);
  }));

test('只扣人在用的会话：派出去的 claude -p 问批准马上回空，桌面会话的扣着、在岛上答了才回；跳过去了才算看过', () =>
  inTemp(async (dir) => {
    const file = (n, x) => [`.claude/sessions/${n}.json`, { ...x, pid: process.pid, hostSessionId: x.host }];
    const m = await start(dir, { files: Object.fromEntries([file(1, desktop('s1', 'local_1')), file(2, { ...desktop('bg'), host: undefined })]) });
    const ask = (session_id) => m.post({ session_id, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } });
    assert.equal(await ask('bg'), '');
    assert.equal(await ask('nobody'), '');
    const got = ask('s1');
    await until(() => m.last('view')[0].waits[0]?.answer);
    const { id } = m.last('view')[0].waits[0].answer;
    assert.equal(await m.send('answer', id, { allow: true }), true);
    assert.equal(JSON.parse(await got).hookSpecificOutput.decision.behavior, 'allow');
    assert.equal(m.last('view')[0].waits.length, 0);
    await m.post({ session_id: 's1', hook_event_name: 'Stop', last_assistant_message: '好了' });
    const [d] = m.last('view')[0].done;
    m.noJump = true;
    await m.send('jump', d.key);
    m.send('ready'); // 再要一次最新的画面
    assert.equal(m.last('view')[0].done.length, 1, '跳不过去，提醒留着');
    m.noJump = false;
    await m.send('jump', d.key);
    assert.match(m.done('openExternal')[0][1], /^claude:\/\/.*local_1/);
    assert.equal(m.last('view')[0].done.length, 0);
    for (const bad of ['x', '', null, 'https://evil']) await m.send('jump', bad);
    assert.equal(m.done('openExternal').length, 2);
  }));

test('Codex 一直开着记录文件往后写、系统什么都不报：也是马上画出来；闲着时没有变化就不推给界面', () =>
  inTemp(async (dir) => {
    const now = new Date();
    const day = path.join(dir, '.codex', 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
    fs.mkdirSync(day, { recursive: true });
    const fd = fs.openSync(path.join(day, 'rollout-a.jsonl'), 'a');
    const line = (o) => fs.writeSync(fd, `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`);
    line({ type: 'session_meta', payload: { id: CODEX_ID, cwd: 'D:\\x', originator: 'Codex Desktop' } });
    const { watch } = fs;
    fs.watch = (at, ...a) => (at === HERE ? watch(at, ...a) : Object.assign(new EventEmitter(), { close() {} }));
    try {
      const m = await start(dir, { settings: { agents: ['claude', 'codex'] } });
      const views = () => m.win.sent.filter((x) => x[0] === 'view').length;
      const before = views();
      await new Promise((r) => setTimeout(r, 1200));
      assert.equal(views(), before);
      // 隔开 0.3 秒左右写几次，落在每秒那一遍的前前后后：每次都不用等到下一秒。
      for (let i = 0; i < 5; i++) {
        line({ type: 'event_msg', payload: { type: i % 2 ? 'turn_aborted' : 'task_started' } });
        await until(() => m.last('view')[0].working.length === (i + 1) % 2, 600);
        await new Promise((r) => setTimeout(r, 310));
      }
    } finally {
      fs.watch = watch;
      fs.closeSync(fd);
    }
  }));

test('钩子怎么连点，最后都和最后一次点的一样；装卸到一半点退出，等它做完才退', () =>
  inTemp(async (dir) => {
    const mine = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
    const m = await start(dir, { files: { '.claude/settings.json': mine } });
    const r = random(3);
    let on = true;
    m.send('setting', 'hooks', on);
    for (let i = 0; i < 3; i++) (await new Promise((d) => setTimeout(d, r.int(0, 150))), m.send('setting', 'hooks', (on = !on)));
    m.send('quit');
    assert.equal(m.done('hide').length, 1);
    assert.equal(m.done('exit').length, 0, '还在装 / 卸，不能退');
    await until(() => m.done('exit').length, 20_000);
    assert.deepEqual(m.done('exit')[0], ['exit', 0, on]);
    if (!on) assert.deepEqual(m.claude(), mine);
  }));

test('改了自己的源码：自己重开；编出来的程序、别的文件不管', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    island.source('change', 'README.md');
    for (const dir of ['node_modules', 'build', 'dist']) island.source('change', path.join(dir, 'x.js'));
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(m.done('exit').length, 0);
    island.source('change', path.join('ui', 'island.js'));
    island.source('change', 'main.mjs');
    await until(() => m.done('exit').length);
    assert.deepEqual(m.did.slice(-3).map((x) => x[0]), ['hide', 'restart', 'exit']);
  }));

test('开机快捷方式：以前指着旧程序的、没有图标的换过来；别处那一份的不碰', () =>
  inTemp(async (dir) => {
    const old = { target: path.join(HERE, 'node_modules', 'electron', 'dist', 'Agent Island.exe'), cwd: HERE, icon: '' };
    const cases = [
      [old, true],
      [{ ...old, target: APP_EXE }, true],
      [{ target: APP_EXE, cwd: HERE, icon: ICON }, false],
      [{ ...old, cwd: path.join(HERE, '..', 'other') }, false],
      [null, false],
    ];
    for (const [i, [link, changed]] of cases.entries()) {
      const m = await start(path.join(dir, String(i)), { link });
      const links = () => m.done('link').map(([, x]) => [x.target, x.icon, x.args]);
      assert.deepEqual(links(), changed ? [[APP_EXE, ICON, '']] : [], `第 ${i} 种`);
      m.did.length = 0;
      m.send('setting', 'autostart', true);
      assert.deepEqual(links(), [[APP_EXE, ICON, '']]);
    }
  }));

test('语言、外观只收认得的；换了马上存、马上推给界面；写坏的设置照样打得开', () =>
  inTemp(async (dir) => {
    const m = await start(dir, { settings: { lang: 'xx', theme: 5, position: { edge: 'up' }, muted: 'no' } });
    for (const bad of ['fr', '', null, {}]) (m.send('set-lang', bad), m.send('set-theme', bad));
    assert.equal(m.theme, 'system');
    m.send('set-lang', 'en');
    m.send('set-theme', 'light');
    assert.deepEqual([m.stored().lang, m.stored().theme, m.theme, m.last('settings')[0].lang, m.last('view')[0].lang], ['en', 'light', 'light', 'en', 'en']);
    m.send('setting', 'sound', false);
    assert.equal(m.stored().muted, true);
    m.send('setting', 'constructor', true);
    m.send('setting', 'show.claude', false);
    m.send('agent', 'constructor', 'claude');
    m.send('agent', 'logout', '__proto__');
    m.send('agent', 'howto', 'qoder');
    assert.deepEqual(m.did.findLast(([what]) => what === 'openExternal'), ['openExternal', 'https://docs.qoder.com/cli/installation'], '"官网教程"按界面语言打开');
    assert.deepEqual(m.stored().hidden, []);
  }));

test('加进来、移出去：名单和 Codex 的开关一起存；移出 Claude 就卸钩子', () =>
  inTemp(async (dir) => {
    const m = await start(dir, { files: { '.claude/settings.json': {} } });
    m.send('setting', 'agent.codex', true);
    await until(() => m.stored().agents?.includes('codex'));
    assert.equal(m.stored().codexSessions, true);
    m.send('setting', 'agent.codex', false);
    assert.deepEqual([m.stored().agents.includes('codex'), m.stored().codexSessions], [false, false]);
    if (!m.stored().agents.includes('claude')) m.send('setting', 'agent.claude', true);
    m.send('setting', 'agent.claude', true);
    await until(() => m.last('settings')[0].hooks === true && !m.last('settings')[0].hooksBusy, 15_000);
    m.send('setting', 'agent.claude', false);
    await until(() => m.last('settings')[0].hooks === false && !m.last('settings')[0].hooksBusy, 15_000);
    assert.ok(!hasIslandHooks(m.claude()));
  }));
