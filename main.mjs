// 灵动岛主进程：收钩子、读会话和派活记录、算状态推给屏幕上的窗口；窗口摆放、拖动、键盘、托盘和设置。逻辑都在 core/，这里只接线。
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeTheme, net, screen, shell, Tray } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgents } from './core/agents.mjs';
import { codexReader } from './core/codex.mjs';
import { CODEX_HOOK_REPLY_DIR, codexHookState } from './core/codexHooks.mjs';
import { createHolds } from './core/holds.mjs';
import { hasIslandHooks, islandHooksCurrent } from './core/hooks.mjs';
import { makeT, resolveLang, STRINGS } from './core/i18n.mjs';
import { latestOnly } from './core/latest.mjs';
import { DEFAULT_POSITION, dropPosition, floatLayout, floatPosition, layoutFor, pickDisplay, undockPosition } from './core/layout.mjs';
import { applyDispatch, applyHook, buildView, createState, dismiss, dropBefore, linkFor, markGone, sessionKey, setFiles, VENDORS } from './core/model.mjs';
import { defaultAgents, findCommand, installUrl, PROVIDERS } from './core/providers.mjs';
import { createQuotas, loadQuotas, parseAgyUsage, parseClaudeUsage, parseCodexRollout } from './core/quota.mjs';
import { PUBLIC_KEY, RELEASES } from './core/release.mjs';
import { installedApps, launchInstaller, openCliWindow, refreshPath, runCli } from './core/run.mjs';
import { HOOK_PORT, startHookServer } from './core/server.mjs';
import { codexOn, hiddenVendors, LANG_CHOICES, loadSettings, setListed, SHOW_SWITCH, THEME_CHOICES } from './core/settings.mjs';
import { appendJsonl, isAlive, jsonlTail, lastText, readJson, rolloutsOfDay, sessionReader, watchDir } from './core/sources.mjs';
import { dayStart, HOUR, MIN } from './core/text.mjs';
import { CHECK_MS, createUpdater } from './core/update.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ICON = path.join(HERE, 'assets', 'icon.ico'); // 托盘、窗口、开机快捷方式都用这一个（16 到 256 多尺寸，源文件 assets/icon.svg）
// 用安装包装的（scripts/release.mjs 做的）：源码在程序自己的 resources/app 里。从源码跑的不是：它看着源码自己重开，不查更新。
const INSTALLED = HERE === path.join(process.resourcesPath ?? '', 'app');
const VERSION = readJson(path.join(HERE, 'package.json')).version;
// 灵动岛自己的程序（scripts/app-exe.mjs 做的）：开机快捷方式只指它，不指旁边的 electron.exe，不然安全软件、任务管理器里显示的是 "Electron"。
const APP_EXE = INSTALLED ? process.execPath : path.join(HERE, 'node_modules', 'electron', 'dist', 'Agent Island.exe');
const CLAUDE_SETTINGS = path.join(os.homedir(), '.claude', 'settings.json');
const CODEX_HOME = path.join(os.homedir(), '.codex');
const DATA_DIR = process.env.SHAWN_ISLAND_DIR || path.join(os.homedir(), '.agent-shawn', 'island');
const [DISPATCH_LOG, TURN_LOG, SETTINGS_FILE, QUOTA_FILE, UPDATE_FILE, LOG_FILE] = ['dispatches.jsonl', 'turns.jsonl', 'settings.json', 'quota.json', 'update.json', 'island.log'].map((f) => path.join(DATA_DIR, f));
// Ctrl+Alt+Q 一只左手按得到；Ctrl+Alt+Space 留给 Claude 桌面版自己的快捷输入框，Ctrl+Alt+A 是 QQ、钉钉的截图。
const HOTKEY = 'Ctrl+Alt+Q';

for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => log(`${ev}: ${e?.stack ?? e}`));
// 安装包换文件、卸载之前用 --quit 再开一次灵动岛，叫开着的那个退出。
const QUIT = process.argv.includes('--quit');
if (!app.requestSingleInstanceLock() || QUIT) {
  if (!QUIT) log('已经有一个灵动岛在跑，这个退出');
  app.exit(0);
}
app.on('second-instance', (_e, argv) => argv.includes('--quit') && exitWhenSettled());
// 提示音由页面里的 WebAudio 发，窗口从不拿焦点，没有"用户点过"这回事。
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const state = createState();
let settings = loadSettings(readJson(SETTINGS_FILE));
state.quota = loadQuotas(readJson(QUOTA_FILE));
let win = null;
let tray = null;
let hotkeyOk = false; // 快捷键注册上了没有（被别的程序占了就是 false）

const lang = () => resolveLang(settings.lang, app.isReady() ? app.getPreferredSystemLanguages() : []);
const t = (key, params) => makeT(lang())(key, params);
const send = (channel, ...args) => win && !win.isDestroyed() && win.webContents.send(channel, ...args);

app.whenReady().then(async () => {
  try {
    await startHookServer({ port: HOOK_PORT, onEvent, codexReplyDir: replyDir() });
  } catch (e) {
    log(`端口 ${HOOK_PORT} 起不来：${e.message}`);
    return app.exit(1);
  }
  const now = Date.now();
  codex.restart(now);
  for (const turn of jsonlTail(TURN_LOG)()) if (turn.end >= dayStart(now)) state.turns.push(turn);
  tick();
  nativeTheme.themeSource = settings.theme; // 外观，开窗口前定好，免得闪一下另一套颜色
  createWindow();
  tray = new Tray(ICON);
  refreshTray();
  refreshStartupLink();
  registerHotkey();
  setInterval(watchCursor, 50);
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, () => applyLayout());
  setInterval(tick, 1000);
  setInterval(() => codexOn(settings) && codex.read(Date.now()) && push(), 250); // Codex 的写法系统常常不报
  if (INSTALLED) startUpdates();
  else watchOwnSource();
  for (const v of Object.keys(QUOTA)) refreshQuota(v, true);
  setInterval(() => ['claude', 'gemini'].forEach((v) => refreshQuota(v, true)), 10 * MIN);
  setInterval(() => refreshQuota('codex', true), MIN);
  syncCodexHook();
  syncClaudeHooks();
});
app.on('window-all-closed', () => {});
app.on('will-quit', () => globalShortcut.unregisterAll());

// ---------- 状态 ----------
// 会话记录、派活记录、Codex 的运行记录一有动静就读（soon），几十毫秒就到界面上；系统漏报的，每秒那一遍补上（Codex 的每 0.25 秒看一眼）。

const readSessions = sessionReader(path.join(os.homedir(), '.claude', 'sessions'), soon);
const readDispatches = jsonlTail(DISPATCH_LOG);
const dataDir = watchDir(DATA_DIR, (name) => name === path.basename(DISPATCH_LOG) && soon());
const codex = codexReader(CODEX_HOME, state.codex, { log, onChange: soon });
const holds = createHolds(state, push);
let tickedAt = 0;
let checkedAt = 0;
let soonTimer = null;
let shown = null; // 现在界面上的状态
let sent = ''; // 上次推给界面的状态，没变就不推

/** 马上读一遍；连着来的合在一起，一秒最多四次。 */
function soon() {
  soonTimer ??= setTimeout(tick, Math.max(30, tickedAt + 250 - Date.now()));
}

function tick() {
  clearTimeout(soonTimer);
  soonTimer = null;
  const now = Date.now();
  tickedAt = now;
  dataDir.ok();
  setFiles(state, readSessions(now));
  if (codexOn(settings)) codex.read(now);
  for (const rec of readDispatches()) {
    applyDispatch(state, rec);
    if (rec.type === 'end' && win) refreshQuota(state.dispatches.get(rec.id)?.agent);
  }
  if (now - checkedAt >= 5000) {
    checkedAt = now;
    dropBefore(state, dayStart(now));
    markGone(state, isAlive, now);
    keepShown();
  }
  push();
}

function push() {
  holds.sweep();
  const view = (shown = buildView(state, Date.now(), { muted: settings.muted, lang: lang(), hide: hiddenVendors(settings) }));
  const text = JSON.stringify(view);
  if (text === sent || !win) return;
  sent = text;
  send('view', view);
}

/** 这个 Claude 会话是不是人在用的（桌面版的、终端里的交互会话）。刚开的会话记录可能还没读到：先读一遍再看。 */
function watched(sid) {
  if (!state.files.has(sid)) setFiles(state, readSessions(Date.now()));
  return Boolean(sessionKey(state.files.get(sid)));
}

/** 收到一个钩子，返回真就是扣着批准请求不回，等用户在岛上答（core/holds.mjs）。Claude 自己的卡片照常显示，谁先答算谁的。 */
function onEvent(ev, at, source, hold) {
  const name = ev.hook_event_name;
  if (source === 'codex') {
    if (!codexOn(settings) || name !== 'PermissionRequest') return false;
    const kept = codex.permission(ev, at) && holds.keep(hold, 'codex', ev);
    push();
    return kept;
  }
  const turn = applyHook(state, ev, at);
  // 只扣人在用的会话：shawn 派出去的、查额度的 claude -p 这些没人看着，扣着会把它们卡住。
  const kept = Boolean(hold) && watched(ev.session_id) && holds.keep(hold, 'claude', ev);
  // 看得见的会话干完一轮、或者停住了（撞到用量上限时要知道几点恢复）就补查额度；后台查额度的那个 claude -p 不算，不然会自己追着自己查。
  if (['Stop', 'StopFailure'].includes(name) && watched(ev.session_id)) refreshQuota('claude', name === 'StopFailure');
  if (turn) {
    state.turns.push(turn);
    try {
      appendJsonl(TURN_LOG, turn);
    } catch (e) {
      log(`记不下用时：${e.message}`);
    }
  }
  push();
  return kept;
}

/**
 * 给 Codex 的决定写进这个目录，钩子只认那里的（core/codexHookClient.mjs）；上次没取走的清掉。只清自己起名的文件，
 * 不是普通目录（比如指向别处的链接）就不用它。用不了也照常打开，只是 Codex 的批准请求只提醒、不能在岛上答。
 */
function replyDir() {
  const dir = CODEX_HOOK_REPLY_DIR;
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('不是普通目录');
    for (const name of fs.readdirSync(dir)) if (/^[0-9a-f]{32}\.json(\.tmp)?$/.test(name)) fs.rm(path.join(dir, name), { force: true }, () => {});
    return dir;
  } catch (e) {
    log(`建不了 Codex 的回复目录：${e.message}`);
    return '';
  }
}

ipcMain.handle('answer', (_e, id, choice) => {
  const ok = holds.answer(id, choice, t);
  push();
  return ok;
});
// 答题卡右上角"进入 Claude / Codex"：Claude 的卡片本来就显示着，只跳过去（扣着的留着，回岛上也还能答）；Codex 先交回给它弹批准框再跳。
ipcMain.on('answer-elsewhere', (_e, id, key) => {
  holds.handBack(id);
  jumpTo(key);
});
ipcMain.on('dismiss', (_e, key, what) => {
  if (!['done', 'stop'].includes(what)) return;
  dismiss(state, String(key), what, Date.now());
  push();
});
ipcMain.on('jump', (_e, key) => jumpTo(key));

/** 真跳过去了才算看过，跳不过去提醒留着。 */
async function jumpTo(key) {
  const link = linkFor(state, String(key));
  if (!link) return;
  try {
    await shell.openExternal(link);
    dismiss(state, key, 'done', Date.now());
    push();
  } catch (e) {
    log(`跳不过去：${e.message}`);
  }
}

// ---------- 额度（core/quota.mjs）----------
// Claude 和 Gemini 用各自的命令查（不调用模型、不花额度），Codex 读它自己的运行记录；Grok 查不到。

const QUOTA = {
  claude: async () => read(parseClaudeUsage, await quotaCommand('claude', ['-p', '/usage', '--output-format', 'json', '--strict-mcp-config']), (j) => j.result),
  gemini: async () => read(parseAgyUsage, await quotaCommand('gemini', ['usage', '--json']), (j) => j),
  codex: codexQuota,
};
const read = (parse, out, pick) => (out == null ? undefined : parse(pick(JSON.parse(out))));

const refreshQuota = createQuotas(state.quota, QUOTA, {
  hidden: (v) => hiddenVendors(settings).includes(v),
  signedOut: (v) => agents.state(v) === 'out',
  glance: (v) => agents.glance(v),
  log,
  onChange() {
    writeJson(QUOTA_FILE, state.quota);
    push();
  },
});

/** 跑查额度的命令拿输出；没跑成返回 null，写明为什么（找不到、退出码几、它自己说的第一行），下次出事能对上原因。 */
async function quotaCommand(vendor, args) {
  const part = PROVIDERS.find((p) => p.vendor === vendor).parts.find((x) => x.kind === 'cli');
  const file = findCommand(part);
  const r = file && (await runCli(file, args, { timeout: 90_000, log }));
  if (!file || r?.code) log(`${part.command} ${args[0]} 没跑成：${file ? `退出码 ${r.code}，${r.stderr.trim().split('\n')[0].slice(0, 200)}` : '找不到这个程序'}`);
  return r?.code === 0 ? r.stdout : null;
}

/** 最近七天的运行记录，从新到旧找第一份里面有额度的，只读结尾一段。 */
function codexQuota() {
  const now = Date.now();
  const files = Array.from({ length: 7 }, (_, back) => rolloutsOfDay(path.join(CODEX_HOME, 'sessions'), now - back * 24 * HOUR)).flat();
  const newest = files.map((file) => ({ file, at: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((a, b) => b.at - a.at);
  for (const { file } of newest.slice(0, 20)) {
    const q = parseCodexRollout(lastText(file, 1024 * 1024), now);
    if (q) return q;
  }
  return null;
}

// ---------- 窗口 ----------

let layout = null; // 现在窗口怎么摆：float / dock / peek，见 core/layout.mjs
let peeking = false; // 贴边时滑出来了
let drag = null; // 正在拖：{ offX, offY, h, timer }
let passing = true; // 窗口现在让点击穿透
let keyboard = false; // 按了快捷键、窗口正接着键盘
let lastCursor = ''; // watchCursor 上次发给界面的

function createWindow() {
  sent = '';
  win = new BrowserWindow({
    ...currentLayout().bounds,
    icon: ICON,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false, // 平时不接键盘：你在别的软件里打字不会被打断
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  passThrough(true);
  win.loadFile(path.join(HERE, 'ui', 'index.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('minimize', keepShown); // "显示桌面"（Win+D）之类会把它最小化，岛要一直在
  // 接着键盘时点了别的程序：键盘已经在那边了，这里只把窗口改回不接键盘。
  win.on('blur', () => {
    if (!keyboard) return;
    setKeyboard(false);
    send('keyboard-off');
  });
  win.webContents.on('render-process-gone', () => {
    // 拖到一半页面没了：旧页面发不出松手，这里收掉拖动，不然新窗口会一直跟着鼠标。
    endDrag();
    peeking = false;
    keyboard = false;
    win.destroy();
    createWindow();
  });
}

/**
 * 被最小化、藏起来了才恢复，恢复时再置顶一次。好好在着的不碰：每次置顶都会把它排到所有"总在最前"的窗口上面，
 * 截图工具的遮罩之类后打开的窗口就会被它盖住。
 */
function keepShown() {
  if (!win || win.isDestroyed() || (!win.isMinimized() && win.isVisible())) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.showInactive();
  win.setAlwaysOnTop(true, 'screen-saver');
}

const currentDisplay = () => pickDisplay(screen.getAllDisplays(), settings.position.display, screen.getPrimaryDisplay());
const currentLayout = () => layoutFor(settings.position, currentDisplay(), peeking);

/** 按记下的位置摆窗口，告诉界面现在是哪种摆法。空白处一律让点击穿透，鼠标到了胶囊或贴边那条上才接（界面发 interactive）。 */
function applyLayout(next = currentLayout()) {
  layout = next;
  if (!win || win.isDestroyed()) return;
  const { bounds, ...rest } = layout;
  // 贴边缩进和滑出来是同一个窗口，只换界面：窗口没变就不动它。
  const now = win.getBounds();
  if (Object.keys(bounds).some((k) => bounds[k] !== now[k])) win.setBounds(bounds);
  if (!drag) passThrough(true);
  // origin：窗口在屏幕上的位置。换了位置（拖到边上松手、关掉贴边），界面据此让胶囊从原来的地方动过去，不跳。
  send('layout', { ...rest, origin: { x: bounds.x, y: bounds.y } });
}

/** 换到这个位置：记下来，马上摆过去（贴边的缩着）。 */
function moveTo(position) {
  peeking = false;
  save({ position });
  applyLayout();
}

/** 贴边时滑出来 / 缩回去。 */
function setPeek(on) {
  if (drag || !settings.position.edge || peeking === on) return;
  peeking = on;
  applyLayout();
}

/** 让点击穿透到后面的窗口（鼠标移动照样转给页面，forward），或者接住点击。 */
function passThrough(on) {
  passing = on;
  if (on) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
}

/**
 * 鼠标在不在岛上，主进程自己看着：每 50 毫秒读一次鼠标位置，在窗口范围里动了（或者穿透状态变了）就发给界面，
 * 界面判断是不是在胶囊（贴边时是挨边那一条）上，该接点击就接、不该接就放（ui/island.js 的 checkCursor）。
 * 光靠 forward 不够：它用全局鼠标钩子把移动转给页面，前台是管理员权限的程序（不少游戏带反作弊就是）时
 * Windows 不给这个钩子发消息，页面收不到移动，胶囊看得见却点不着，点击全落到后面的游戏里。
 */
function watchCursor() {
  if (!layout || drag) return;
  const p = screen.getCursorScreenPoint();
  const b = layout.bounds;
  const [x, y] = [p.x - b.x, p.y - b.y];
  const inside = x >= 0 && y >= 0 && x < b.width && y < b.height;
  const now = inside ? `${x},${y},${passing}` : 'out';
  if (now === lastCursor) return;
  lastCursor = now;
  send('cursor', inside ? x : -1, inside ? y : -1, passing);
}

ipcMain.on('ready', () => {
  sent = '';
  applyLayout();
  push();
  sendSettings();
});
ipcMain.on('interactive', (_e, on) => win && !win.isDestroyed() && !drag && passThrough(!on));
ipcMain.on('peek', (_e, on) => setPeek(Boolean(on)));

// 拖动：界面在鼠标按住胶囊、挪了 10 像素以上时发 drag-start（胶囊中心在窗口里的位置和胶囊高度），
// 之后主进程每帧读鼠标位置挪窗口，松手时按 core/layout.mjs 决定停在哪、要不要贴边。
const underCursor = () => {
  const p = screen.getCursorScreenPoint();
  return { p, display: screen.getDisplayNearestPoint(p) };
};
ipcMain.on('drag-start', (_e, px, py, h) => {
  if (!win || win.isDestroyed() || drag || ![px, py, h].every(Number.isFinite)) return;
  const b = win.getBounds();
  const { p } = underCursor();
  drag = { offX: p.x - (b.x + px), offY: p.y - (b.y + py), h };
  peeking = false;
  passThrough(false);
  drag.timer = setInterval(() => {
    const { p, display } = underCursor();
    applyLayout(floatLayout(floatPosition(p.x - drag.offX, p.y - drag.offY, drag.h, display), display));
  }, 16);
});
function endDrag() {
  const ended = drag;
  clearInterval(ended?.timer);
  drag = null;
  return ended;
}
ipcMain.on('drag-end', () => {
  const ended = endDrag();
  if (!ended) return;
  const { p, display } = underCursor();
  moveTo(dropPosition(p, p.x - ended.offX, p.y - ended.offY, ended.h, display, screen.getAllDisplays(), { dock: settings.dock }));
});

// ---------- 快捷键：按一下打开灵动岛（有题就是答题卡），用键盘答 ----------
// 窗口平时不接键盘，只在按了快捷键以后接：答完、按 Esc、再按一次快捷键或者点了别的程序就交回去。

function registerHotkey() {
  if (hotkeyOk) return;
  try {
    hotkeyOk = globalShortcut.register(HOTKEY, () => send('hotkey'));
  } catch (e) {
    log(`快捷键 ${HOTKEY} 注册出错：${e.message}`);
  }
  if (!hotkeyOk) log(`快捷键 ${HOTKEY} 注册不上：被别的程序占用了`);
}

ipcMain.on('keyboard', (_e, on) => setKeyboard(Boolean(on)));

/**
 * 接键盘 / 交回键盘。按快捷键时这个程序有权把自己的窗口提到前台（Windows 给收到快捷键的程序这个权利）。
 * 交回：Electron 的 setFocusable(false) 在窗口显示着时会放开焦点，把前台交给层叠顺序里紧挨在它下面的那个窗口（藏窗口不行：
 * Electron 藏窗口时特意不激活别的窗口，前台还留在这里，实测）。岛平时置顶，下面挨着的是别的置顶窗口（任务栏、别的悬浮窗），
 * 所以先退出置顶：窗口落到普通窗口的最上面，紧挨着的就是刚才在用的那个程序；放开焦点后再置顶回去。
 * 点了别的程序（blur）以后前台已经不在这里，再放开焦点会去抢前台：这时藏着改好、不抢前台地显示回来。
 * setFocusable 还会顺带改"显示在任务栏"，改回不显示。
 */
function setKeyboard(on) {
  if (!win || win.isDestroyed() || on === keyboard) return;
  keyboard = on;
  const focusable = () => {
    win.setFocusable(on);
    win.setSkipTaskbar(true);
  };
  if (on) {
    focusable();
    win.focus();
  } else if (win.isFocused()) {
    win.setAlwaysOnTop(false);
    focusable();
    win.setAlwaysOnTop(true, 'screen-saver');
  } else {
    win.hide();
    focusable();
    win.showInactive();
  }
}

// ---------- 设置 ----------
// 设置页和托盘菜单改的是同一份东西，都走这里：存好、托盘勾选跟上、界面马上换。
// 开机自动打开、连接 Claude Code 不存进 settings.json，每次都读真实状态（快捷方式在不在、钩子装没装）。

const startupLink = () => path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Agent Island.lnk');

function save(change) {
  settings = { ...settings, ...change };
  writeJson(SETTINGS_FILE, settings);
}

function sendSettings() {
  if (!win) return;
  send('settings', {
    lang: lang(), // 实际在用的
    langSetting: settings.lang,
    theme: settings.theme,
    strings: STRINGS[lang()], // 界面要用的那一份文字
    dock: settings.dock,
    sound: !settings.muted,
    autostart: fs.existsSync(startupLink()),
    hooks: hooksInstalled(),
    hooksBusy: claudeHooks.busy,
    hooksFailed: claudeHooks.failed,
    codexSessions: settings.codexSessions,
    codexSeen: codex.seen(), // 没装命令行、开关关着也给出这个开关
    codexHook: { ...codexHookState(), busy: codexHook.busy, failed: codexHook.failed },
    hotkey: { keys: HOTKEY, ok: hotkeyOk },
    agents: agentList(),
    hidden: settings.hidden,
    showSwitch: SHOW_SWITCH,
    quotaVendors: Object.keys(QUOTA),
    version: VERSION,
    update: updater?.view() ?? null,
    ...agents.view(),
  });
}

const agents = createAgents({
  env: process.env,
  exists: fs.existsSync,
  readJson,
  findCommand: (part) => findCommand(part),
  run: (file, args) => runCli(file, args, { log }),
  apps: async () => (await Promise.all([installedApps(log), refreshPath(process.env, log)]))[0],
  openPath: (file) => shell.openPath(file),
  openWindow: (where, title, args, more) => openCliWindow(where, title, args, { ...more, log }),
  lang,
  latest: npmLatest,
  listed: agentList,
  codexPlan: () => state.quota.codex?.plan,
  t,
  log,
  onChange: sendSettings,
  onStatus(vendor, was, now) {
    if ((was === 'out' || was === 'missing') && now === 'in') refreshQuota(vendor, true); // 停着的额度马上接着查
    if (vendor === 'codex') syncCodexHook();
  },
  onSignedAgain: (vendor) => refreshQuota(vendor, true), // 可能换了账号：额度跟着换，不挂着上一个账号的
});

/** npm 上这个包的最新版本：只发包名，不带别的。 */
async function npmLatest(pkg) {
  try {
    const res = await fetch(`https://registry.npmjs.org/${pkg}/latest`, { signal: AbortSignal.timeout(10_000) });
    const version = res.ok ? (await res.json())?.version : null;
    return typeof version === 'string' ? version : null;
  } catch (e) {
    log(`问不到 ${pkg} 的最新版本：${e.message}`);
    return null;
  }
}

/** 智能体页列哪几家：用户加过、移出过就照设置里的；还没有就按现在查到的登录状态算。 */
function agentList() {
  if (settings.agents) return settings.agents;
  const used = Object.keys(VENDORS).filter((v) => state.quota[v] || [...state.dispatches.values()].some((d) => d.agent === v));
  return defaultAgents(agents.state, { codexOn: settings.codexSessions && codex.seen(), used });
}

/** 智能体页加进来 / 移出去：加进来就打开它的开关，移出去就关掉（Claude 装 / 卸钩子，Codex 拨会话开关，Gemini、Grok 显示 / 不显示）。 */
async function setAgent(vendor, on) {
  if (!PROVIDERS.some((p) => p.vendor === vendor)) return;
  // 名单第一次存下来之前先等登录查完：按查了一半的结果存，会漏掉已经登录的几家（比如 Codex），随后还把它的钩子当成移出了卸掉。
  if (!settings.agents && !agents.checkedAt()) await agents.checkAll();
  change(setListed(settings, agentList(), vendor, on));
  if (on) {
    refreshQuota(vendor, true);
    agents.added(vendor);
  }
  // Claude：移出总是卸（没有就不动文件，只装了一半的也清掉）；加回没装全才装。
  if (vendor === 'claude' && (!on || claudeHooks.busy || !hooksInstalled())) setHooks(on);
  sendSettings();
}

/** 改设置并跟上：Codex 接没接变了就从头读（关掉就不再显示，之前做完的不算新提醒），钩子跟着装 / 卸。 */
function change(next) {
  const at = Date.now(); // 先记下点开关的时刻，再写盘：写盘那几毫秒里做完的也算新的
  const was = codexOn(settings);
  save(next);
  if (codexOn(settings) !== was) {
    codex.restart(at);
    tick();
  }
  if (next.codexSessions !== undefined) syncCodexHook();
  push();
}

const SWITCH = {
  sound(on) {
    change({ muted: !on });
    refreshTray();
  },
  dock(on) {
    save({ dock: on });
    if (!on) moveTo(undockPosition(settings.position, currentDisplay())); // 缩在边上的就地展开
  },
  autostart(on) {
    try {
      if (on) shell.writeShortcutLink(startupLink(), 'create', { target: APP_EXE, args: INSTALLED ? '' : `"${HERE}"`, cwd: HERE, description: 'Agent Island', icon: ICON, iconIndex: 0 });
      else fs.rmSync(startupLink(), { force: true });
    } catch (e) {
      log(`改不了开机自动打开：${e.message}`);
    }
  },
  hooks: setHooks,
  codexSessions: (on) => change({ codexSessions: on }),
};
function setSetting(key, on) {
  const [kind, vendor] = String(key).split('.');
  if (Object.hasOwn(SWITCH, key)) SWITCH[key](on);
  else if (kind === 'agent') return setAgent(vendor, on);
  else if (kind === 'show' && SHOW_SWITCH.includes(vendor)) {
    const off = settings.hidden.filter((x) => x !== vendor);
    change({ hidden: on ? off : [...off, vendor] });
    if (on) refreshQuota(vendor, true);
  }
  sendSettings();
}

function openSettings() {
  registerHotkey(); // 上次被别的软件占着：打开设置时再试一次（那个软件关了就注册上了）
  sendSettings();
  if (Date.now() - agents.checkedAt() > 5 * MIN) agents.checkAll();
}

const AGENT_ACTS = {
  install: agents.install,
  howto: (vendor) => shell.openExternal(installUrl(PROVIDERS.find((p) => p.vendor === vendor), lang())),
  login: agents.login,
  open: agents.open,
  update: agents.update,
  logout: agents.logout,
  relogin: agents.relogin,
  // 详情页的刷新、某一行的"重试"只查那一家，额度也一起刷；右上角的刷新查全部。
  check(vendor) {
    if (!vendor) return agents.checkAll();
    refreshQuota(vendor, true);
    return agents.refresh(vendor);
  },
};
ipcMain.on('agent', (_e, what, vendor, shown) => {
  if (Object.hasOwn(AGENT_ACTS, what) && (vendor ? PROVIDERS.some((p) => p.vendor === vendor) : what === 'check')) AGENT_ACTS[what](vendor, String(shown ?? ''));
});
ipcMain.on('settings-open', openSettings);
ipcMain.on('setting', (_e, key, on) => setSetting(key, Boolean(on)));
ipcMain.on('set-lang', (_e, value) => {
  if (!LANG_CHOICES.includes(value)) return;
  log(`语言改成 ${value}（原来是 ${settings.lang}）`); // 改语言是少见的操作，记一笔：出了"怎么变成英文了"能查到
  save({ lang: value });
  refreshTray();
  sendSettings();
  push();
});
// 外观交给 nativeTheme：页面里的 prefers-color-scheme 跟着变，CSS 换一套颜色（ui/island.css 开头）。
ipcMain.on('set-theme', (_e, value) => {
  if (!THEME_CHOICES.includes(value)) return;
  save({ theme: value });
  nativeTheme.themeSource = value;
  sendSettings();
});
const resetPosition = () => moveTo({ ...DEFAULT_POSITION });
ipcMain.on('reset-position', resetPosition);
ipcMain.on('check-update', () => updater?.ask());
ipcMain.on('quit', () => exitWhenSettled());

function refreshTray() {
  tray?.setToolTip(t('app_name'));
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: t('tray_settings'),
        click() {
          setPeek(true); // 缩在边上就先滑出来
          send('open-settings');
        },
      },
      { type: 'separator' },
      { label: t('sound'), type: 'checkbox', checked: !settings.muted, click: (item) => setSetting('sound', item.checked) },
      { label: t('reset_pos'), click: resetPosition },
      { label: t('quit'), click: () => exitWhenSettled() },
    ]),
  );
}

// ---------- 更新（core/update.mjs）----------
// 只有用安装包装的才查：开起来 1 分钟后、之后每 30 分钟看一次。安装包下到灵动岛的数据目录里，那里 Codex 的沙箱写不进去，换不掉。

const updater = INSTALLED && PUBLIC_KEY ? createUpdater({
  version: VERSION,
  publicKey: PUBLIC_KEY,
  base: RELEASES,
  dir: path.join(DATA_DIR, 'update'),
  get: (url, signal) => net.fetch(url, { signal, cache: 'no-store' }), // 跟着系统代理走，Node 自己的 fetch 不跟
  calm,
  tried: readJson(UPDATE_FILE),
  setTried: (x) => (x ? writeJson(UPDATE_FILE, x) : fs.rmSync(UPDATE_FILE, { force: true })),
  launch: async (file) => {
    await launchInstaller(file);
    exitWhenSettled();
  },
  now: Date.now,
  log,
  onChange: sendSettings,
}) : null;

/**
 * 现在装不装得了。有扣着的批准、派出去的活（Codex 请 Gemini 用的就是灵动岛这个程序，换不了文件）、正接着键盘或在拖，都不装。
 * 不是用户点的还要真的闲着：重开那几秒收不到钩子，等你、做完了的提醒也留不过去。
 */
function calm(asked) {
  if (state.holds.size || keyboard || drag || [...state.dispatches.values()].some((d) => d.end == null)) return false;
  if (asked) return true;
  return passing && !['waits', 'stops', 'working', 'done'].some((k) => shown?.[k].length) && !agents.view().providers.some((p) => p.busy);
}

function startUpdates() {
  if (!updater) return;
  setTimeout(updater.check, MIN);
  setInterval(updater.check, CHECK_MS);
  setInterval(updater.step, 1000);
}

// ---------- Claude、Codex 的钩子 ----------
// 装 / 卸在子进程里跑：遇到文件被占用会同步等着重试，放在主进程里会卡住动画。

const hookQueue = (script, whose) =>
  latestOnly(
    (on) =>
      new Promise((resolve, reject) => {
        execFile(process.execPath, [path.join(HERE, 'core', script), on ? 'install' : 'uninstall'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 30_000 }, (err, _out, errOut) => {
          if (!err) return resolve();
          log(`改不了 ${whose} 的钩子：${errOut || err.message}`);
          reject(err);
        });
      }),
    sendSettings,
  );
const claudeHooks = hookQueue('hooks.mjs', 'Claude Code');
const codexHook = hookQueue('codexHooks.mjs', 'Codex');
let hooksKnown = null; // 还没确定过是 null（界面显示"读不到"，不乱报"未连接"）

/** 钩子装没装：文件不存在就是没装；文件在但读不了（被占用、正写到一半），沿用上次确定的结果。 */
function hooksInstalled() {
  try {
    hooksKnown = hasIslandHooks(JSON.parse(fs.readFileSync(CLAUDE_SETTINGS, 'utf8')));
  } catch (e) {
    if (e.code === 'ENOENT') hooksKnown = false;
  }
  return hooksKnown;
}

function setHooks(on) {
  claudeHooks.want(on);
  if (on) return;
  holds.drop('claude'); // 断开：扣着的马上放掉
  push();
}

/** 旧版装的 Claude 钩子（批准请求的超时还是 1 秒，岛上答不了）：装着的就重装成这一版。只装了一半的不动（界面上显示没接上）。 */
function syncClaudeHooks() {
  const s = readJson(CLAUDE_SETTINGS);
  if (hasIslandHooks(s) && !islandHooksCurrent(s)) setHooks(true);
}

/**
 * 等你批准的提醒跟着 Codex 那一行的开关走（用户定的：登录了 Codex 就该直接能用，不单独开、不用去 Codex 里信任）：
 * 开着、这台电脑用着 Codex，就把钩子装上并替用户信任；关着就卸掉。打开时、拨这个开关时、查到 Codex 登录时各对一次；
 * 已经和开关一致的不动（正在装 / 卸时读到的还是改之前的，照样排上）；用户在 Codex 里关掉了这条的，不再去装。
 */
function syncCodexHook() {
  const on = codexOn(settings);
  const h = codexHookState();
  if (on && (h.disabled || !(codex.seen() || agents.state('codex') === 'in'))) return;
  if (codexHook.busy || (on ? !h.installed || !h.trusted : h.installed)) codexHook.want(on);
}

/**
 * 退出（设置页、托盘、改了源码自己重开、换新版）一律走这里：Claude、Codex 的钩子还在装 / 卸（连排着的那次）就先藏起窗口等它做完。
 * 中途退了，名单和钩子就对不上（移出了还留着钩子，或加回了却没装），重开也不会补。
 */
function exitWhenSettled(relaunch = false) {
  if (win && !win.isDestroyed()) win.hide();
  if (claudeHooks.busy || codexHook.busy) return void setTimeout(exitWhenSettled, 100, relaunch);
  if (relaunch) {
    // 先放开"只能开一个"的锁再重开：不然新的那个起来时锁还在，它会直接退出，旧的也退了，就一个都没了。
    app.releaseSingleInstanceLock();
    app.relaunch();
  }
  app.exit(0);
}

/**
 * 以前建的开机快捷方式打开的是 electron.exe（安全软件、任务管理器里显示 "Electron"），更早的还没有图标：启动时换成 Agent Island.exe 和灵动岛的图标。
 * 用 electron.exe 跑着的不改（拉了新代码还没重跑 npm run setup 时，Agent Island.exe 可能还没有）。只改指向这一份灵动岛的：从别的目录开的测试版不能把日常用的快捷方式指到自己（之后会被删掉）身上。
 */
function refreshStartupLink() {
  const same = (a, b) => path.resolve(a || '') === path.resolve(b);
  try {
    if (!same(process.execPath, APP_EXE) || !fs.existsSync(startupLink())) return;
    const link = shell.readShortcutLink(startupLink());
    if (!same(link.cwd, HERE) || (same(link.target, APP_EXE) && same(link.icon, ICON))) return;
    if (!shell.writeShortcutLink(startupLink(), 'update', { target: APP_EXE, icon: ICON, iconIndex: 0 })) log('改不了开机快捷方式：写入没成功');
  } catch (e) {
    log(`改不了开机快捷方式：${e.message}`);
  }
}

/** 改了灵动岛自己的代码（比如合并了新版本）就自己重开，不用你手动重启。 */
function watchOwnSource() {
  const SOURCE = /\.(mjs|cjs|js|html|css|ico)$/;
  let timer = null;
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(exitWhenSettled, 1000, true);
  };
  // 重开的那一刻代码可能还在变（git 切分支再拉代码要好几秒），开始看之前改的就漏了，会停在半新不旧的代码上（踩过）：
  // 开始看之后扫一遍，有比这个进程还新的源码就再重开一次。
  const born = process.getCreationTime?.() ?? Date.now();
  const newer = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).some((e) => {
      const p = path.join(dir, e.name);
      if (['node_modules', 'dist'].includes(e.name) || e.name.startsWith('.')) return false;
      return e.isDirectory() ? newer(p) : SOURCE.test(e.name) && fs.statSync(p).mtimeMs > born;
    });
  try {
    fs.watch(HERE, { recursive: true }, (_ev, file) => file && !/^(node_modules|dist)\b/.test(file) && SOURCE.test(file) && again()); // dist：发版时做的安装包
    if (!newer(HERE)) return;
    log('启动时源码又变了，再重开一次');
    again();
  } catch (e) {
    log(`看不了源码变化：${e.message}`);
  }
}

/** 先写到旁边的临时文件再换过去：写到一半失败（比如磁盘满了），原来的文件还是完整的。 */
function writeJson(file, obj) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify(obj)}\n`);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    log(`存不下 ${path.basename(file)}：${e.message}`);
  }
}

function log(line) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {} // 日志写不进去就算了
}
