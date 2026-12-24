// 主进程（main.mjs）配一个假的 Electron 真的跑起来：窗口、鼠标、键盘、快捷方式、退出和重开都看它实际做了什么。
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
const APP_EXE = path.join(HERE, 'node_modules', 'electron', 'dist', 'Agent Island.exe');
const ICON = path.join(HERE, 'assets', 'icon.ico');
const DISPLAYS = [
  { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 } },
  { id: 2, bounds: { x: 2560, y: 0, width: 1920, height: 1080 } },
];

registerHooks({
  resolve: (name, ctx, next) => (name === 'electron' ? { url: 'fake:electron', shortCircuit: true } : next(name, ctx)),
  load(url, ctx, next) {
    if (url === 'fake:electron') return { format: 'module', shortCircuit: true, source: `export const { ${['app', 'BrowserWindow', 'globalShortcut', 'ipcMain', 'Menu', 'nativeTheme', 'net', 'screen', 'shell', 'Tray'].join(', ')} } = new Proxy({}, { get: (_, k) => new Proxy(function () {}, { get: (_f, p) => Reflect.get(globalThis.electron[k], p), set: (_f, p, v) => Reflect.set(globalThis.electron[k], p, v), construct: (_f, a) => new globalThis.electron[k](...a) }) });` };
    return next(url, ctx);
  },
});

// 主进程一直开着的那些（计时、端口、看目录）不拦着测试结束，每条测试完了收掉。
const real = { setInterval, watch: fs.watch, createServer: http.createServer };
let opened = [];
globalThis.setInterval = (...a) => {
  const t = real.setInterval(...a).unref();
  opened.push(() => clearInterval(t));
  return t;
};
fs.watch = (dir, options, fn) => {
  if (dir === HERE) return (globalThis.electron.source = fn), new EventEmitter();
  const w = real.watch(dir, options, fn).unref();
  opened.push(() => w.close());
  return w;
};
http.createServer = (...a) => {
  const s = real.createServer(...a).unref();
  const listen = s.listen.bind(s);
  s.listen = (_port, ...rest) => listen(0, ...rest); // 不占灵动岛真用的端口：你开着的那个还在收
  opened.push(() => (s.close(), s.closeAllConnections()));
  globalThis.electron.server = s;
  return s;
};
afterEach(() => {
  for (const close of opened) close();
  opened = [];
});

const guards = process.listeners('uncaughtException');
afterEach(() => process.listeners('uncaughtException').filter((x) => !guards.includes(x)).forEach((x) => process.off('uncaughtException', x)));

let runs = 0;
/** 起一个灵动岛。settings 是存着的设置，files 是用户目录里已有的文件；did 是依次对 Electron 做过的事。 */
async function start(dir, { settings = {}, files = {}, execPath = process.execPath, link = null, first = true } = {}) {
  const did = [];
  const on = {};
  const write = (name, x) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(x));
  };
  const put = (name) => (...a) => void did.push([name, ...a]);
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      Object.assign(this, { options, sent: [], bounds: { x: options.x, y: options.y, width: options.width, height: options.height }, minimized: false, visible: false, focused: false, gone: false, through: false });
      this.webContents = Object.assign(new EventEmitter(), { send: (...a) => this.sent.push(a) });
      m.win = this;
      for (const name of ['setAlwaysOnTop', 'setFocusable', 'setSkipTaskbar']) this[name] = put(name);
      this.focus = () => (did.push(['focus']), (this.focused = true));
      this.hide = () => (did.push(['hide']), (this.visible = false));
      this.restore = () => (did.push(['restore']), (this.minimized = false));
      this.showInactive = () => (did.push(['showInactive']), (this.visible = true));
    }
    setIgnoreMouseEvents(x, how) { this.through = x; if (x) assert.deepEqual(how, { forward: true }, '穿透时移动还要转给页面'); }
    setBounds(b) { this.bounds = b; }
    getBounds() { return this.bounds; }
    loadFile() {}
    isDestroyed() { return this.gone; }
    destroy() { this.gone = true; }
    isMinimized() { return this.minimized; }
    isVisible() { return this.visible; }
    isFocused() { return this.focused; }
  }
  const app = Object.assign(new EventEmitter(), {
    commandLine: { appendSwitch() {} }, isReady: () => true, whenReady: async () => {}, getPreferredSystemLanguages: () => ['zh-CN'], getPath: () => dir,
    requestSingleInstanceLock: () => first, releaseSingleInstanceLock: put('releaseSingleInstanceLock'), relaunch: put('relaunch'),
    exit: (n) => (did.push(['exit', n, fs.existsSync(path.join(dir, '.claude', 'settings.json')) && hasIslandHooks(JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')))])),
  });
  const m = {
    dir, did, cursor: { x: -500, y: -500 }, write,
    stored: () => JSON.parse(fs.readFileSync(path.join(dir, 'island', 'settings.json'), 'utf8')),
    claude: () => JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8')),
    send: (channel, ...args) => on[channel]({}, ...args),
    last: (channel) => m.win.sent.findLast((x) => x[0] === channel)?.slice(1),
    done: (name) => did.filter((x) => x[0] === name),
    post: (body) => fetch(`http://127.0.0.1:${electron.server.address().port}/hook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) }).then((r) => r.text()),
    channels: on,
  };
  globalThis.electron = {
    app, BrowserWindow,
    ipcMain: { on: (channel, fn) => (on[channel] = fn), handle: (channel, fn) => (on[channel] = fn) },
    globalShortcut: { register: (key, fn) => ((m.hotkey = { key, fn }), true), unregisterAll: put('unregisterAll') },
    Menu: { buildFromTemplate: (x) => (m.menu = x) },
    nativeTheme: { themeSource: 'system' },
    screen: { on() {}, getAllDisplays: () => DISPLAYS, getPrimaryDisplay: () => DISPLAYS[0], getCursorScreenPoint: () => m.cursor, getDisplayNearestPoint: (p) => DISPLAYS[Number(p.x >= 2560)] },
    shell: { openExternal: async (url) => { did.push(['openExternal', url]); if (m.noJump) throw new Error('没装'); }, writeShortcutLink: (_f, ...a) => (did.push(['link', ...a]), true), readShortcutLink: () => link },
    Tray: class { constructor(icon) { did.push(['tray', icon]); } setToolTip() {} setContextMenu() {} },
  };
  write('island/settings.json', settings);
  for (const [name, x] of Object.entries(files)) write(name, x);
  if (link) write('Microsoft/Windows/Start Menu/Programs/Startup/Agent Island.lnk', {});
  Object.assign(process.env, { HOME: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir, PATH: '', SHAWN_ISLAND_DIR: path.join(dir, 'island') });
  const node = process.execPath;
  process.execPath = execPath;
  try {
    await import(`../main.mjs?${++runs}`);
    if (!first) return m;
    await until(() => m.menu && m.hotkey, 3000).catch((e) => assert.fail(`没起来：${fs.readFileSync(path.join(dir, 'island', 'island.log'), 'utf8')}${e.message}`));
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    process.execPath = node;
  }
  m.send('ready');
  m.win.visible = true;
  return m;
}

const SEND = [...new RegExp(/const SEND = \[([^\]]+)\]/).exec(code('preload.cjs'))[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);
const RECEIVE = [...new RegExp(/const RECEIVE = \[([^\]]+)\]/).exec(code('preload.cjs'))[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);

test('通道三头对得上：页面能发的主进程都接、主进程发的页面都收；窗口建出来不接键盘、不上任务栏、让点击穿透', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    assert.deepEqual(Object.keys(m.channels).sort(), [...SEND, 'answer'].sort());
    const sends = [...code('main.mjs').matchAll(/(?<![.\w])send\('([\w-]+)'/g)].map((x) => x[1]);
    assert.deepEqual([...new Set(sends)].sort(), [...RECEIVE].sort());
    const heard = [...code('ui/island.js').matchAll(/(?<![.\w])on\('([\w-]+)'/g)].map((x) => x[1]);
    assert.deepEqual(heard.sort(), [...RECEIVE].sort());
    assert.deepEqual([m.win.options.focusable, m.win.options.skipTaskbar, m.win.options.alwaysOnTop, m.win.through], [false, true, true, true]);
    assert.deepEqual(m.done('tray'), [['tray', ICON]]);
    assert.equal(m.hotkey.key, 'Ctrl+Alt+Q');
    assert.ok(m.last('layout') && m.last('view') && m.last('settings'));
    electron.app.emit('will-quit');
    assert.equal(m.done('unregisterAll').length, 1);
  }));

test('已经有一个在跑：这一个马上退出，不建窗口', () =>
  inTemp(async (dir) => {
    const m = await start(dir, { first: false });
    assert.deepEqual(m.did[0].slice(0, 2), ['exit', 0]);
  }));

test('安装包、卸载用 --quit 再开一次：开着的那个退出，不重开；别的参数再开一次不理；从源码跑的不查更新，只写版本', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    const s = m.last('settings')[0];
    assert.deepEqual([s.version, s.update], [JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version, null]);
    m.send('check-update');
    electron.app.emit('second-instance', {}, ['x.exe', '--updated']);
    assert.equal(m.done('exit').length, 0);
    electron.app.emit('second-instance', {}, ['x.exe', '--quit']);
    await until(() => m.done('exit').length);
    assert.deepEqual([m.done('exit')[0].slice(0, 2), m.done('relaunch')], [['exit', 0], []]);
  }));

test('键盘：接的时候才让窗口能拿焦点；交回时在前台的先退出置顶（前台才落回原来那个程序），不在前台的藏着改（不去抢前台）；点了别的程序马上交回', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    const order = () => m.did.splice(0).map(([name, x]) => (name.startsWith('set') ? `${name}(${x})` : name)).filter((x) => x !== 'setSkipTaskbar(false)');
    for (let i = 0; i < 3; i++) {
      order();
      m.send('keyboard', true);
      assert.deepEqual(order(), ['setFocusable(true)', 'setSkipTaskbar(true)', 'focus']);
      m.send('keyboard', true);
      assert.deepEqual(order(), [], '已经接着就不再接一遍');
      if (i === 1) {
        m.win.focused = false;
        m.win.emit('blur');
        assert.deepEqual(order(), ['hide', 'setFocusable(false)', 'setSkipTaskbar(true)', 'showInactive']);
        assert.ok(m.last('keyboard-off'));
      } else {
        m.send('keyboard', false);
        assert.deepEqual(order(), ['setAlwaysOnTop(false)', 'setFocusable(false)', 'setSkipTaskbar(true)', 'setAlwaysOnTop(true)']);
      }
      m.win.emit('blur');
      assert.deepEqual(order(), [], '没接着键盘时失去焦点不用管');
    }
  }));

test('鼠标、贴边、拖动随便来：窗口始终摆在记下的位置该在的地方；只有界面说在岛上时才接点击，挪过窗口就先放开；拖着时听主进程的', () =>
  inTemp((dir) =>
    forAll(6, async (r, seed) => {
      const m = await start(path.join(dir, String(seed)), { settings: { position: { display: 1, edge: r.pick([null, 'top', 'left']), along: 0.3, x: 0.4, y: 0 } } });
      let through = true;
      const settled = () => {
        const { position, dock } = m.stored();
        const at = m.last('layout')[0];
        const want = layoutFor(position, DISPLAYS.find((d) => d.id === position.display) ?? DISPLAYS[0], at.mode === 'peek');
        assert.deepEqual([m.win.bounds, at.mode, at.origin], [want.bounds, want.mode, { x: want.bounds.x, y: want.bounds.y }]);
        if (dock === false) assert.equal(position.edge, null);
      };
      m.send('set-lang', 'zh'); // 存一份完整的设置
      for (let i = 0; i < 40; i++) {
        const op = r.pick(['on', 'off', 'peek', 'back', 'drag', 'reset', 'dock', 'crash', 'desktop']);
        if (op === 'on' || op === 'off') m.send('interactive', op === 'on');
        if (op === 'peek' || op === 'back') m.send('peek', op === 'peek');
        if (op === 'reset') m.send('reset-position');
        if (op === 'dock') m.send('setting', 'dock', r.bool());
        if (op === 'desktop') {
          m.win.minimized = true; // Win+D
          m.win.emit('minimize');
          assert.ok(!m.win.minimized && m.win.visible, '显示桌面之后自己回来');
        }
        if (op === 'drag' || op === 'crash') {
          m.cursor = { x: m.win.bounds.x + 360, y: m.win.bounds.y + 30 };
          m.send('drag-start', 360, 26, 40);
          assert.equal(m.win.through, false, '拖着时要接鼠标');
          m.send('interactive', false);
          assert.equal(m.win.through, false);
          m.cursor = r.pick([{ x: r.int(0, 2559), y: r.int(0, 1439) }, { x: r.int(100, 2000), y: 2 }, { x: 1, y: r.int(100, 1300) }, { x: 3000, y: 500 }]);
          if (op === 'crash') {
            const old = m.win;
            m.win.webContents.emit('render-process-gone');
            assert.ok(old.gone && m.win !== old && m.win.through, '页面崩了：换一个新窗口，不再跟着鼠标');
            m.win.visible = true;
            m.send('ready');
          } else m.send('drag-end');
        }
        if (['on', 'off'].includes(op)) through = op === 'off';
        else through = m.win.through;
        assert.equal(m.win.through, through);
        if (['reset', 'drag', 'crash'].includes(op)) assert.equal(m.win.through, true, '挪过窗口一律先放开点击');
        settled();
      }
      m.send('drag-end');
      m.send('drag-start', NaN, 0, 0);
      settled();
      assert.equal(m.win.bounds.width, WIN.width);
    }),
  ));

test('好好在着的时候不重新置顶：每次置顶都会排到所有置顶窗口上面，盖住截图工具的遮罩', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    m.did.length = 0;
    m.win.emit('minimize'); // 5 秒一次的检查走的是同一处
    assert.deepEqual(m.did, []);
    m.win.visible = false;
    m.win.emit('minimize');
    assert.deepEqual(m.did.map((x) => x[0]), ['showInactive', 'setAlwaysOnTop']);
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

test('主进程自己看着鼠标：页面收不到移动（前台是管理员权限的游戏）时，位置照样送到；没动就不发', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    const { x, y } = m.win.bounds;
    m.cursor = { x: x + 360, y: y + 20 };
    await until(() => m.last('cursor')?.[0] === 360);
    assert.deepEqual(m.last('cursor'), [360, 20, true]);
    m.send('interactive', true);
    await until(() => m.last('cursor')[2] === false);
    const n = m.win.sent.length;
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(m.win.sent.filter((s, i) => i >= n && s[0] === 'cursor').length, 0);
    m.cursor = { x: -9, y: -9 };
    await until(() => m.last('cursor')[0] === -1);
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

test('改了自己的源码：先放开"只能开一个"的锁再重开，不然新旧两个都会退出；别的文件不管', () =>
  inTemp(async (dir) => {
    const m = await start(dir);
    electron.source('change', 'README.md');
    electron.source('change', path.join('node_modules', 'x.js'));
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(m.done('exit').length, 0);
    electron.source('change', path.join('ui', 'island.js'));
    electron.source('change', 'main.mjs');
    await until(() => m.done('exit').length);
    assert.deepEqual(m.did.slice(-4).map((x) => x[0]), ['hide', 'releaseSingleInstanceLock', 'relaunch', 'exit']);
  }));

test('开机快捷方式只指 Agent Island.exe：用 electron.exe 跑着时不改；以前指着 electron.exe 的、没有图标的换过来；别处那一份的不碰', () =>
  inTemp(async (dir) => {
    const old = { target: APP_EXE.replace('Agent Island.exe', 'electron.exe'), cwd: HERE, icon: '' };
    const cases = [
      [{ link: old, execPath: APP_EXE }, true],
      [{ link: { ...old, target: APP_EXE }, execPath: APP_EXE }, true],
      [{ link: { target: APP_EXE, cwd: HERE, icon: ICON }, execPath: APP_EXE }, false],
      [{ link: old, execPath: old.target }, false],
      [{ link: { ...old, cwd: path.join(HERE, '..', 'other') }, execPath: APP_EXE }, false],
      [{ execPath: APP_EXE }, false],
    ];
    for (const [i, [how, changed]] of cases.entries()) {
      const m = await start(path.join(dir, String(i)), how);
      assert.deepEqual(m.done('link').map(([, act, x]) => [act, x.target, x.icon]), changed ? [['update', APP_EXE, ICON]] : [], `第 ${i} 种`);
      m.did.length = 0;
      m.send('setting', 'autostart', true);
      assert.deepEqual(m.done('link').map(([, act, x]) => [act, x.target, x.icon]), [['create', APP_EXE, ICON]]);
    }
  }));

test('语言、外观只收认得的；换了马上存、马上推给界面；写坏的设置照样打得开', () =>
  inTemp(async (dir) => {
    const m = await start(dir, { settings: { lang: 'xx', theme: 5, position: { edge: 'up' }, muted: 'no' } });
    for (const bad of ['fr', '', null, {}]) (m.send('set-lang', bad), m.send('set-theme', bad));
    assert.equal(electron.nativeTheme.themeSource, 'system');
    m.send('set-lang', 'en');
    m.send('set-theme', 'light');
    assert.deepEqual([m.stored().lang, m.stored().theme, electron.nativeTheme.themeSource, m.last('settings')[0].lang, m.last('view')[0].lang], ['en', 'light', 'light', 'en', 'en']);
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
