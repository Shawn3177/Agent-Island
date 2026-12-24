// 灵动岛的页面：主程序有变化时推来状态（view）、窗口摆法（layout）和设置（settings），这里画出来、处理鼠标和键盘。
// 胶囊、四层内容、面板和菜单是一直在的同一批元素（index.html），只改大小、显隐和里面的内容：元素不换，弹性过渡才接得上。
// 内容在 pages.js，就地更新在 patch.js，位置和小环的路线在 motion.js。点击在按下时就生效（不等松开）：内容随时会换，按下和松开之间可能已经不是同一个了。
import { barRect, CHASE_MS, chaseKeys, chasePhase, clamp, CLOSE_DELAY, CLOSE_MS, flightKeys, OPEN_MS, pillRect } from './motion.js';
import { patchChildren } from './patch.js';
import { accountOf, answerInner, avatarsInner, chaseInner, confirmKey, doneInner, flashInner, menuInner, PAGE_DEPTH, pageInner, pageKey, setStrings, T, twoStep, urgentInner, vendorName } from './pages.js';

const { on, send } = window.island;
const root = document.getElementById('island');
const el = Object.fromEntries(['pill', 'chase', 'small', 'avs', 'ptext', 'ptime', 'pnote', 'urgent', 'answer', 'done', 'panel', 'menu', 'dock', 'dmark'].map((id) => [id, document.getElementById(id)]));

const DRAG_PX = 10; // 按住胶囊挪过这么远才算拖
const HOVER_MS = 400;
const NOTICE_MS = 10_000; // 急事提醒展开多久后缩回小胶囊（鼠标停在上面不缩）
const DONE_FRESH_MS = 8000; // 刚做完的亮多久
const FLASH_MS = 1400; // 在岛上答完，绿着显示多久
const ANSWER_LEAVE_MS = 8000; // 鼠标离开答题卡多久后收起（读长计划、看一眼别的窗口再回来，卡片还在）
const CONFIRM_MS = 6000;
const SPIN_MS = 1200; // 转一圈

const CLOSED = { expanded: false, pinned: false, agent: null, page: null };
const PINNED = { expanded: true, pinned: true };
const ui = {
  view: null, settings: null,
  layout: { mode: 'float', edge: null, dir: 'down', pillX: 360, pillGap: 6, origin: null }, // 窗口摆法，见 core/layout.mjs
  // 面板：开着没有、固定没有、哪一页（pages.js 的 pageKey）、哪一家的记录 / 详情、详情从哪进来的（返回回到那里）、等第二下确认的是什么
  ...CLOSED, detail: null, detailFrom: 'agents', confirm: null,
  // 鼠标：在不在岛上、在不在贴边那一条上、窗口是不是让点击穿透、页面上一次自己收到鼠标事件的时间、主程序看到的位置、按着胶囊、拖着
  hover: false, dockHover: false, passing: true, pointerAt: -Infinity, cursor: null, press: null, dragging: false,
  peekSince: 0,
  // 每件急事、每件做完的第一次显示出来的时间；现在亮着的那件做完的；提醒、答题卡、"已答"有没有占着胶囊；上一次弹过的那件
  seen: new Map(), showingDone: null, urgentOpen: false, bounced: null, known: null,
  // 答题卡：打开着的 { id: 等你那一条的 id, q: 第几题, picks: 每题选了第几个, busy: 正在送 }、答到一半收起的、刚答完绿一下的
  answer: null, drafts: new Map(), flash: null, sending: false,
  menu: null, menuSwallow: false, // 右键菜单开着时是右键那一下的窗口坐标；点在菜单外面的那一下，它的 click 也不算
  keyboard: false, kbPanel: false, kbCard: undefined, // 窗口正接着键盘；面板是不是快捷键打开的；焦点落在哪张卡上
  shape: null, flight: null, // 上一次摆好的样子 { mode, pill, bar }；正在飞的小环 { vendors, rings }
};

// 同一个名字的计时只有一个，重排就是改时间。
const timers = new Map();
function cancel(name) {
  clearTimeout(timers.get(name));
  timers.delete(name);
}
function later(name, ms, fn) {
  cancel(name);
  timers.set(name, setTimeout(() => (timers.delete(name), fn()), ms));
}
const change = (more) => {
  Object.assign(ui, more);
  render();
};
const answerable = () => (ui.view?.waits ?? []).filter((w) => w.answer);
const runningVendors = () => ui.view?.avatars.filter((a) => a.running).map((a) => a.vendor) ?? [];

on('view', (view) => {
  playSounds(view);
  ui.view = view;
  const ids = new Set([...view.waits, ...view.stops, ...view.done].map((x) => x.id));
  for (const map of [ui.seen, ui.drafts]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
  render();
});
on('settings', (s) => {
  ui.settings = s;
  setStrings(s.strings);
  document.documentElement.lang = s.lang === 'en' ? 'en' : 'zh-CN';
  document.title = T('app_name');
  el.menu.setAttribute('aria-label', T('menu_label'));
  render();
});
on('layout', (layout) => {
  const { layout: before, shape: from } = ui;
  // 窗口挪了地方（主程序先挪窗口、再通知这里）：旧窗口里的位置换算到新窗口要加上这个差。
  const shift = before.origin ? { x: before.origin.x - layout.origin.x, y: before.origin.y - layout.origin.y } : { x: 0, y: 0 };
  // 飞到一半又反过来（刚缩回又碰到条、展开途中关掉贴边）：不再算新路线，小环原地淡掉，胶囊顺着过渡就地掉头。
  const interrupted = Boolean(ui.flight);
  if (interrupted) endFlight(shift);
  const docked = layout.mode === 'dock';
  ui.layout = layout;
  if (layout.mode === 'peek' && before.mode === 'dock') ui.peekSince = Date.now();
  if (docked) {
    cancel('hover');
    Object.assign(ui, CLOSED, { hover: false, menu: null });
    if (ui.answer) leaveAnswer(); // 缩回时鼠标就算离开了：答题卡照离开的规矩收，不然滑出来还开着、没人管
  }
  if (layout.mode !== before.mode) {
    ui.dockHover = false;
    // 收成进度条、从进度条变回来：位置也一起动过去；窗口挪了地方的，先把胶囊放回屏幕上原来的位置。
    if (before.mode === 'dock' || docked) {
      if (shift.x || shift.y) holdOnScreen(shift);
      root.classList.add('morph');
      later('morph', OPEN_MS + 200, () => root.classList.remove('morph'));
    }
  }
  // 进度条 ↔ 灵动岛：在跑的那几家，色块和头像的转圈之间飞一个小环接过去。
  const opening = before.mode === 'dock' && layout.mode === 'peek';
  const closing = before.mode !== 'dock' && docked && from?.mode === 'small';
  const flying = !interrupted && from && (opening || closing) && runningVendors().length > 0 && !ui.view.waits.length && !ui.view.stops.length;
  // 过渡的时长在样式算出来的那一刻就定了：先挂上 flying，内容层才按"等小环落到头像上再淡进来"走。
  el.pill.classList.toggle('flying', Boolean(flying));
  el.pill.classList.toggle('hold', Boolean(flying && closing));
  render();
  if (flying) startFlight(opening, { ...from, pill: { ...from.pill, l: from.pill.l + shift.x, t: from.pill.t + shift.y } });
  // 主程序摆完窗口一律先让点击穿透；鼠标其实还停在上面的话马上要回来，不然下一下点到后面的窗口。
  ui.passing = true;
  if (docked ? ui.dockHover : ui.hover) {
    ui.passing = false;
    send('interactive', true);
  }
});
// 托盘里点"设置…"：打开面板、固定住、直接进设置页。
on('open-settings', () => {
  openPage('settings');
  render();
});

// ---------- 鼠标在不在岛上 ----------

/**
 * 鼠标在不在接鼠标的那块上（不贴边时是岛，贴边时是挨边那一条）：接住点击还是放给后面的窗口，悬停展开、碰到条滑出也从这里起。
 * 两个来源都走这里：页面自己的每个鼠标事件按落在哪个元素上判断（不只看进出，接住时鼠标已经不在上面也能马上放开），
 * 和主程序看到的鼠标位置（前台是管理员权限的程序时，页面在穿透期间收不到鼠标移动）。
 */
function pointerOver(over) {
  if (over === ui.passing) {
    ui.passing = !over;
    send('interactive', over);
  }
  if (ui.layout.mode === 'dock') hoverDock(over);
  else hoverIsland(over);
}

const inMenu = (t) => t instanceof Node && el.menu.contains(t);
// 右键菜单开着时它也算在岛上：鼠标从胶囊移到菜单上不放开点击、不收起。
const overIsland = (t) => t instanceof Node && ((ui.layout.mode === 'dock' ? el.dock : root).contains(t) || (Boolean(ui.menu) && inMenu(t)));
for (const type of ['pointerover', 'pointermove', 'pointerdown', 'pointerup', 'pointerout']) {
  document.addEventListener(type, (e) => {
    ui.pointerAt = performance.now();
    if (ui.press || ui.dragging) return; // 按着胶囊、拖着走：鼠标被胶囊捉着，不在上面也不放
    if (type !== 'pointerout') pointerOver(overIsland(e.target));
    else if (!e.relatedTarget) pointerOver(false); // 出了窗口
  }, { capture: true, passive: true });
}

// 主程序看到的鼠标位置（窗口坐标，不在窗口里是 -1）和窗口现在是不是让点击穿透。
on('cursor', (x, y, passing) => {
  Object.assign(ui, { passing, cursor: { x, y } });
  checkCursor();
});

/**
 * 按主程序发来的位置判断一次。页面 0.2 秒内自己收到过鼠标事件就以页面的为准、先不判：主程序的位置最多晚 50 毫秒，
 * 拿旧位置一判断，刚离开又会被拉回来一下。等到 0.2 秒过了再按最后发来的位置补判，不然鼠标那时停住就再没人管了。
 */
function checkCursor() {
  cancel('cursor');
  if (!ui.cursor || ui.press || ui.dragging) return;
  const wait = ui.pointerAt + 200 - performance.now();
  if (wait > 0) return later('cursor', wait, checkCursor);
  const { x, y } = ui.cursor;
  pointerOver(overIsland(x < 0 ? null : document.elementFromPoint(x, y)));
}

/** 鼠标到了贴边那一条上停一下，灵动岛滑出来。 */
function hoverDock(over) {
  if (ui.dockHover === over) return;
  ui.dockHover = over;
  if (over) later('dock', 250, () => send('peek', true));
  else cancel('dock');
}

/** 鼠标到了岛上 / 离开了：悬停一会儿展开，离开一会儿收起（固定住的不收）。 */
function hoverIsland(over) {
  if (ui.hover === over) return;
  ui.hover = over;
  maybeUnpeek();
  cancel('hover');
  cancel('menu');
  // 鼠标离开岛和菜单一会儿菜单就收起（窗口别处让点击穿透，点在外面这里收不到）。
  if (!over && ui.menu) later('menu', HOVER_MS, () => closeMenu() && render());
  if (ui.answer) {
    cancel('answer');
    if (!over) leaveAnswer();
  } else if (!over) collapseLater();
  else if (!ui.expanded && !ui.menu) {
    // 按住拖着走的时候不展开：拖动开始时已经收了面板，这里不能再把它打开。
    later('hover', HOVER_MS, () => ui.dragging || ui.press || change({ expanded: true }));
  }
}

/** 鼠标不在岛上、面板没固定：过一会儿收起面板。 */
function collapseLater() {
  if (ui.expanded && !ui.pinned) later('hover', HOVER_MS, () => change(CLOSED));
}

/**
 * 滑出来以后：鼠标不在上面、没固定、也没有要你处理的事，就缩回边上。鼠标离开 0.6 秒后缩；刚滑出来的 1.8 秒内不缩，免得来回闪。
 * 面板开着时多等一会儿：面板 0.4 秒后开始收、收完回到胶囊里，胶囊再缩成进度条，不然面板半截悬在那里。
 */
function maybeUnpeek() {
  const stay = () => ui.layout.mode !== 'peek' || ui.hover || ui.pinned || ui.dragging || ui.urgentOpen || ui.menu || ui.keyboard;
  if (stay()) cancel('unpeek');
  else if (!timers.has('unpeek')) later('unpeek', Math.max(ui.expanded ? HOVER_MS + 380 : 600, ui.peekSince + 1800 - Date.now()), () => stay() || send('peek', false));
}

// ---------- 点击、拖动 ----------

root.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('[data-ans]')) return;
  const target = e.target.closest('[data-act]');
  // 点在空白处、名字、额度格子上：等着确认的也作废。
  if (!target) return void (cancelConfirm() && render());
  e.preventDefault();
  if (target !== el.pill) return act(target.dataset);
  // 胶囊本身：按住挪动就是拖，没挪动松开才算点（松手时生效）。
  ui.press = { x: e.screenX, y: e.screenY, id: e.pointerId, tap: { ...target.dataset } };
  el.pill.setPointerCapture(e.pointerId);
  el.pill.classList.add('pressed');
  later('pressed', 140, () => el.pill.classList.remove('pressed'));
});

// 读屏、语音访问"点"按钮时只发 click（没有 pointerdown），detail 是 0；鼠标点的已经在 pointerdown 里处理过，不重复。
root.addEventListener('click', (e) => {
  // 答题卡里的按钮（替你回答、批准）松开时还在同一个按钮上才算：按下时手滑、卡片刚好在这时弹出来，都点不中。
  const ans = e.target.closest('[data-ans]');
  const target = !ans && e.detail === 0 && e.target.closest('[data-act]');
  if (!ans && !target) return;
  e.preventDefault();
  if (ans) onAnswer(ans.dataset);
  else act(target.dataset);
});

el.pill.addEventListener('pointermove', (e) => {
  const p = ui.press;
  if (!p || p.id !== e.pointerId || ui.dragging || Math.hypot(e.screenX - p.x, e.screenY - p.y) < DRAG_PX) return;
  cancel('hover');
  change({ ...CLOSED, dragging: true });
  el.pill.classList.add('dragging');
  const r = el.pill.getBoundingClientRect();
  send('drag-start', r.left + r.width / 2, r.top + r.height / 2, r.height);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  el.pill.addEventListener(type, (e) => {
    const p = ui.press;
    if (!p || p.id !== e.pointerId) return;
    ui.press = null;
    if (ui.dragging) {
      ui.dragging = false;
      el.pill.classList.remove('dragging');
      send('drag-end');
    } else if (type === 'pointerup') act(p.tap);
  });
}

// 贴边时按一下那一条就滑出来；有能在岛上答的，直接打开答题卡。
el.dock.addEventListener('pointerdown', () => {
  send('peek', true);
  const [w] = answerable();
  if (!w) return;
  openAnswer(w.id);
  render();
});

/** 打开面板的一页并固定住（鼠标晃出去也不收起），顺便请主程序把设置、登录状态发新的来。 */
function openPage(page, more) {
  cancel('hover');
  Object.assign(ui, PINNED, { agent: null, page, ...more });
  send('settings-open');
}

const agentDo = (what) => ({ vendor }, p) => send('agent', what, vendor, accountOf(p));
const ACTS = {
  jump({ key }) {
    endKeyboard(false); // 键盘先交回去，再跳过去（Claude 自己会到前台）
    send('jump', key);
    Object.assign(ui, CLOSED);
  },
  answer: ({ key }) => openAnswer(key),
  dismiss: ({ key, what }) => send('dismiss', key, what),
  dismissAll: () => ui.view.done.forEach((d) => send('dismiss', d.key, 'done')),
  pin: () => Object.assign(ui, ui.pinned ? CLOSED : PINNED),
  collapse: () => Object.assign(ui, CLOSED),
  more: () => Object.assign(ui, CLOSED, PINNED),
  back: () => Object.assign(ui, { agent: null, page: null }),
  agent: ({ vendor }) => (ui.agent = vendor),
  page: ({ key }) => openPage(key),
  detail: ({ vendor, from }) => openPage('detail', { detail: vendor, detailFrom: from ?? 'agents' }),
  set: ({ key, what }) => send('setting', key, what !== 'on'),
  lang: ({ key }) => send('set-lang', key),
  theme: ({ key }) => send('set-theme', key),
  reloadSettings: () => send('settings-open'),
  resetPosition: () => send('reset-position'),
  checkUpdate: () => send('check-update'),
  quit: () => send('quit'),
  remove({ vendor }) {
    send('setting', `agent.${vendor}`, false);
    ui.page = 'agents';
  },
  ...Object.fromEntries(['check', 'login', 'open', 'install', 'howto', 'update', 'logout', 'relogin'].map((what) => [what, agentDo(what)])),
};

function act(d) {
  const p = ui.settings.providers.find((x) => x.vendor === d.vendor);
  // 点两下的：第一下变成红底的确认，一会儿内再点才做（按下就生效的面板，手一抖不能就退了）。
  const key = twoStep(d.act, p) ? confirmKey(d.act, p) : null;
  if (key && ui.confirm !== key) {
    ui.confirm = key;
    later('confirm', CONFIRM_MS, () => change({ confirm: null }));
  } else {
    cancelConfirm();
    ACTS[d.act]?.(d, p);
  }
  cancel('hover');
  // 读屏、语音访问在鼠标已经离开时点的（比如菜单里的开关）：收起面板的计时被取消了，重新排上，不然悬停开的面板一直开着。
  if (!ui.hover && !ui.answer) collapseLater();
  render();
}

/** 等着第二下确认的作废（点了别的、点了空白处）。 */
function cancelConfirm() {
  const was = ui.confirm;
  ui.confirm = null;
  cancel('confirm');
  return Boolean(was);
}

// ---------- 右键菜单 ----------
// 右键灵动岛（胶囊或面板）在鼠标那里出菜单。点菜单外面只是收起菜单（那一下不算点到别的东西），鼠标离开一会儿也收起；
// 点开关菜单留着看它切过去，点别的做完就收起。窗口平时不接键盘，所以没有 Esc。
root.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (ui.layout.mode === 'dock' || ui.press || ui.dragging) return;
  cancel('hover');
  cancel('menu');
  cancelConfirm();
  // 右键胶囊时，悬停展开着的面板先收起，菜单不压在面板上；固定住的、或者就是在面板上右键的，面板留着。
  if (!ui.pinned && !el.panel.contains(e.target)) Object.assign(ui, CLOSED);
  change({ menu: { x: e.clientX, y: e.clientY } });
  send('settings-open'); // "智能体…"后面的色点按登录状态画
});
el.menu.addEventListener('contextmenu', (e) => e.preventDefault());

function closeMenu() {
  const was = ui.menu;
  ui.menu = null;
  cancel('menu');
  return Boolean(was);
}

document.addEventListener('pointerdown', (e) => {
  ui.menuSwallow = false;
  if (!ui.menu || inMenu(e.target)) return;
  closeMenu();
  render();
  // 左键点在外面：只收菜单，不顺手点到胶囊、答题卡上的东西（右键是换个地方再出菜单，照常往下走）。
  if (e.button !== 0) return;
  ui.menuSwallow = true;
  e.preventDefault();
  e.stopPropagation();
}, { capture: true });
document.addEventListener('click', (e) => {
  // 鼠标点的：收菜单那一下的 click 也吞掉。读屏、语音访问只发 click：菜单开着时点到外面，同样只收菜单。
  const outside = e.detail === 0 && ui.menu && !inMenu(e.target);
  const swallow = outside || (ui.menuSwallow && e.detail > 0);
  ui.menuSwallow = false;
  if (outside && closeMenu()) render();
  if (!swallow) return;
  e.preventDefault();
  e.stopPropagation();
}, { capture: true });
for (const type of ['pointerdown', 'click']) {
  el.menu.addEventListener(type, (e) => {
    const t = (type === 'click' ? e.detail === 0 : e.button === 0) && e.target.closest('[data-act]');
    if (type === 'pointerdown' && e.button === 0) e.preventDefault();
    if (!t) return;
    if (t.getAttribute('role') !== 'menuitemcheckbox') closeMenu();
    act(t.dataset);
  });
}

// ---------- 快捷键和键盘答题 ----------
// 按一下：有能在岛上答的就打开答题卡（正开着的那张优先），没有就打开面板；贴边缩着的先滑出来。窗口这时才接键盘。
// 接着键盘时：数字键选第几个选项，退格或左方向键回上一题，Tab 在按钮之间走、回车或空格按下，Esc 收起并把键盘交回去。
// 答完最后一件、再按一次快捷键、跳到会话、点了别的程序（主程序发 keyboard-off）也交回去。
const kbClosePanel = () => {
  if (ui.kbPanel) Object.assign(ui, CLOSED);
  ui.kbPanel = false;
};
on('hotkey', () => {
  if (ui.keyboard) {
    const w = !cardOpen() && answerable()[0];
    if (!w) return endKeyboard(true);
    kbClosePanel();
    openAnswer(w.id);
    return render();
  }
  if (ui.press || ui.dragging || !ui.view) return;
  closeMenu();
  cancelConfirm();
  cancel('hover');
  ui.keyboard = true;
  const list = answerable();
  const w = list.find((x) => x.id === ui.answer?.id) ?? list[0];
  ui.kbPanel = !w && !ui.expanded;
  if (w) openAnswer(w.id);
  else Object.assign(ui, ui.expanded ? null : CLOSED, PINNED);
  if (ui.layout.mode === 'dock') send('peek', true);
  send('keyboard', true);
  render();
});
on('keyboard-off', () => {
  if (!ui.keyboard) return;
  Object.assign(ui, { keyboard: false, kbCard: undefined });
  kbClosePanel();
  if (ui.answer && !ui.hover) leaveAnswer(); // 答题卡留着，照鼠标离开的规矩过一会儿收起
  render();
});

/** 交回键盘。close：顺便收起快捷键打开的东西（Esc、再按一次快捷键）；答完、跳走时不用（已经收了）。 */
function endKeyboard(close) {
  if (!ui.keyboard) return;
  Object.assign(ui, { keyboard: false, kbCard: undefined });
  if (close) {
    closeAnswer();
    kbClosePanel();
  }
  ui.kbPanel = false;
  send('keyboard', false);
  render();
}

const cardOpen = () => el.answer.classList.contains('on');
/** 接着键盘、岛上却什么都没开着。正在发答案、闪"已答"的时候不算：马上要接着下一件。 */
const keyboardIdle = () => ui.keyboard && !ui.answer && !ui.expanded && !ui.menu && !ui.flash && !ui.sending;

/** 接着键盘时焦点落在岛上该在的地方：选择题的第一个选项；批准和计划落在命令、计划框上（方向键能滚，按 Tab 才到按钮）；面板里第一个能点的。焦点已经在岛上的不动。 */
function focusFirst() {
  if (!ui.keyboard || ui.layout.mode === 'dock') return;
  // 换了一张卡（另一件事）：焦点重新落。按钮是原地复用的，不重落的话焦点会停在上一张的"允许"上，一按回车批的是这一张。
  const card = cardOpen() ? ui.answer.id : null;
  const moved = card !== ui.kbCard;
  ui.kbCard = card;
  const a = document.activeElement;
  if (!moved && a !== document.body && (root.contains(a) || inMenu(a))) return;
  const target = card ? (el.answer.querySelector('[data-ans="pick"], .aplan, .acode') ?? el.answer) : ui.expanded && el.panel.querySelector('button:not([aria-disabled]), [tabindex="0"]');
  if (target) target.focus({ preventScroll: true });
}

document.addEventListener('keydown', (e) => {
  if (!ui.keyboard) return;
  // 长按产生的重复按键不算（Tab、方向键除外）：按住 1 不会把后面几题一起答掉，按住回车不会把"点两下才生效"的一次点完。
  if (e.repeat && e.key !== 'Tab' && !e.key.startsWith('Arrow')) return e.preventDefault();
  if (e.key === 'Escape') {
    e.preventDefault();
    if (closeMenu()) render();
    else endKeyboard(true);
  } else if (!e.ctrlKey && !e.altKey && !e.metaKey && (answerKey(e.key) || rowKey(e.key))) e.preventDefault();
});

/** 选择题里的按键：处理了返回真。 */
function answerKey(key) {
  const st = ui.answer;
  const q = st && !st.busy && cardOpen() && answerable().find((x) => x.id === st.id)?.answer.form?.[st.q];
  if (!q) return false;
  const picks = [...el.answer.querySelectorAll('[data-ans="pick"]')];
  if (/^[1-9]$/.test(key)) {
    if (!picks[key - 1]) return false;
    onAnswer(picks[key - 1].dataset);
    // 多选：勾完焦点停在"提交 / 下一题"上，按回车就交（不会把第一个又取消掉）。
    if (q.multi) el.answer.querySelector('[data-ans="multi"]').focus({ preventScroll: true });
    return true;
  }
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const i = picks.indexOf(document.activeElement);
    picks[i < 0 ? 0 : (i + (key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length].focus(); // 走到滚出去的那个，列表跟着滚
    return true;
  }
  if ((key !== 'Backspace' && key !== 'ArrowLeft') || !st.q) return false;
  onAnswer({ ans: 'prev' });
  return true;
}

/** 能点的行（不是按钮）按回车、空格也算点一下；按钮自己会。 */
function rowKey(key) {
  const a = document.activeElement;
  if ((key !== 'Enter' && key !== ' ') || a.tagName === 'BUTTON' || !a.matches('[data-act], [data-ans]')) return false;
  a.click();
  return true;
}

// ---------- 答题卡 ----------

/** 打开答题卡：答到一半收起过的接着答。面板收起（卡片就是这时候的内容）。 */
function openAnswer(id) {
  if (ui.answer?.id !== id) {
    closeAnswer();
    ui.answer = ui.drafts.get(id) ?? { id, q: 0, picks: [], busy: false };
  }
  Object.assign(ui, CLOSED);
  cancel('answer');
  if (!ui.hover) leaveAnswer();
}

function closeAnswer() {
  cancel('answer');
  if (ui.answer && !ui.answer.busy) ui.drafts.set(ui.answer.id, ui.answer);
  ui.answer = null;
}

/** 鼠标不在答题卡上：过一会儿收起（回来了就不收）。 */
function leaveAnswer() {
  later('answer', ANSWER_LEAVE_MS, () => {
    if (ui.hover || ui.answer?.busy || ui.keyboard) return;
    closeAnswer();
    render();
  });
}

/** 下一件能在岛上答的：排在这一件后面的那件，到头了从第一件接着（这一件已经答掉了就是第一件）。 */
function nextAnswerable(current) {
  const list = answerable();
  const n = list[(list.findIndex((x) => x.id === current) + 1) % list.length];
  return n && n.id !== current ? n : null;
}

/** 答题卡里点了一个按钮（松手时）。 */
function onAnswer({ ans, i }) {
  const st = ui.answer;
  const w = st && answerable().find((x) => x.id === st.id);
  if (!w || st.busy) return;
  const { form, plan } = w.answer;
  if (ans === 'next') {
    const n = nextAnswerable(w.id);
    if (n) openAnswer(n.id);
  } else if (ans === 'out') {
    endKeyboard(false); // 键盘先交回去，再跳到 Claude / Codex（它自己会到前台）
    send('answer-elsewhere', w.answer.id, w.key);
    ui.drafts.delete(w.id);
    ui.answer = null;
  } else if (ans === 'allow' || ans === 'deny') {
    sendAnswer(w, { allow: ans === 'allow' }, T(plan == null ? ans : ans === 'allow' ? 'plan_ok' : 'plan_no'));
  } else if (ans === 'prev') st.q = Math.max(0, st.q - 1);
  else {
    const n = Number(i);
    const { multi } = form[st.q];
    const had = st.picks[st.q] ?? [];
    if (ans === 'pick') st.picks[st.q] = !multi ? [n] : had.includes(n) ? had.filter((x) => x !== n) : [...had, n].sort((a, b) => a - b);
    // 单选点一下、多选点提交，这题就答好了：还有下一题就翻过去，最后一题就送出去。
    if (ans === 'multi' || !multi) {
      if (st.q + 1 < form.length) st.q += 1;
      else {
        const picks = form.map((_, j) => st.picks[j] ?? []);
        sendAnswer(w, { picks }, form.map((q, j) => picks[j].map((x) => q.options[x].label).join(T('list_sep'))).join(' / '));
      }
    }
  }
  render();
}

/** 送到主程序（它照原题拼好回复交给 Claude / Codex）。送到了绿一下，接着打开下一件能答的；没送到（已经在别处答了）就收起。 */
async function sendAnswer(w, choice, label) {
  ui.answer.busy = true;
  ui.sending = true;
  const ok = await window.island.answer(w.answer.id, choice).catch(() => false);
  ui.sending = false;
  ui.drafts.delete(w.id);
  ui.answer = null;
  const kb = ui.keyboard;
  // 用键盘答的：没有下一件就马上把键盘交回去（"已答"照样闪一下），不吞掉接下来打的字。
  if (!ok || !nextAnswerable(w.id)) endKeyboard(false);
  if (ok) {
    ui.flash = { who: vendorName(w.vendor), title: w.title, label };
    later('flash', FLASH_MS, () => {
      ui.flash = null;
      const n = nextAnswerable(w.id);
      if (n && !ui.answer && (!kb || ui.keyboard)) openAnswer(n.id); // 闪的时候自己点开了别的一件、或者用键盘答又按了 Esc 的，就不替他打开
      render();
    });
  }
  render();
}

// ---------- 画 ----------

/** 刚做完的那一件亮 8 秒；鼠标停在上面就一直亮着，移开后再留 2 秒。 */
function freshDone(d, now) {
  if (!d) return null;
  if (!ui.seen.has(d.id)) ui.seen.set(d.id, now);
  if (ui.hover && ui.showingDone === d.id) ui.seen.set(d.id, now - DONE_FRESH_MS + 2000);
  return now - ui.seen.get(d.id) < DONE_FRESH_MS ? d : null;
}

function render() {
  const { view: v, settings: s, layout: L } = ui;
  // 等收到当前语言的文字、而且状态也是同一种语言再画：免得一打开先闪一下代号，切换语言时闪一帧半中半英。
  if (!v || !s || v.lang !== s.lang) return;
  const now = Date.now();
  const docked = L.mode === 'dock';
  const win = { w: window.innerWidth, h: window.innerHeight };
  const room = L.room ?? { top: 0, bottom: win.h }; // 窗口哪一段在屏幕可用区域里
  Object.assign(document.body.dataset, { mode: L.mode, edge: L.edge ?? '', dir: L.dir });

  // 急事提醒：新来的展开 10 秒（鼠标停在上面、面板开着就一直展开），之后缩回小胶囊，后面留一句"几件等你"，点它接着处理。
  // 贴边缩着的时候不算这 10 秒，滑出来才开始算。
  const urgent = [...v.waits.map((x) => ({ ...x, type: 'wait' })), ...v.stops.map((x) => ({ ...x, type: 'stop' }))];
  const notice = urgent.filter((x) => now - (ui.seen.get(x.id) ?? now) < NOTICE_MS).sort((a, b) => b.since - a.since)[0];
  if (notice && !docked) {
    for (const x of urgent) if (!ui.seen.has(x.id)) ui.seen.set(x.id, now);
    if (ui.hover || ui.expanded) ui.seen.set(notice.id, Math.max(ui.seen.get(notice.id), now - NOTICE_MS + 2000));
  }
  const card = ui.answer && answerable().find((w) => w.id === ui.answer.id);
  if (!card) closeAnswer(); // 在 Claude 里答了、跑完了：卡片收起
  ui.urgentOpen = Boolean(notice || card || ui.flash);
  el.dock.classList.toggle('alert', urgent.length > 0); // 贴边缩着时有事等你、停住了：条的一头多一小截
  if (!docked) maybeUnpeek(); // 提醒到点缩回去了：贴边的这时就可以缩回边上
  root.classList.toggle('kb', ui.keyboard);
  // 计划、命令框能长多高：可用区域里放得下整张卡片（上下留出标题、问题和按钮），最多 400。
  root.style.setProperty('--abox', `${clamp(room.bottom - room.top - 300, 120, 400)}px`);

  // 胶囊里现在是哪一层、点它做什么：能在岛上答的打开答题卡，能跳的跳过去，都不行就打开面板。
  fill('chase', L.edge ? chaseInner(runningVendors()) : '');
  const tapFor = (x) => (x?.answer ? { act: 'answer', key: x.id } : x?.jumpable ? { act: 'jump', key: x.key } : { act: 'pin' });
  // 缩着的时候不算"刚做完"那 8 秒：人看不见，滑出来时才开始算。
  const fresh = ui.flash || card || notice || docked ? null : freshDone(v.done[0], now);
  ui.showingDone = fresh?.id;
  let [mode, state, tap] = ['small', v.small.type === 'idle' ? 'idle' : '', tapFor(answerable()[0] ?? urgent[0])];
  if (ui.flash) {
    [mode, state, tap] = ['done', 'done', tapFor()];
    fill('done', flashInner(ui.flash));
  } else if (card) {
    [mode, state, tap] = ['answer', 'wait', {}]; // 卡片上空白的地方点了不做事
    fill('answer', answerInner(card, ui.answer, answerable().length - 1));
  } else if (notice) {
    [mode, state, tap] = ['urgent', notice.type, tapFor(notice)];
    fill('urgent', urgentInner(notice, urgent.length - 1, urgent.some((x) => x.type === 'stop' && x.id !== notice.id)));
  } else if (fresh) {
    [mode, state, tap] = ['done', 'done', tapFor(fresh)];
    fill('done', doneInner(fresh));
  } else {
    // 缩着的时候也照样填好：滑出来那一下就知道胶囊多宽、头像在哪。
    fill('avs', avatarsInner(v.avatars, state === 'idle'));
    el.ptext.textContent = v.small.text;
    el.ptext.classList.toggle('ok', v.small.type === 'doneSummary');
    el.ptime.textContent = v.small.time ?? '';
    el.pnote.textContent = v.small.note;
  }
  for (const k of ['small', 'urgent', 'answer', 'done']) {
    el[k].classList.toggle('on', !docked && k === mode);
    el[k].inert = docked || k !== mode; // 藏起来的层里的按钮不能被点到、也不让读屏读到
  }
  root.inert = docked;
  if (docked) closeMenu();
  renderMenu(v, s, win, room);

  const height = mode === 'small' ? (state === 'idle' ? 30 : 40) : mode === 'answer' ? el.answer.offsetHeight : 60;
  const width = mode === 'small' ? el.small.scrollWidth : 540;
  const pill = pillRect(L, win, width, height);
  const bar = L.edge ? barRect(L, win, !runningVendors().length) : null;
  ui.shape = { mode, pill, bar };
  place(docked ? bar : pill, win, docked ? bar.radius : mode === 'answer' ? '24px' : `${height / 2}px`);
  el.pill.dataset.state = !docked ? state : bar.stub ? 'stub' : 'bar'; // 缩着时在跑的底色是条的颜色，都闲着是一小截灰
  el.pill.dataset.act = tap.act ?? '';
  if (!tap.act) delete el.pill.dataset.act;
  el.pill.dataset.key = tap.key ?? '';
  // 飞行途中有一家停了（它的转圈、色块没了），或者内容换成了没有头像的那一层：小环没处落，原地淡掉。
  if (ui.flight && ((!docked && mode !== 'small') || ui.flight.vendors.some((x) => !runningVendors().includes(x)))) endFlight();
  if (bar) placeDock(L, bar, win);
  // 新来一件等你 / 停住了：贴着边的自己滑出来；胶囊变大以后轻轻一弹。
  if (docked && notice) send('peek', true);
  if (mode === 'urgent' && !docked && ui.bounced !== notice.id) {
    ui.bounced = notice.id;
    el.pill.classList.remove('bounce');
    void el.pill.offsetWidth;
    el.pill.classList.add('bounce');
  }
  renderPanel(v, s, now, pill, win, room);
  focusFirst();
  // 接着键盘时岛上什么都没开着了（卡片在别处答掉、面板被收起、拖走了）：键盘交回去，不吞掉用户接着打的字。
  if (!docked && keyboardIdle()) queueMicrotask(() => keyboardIdle() && endKeyboard(false));
  animate(docked ? [el.chase] : ui.expanded ? [el[mode], el.panel] : [el[mode]]);
  // 主程序没有变化就不推：提醒、刚做完到点了，"几分钟前检查"要往前走，自己排一次。
  const due = [notice && !docked && ui.seen.get(notice.id) + NOTICE_MS, fresh && ui.seen.get(fresh.id) + DONE_FRESH_MS, ui.expanded && ui.page && now + 10_000].filter(Boolean);
  if (due.length) later('wake', Math.max(0, Math.min(...due) - now) + 1, render);
  else cancel('wake');
}
// 弹完把类去掉，免得它的 animation 一直压着按下、拖动时的缩放。
el.pill.addEventListener('animationend', (e) => e.target === el.pill && el.pill.classList.remove('bounce'));

/** 面板对着胶囊，但整块要在窗口里（贴边滑出、靠屏幕两侧时往里收）；只长到屏幕可用区域里，再长就在面板里面滚动。 */
function renderPanel(v, s, now, pill, win, room) {
  const up = ui.layout.dir === 'up';
  const open = ui.expanded && ui.layout.mode !== 'dock';
  const [panel, center] = [el.panel, pill.l + pill.w / 2];
  const avail = up ? pill.t - room.top : room.bottom - pill.t - pill.h;
  const gap = `${pill.h + 8}px`;
  Object.assign(panel.style, { marginLeft: `${clamp(center, 286, win.w - 286) - center - 280}px`, top: up ? 'auto' : gap, bottom: up ? gap : 'auto', maxHeight: `${clamp(avail - 20, 160, 780)}px` });
  const page = open ? pageKey(v, s, ui) : null;
  if (open) {
    // 开着的面板里换页：先量旧页多高，填好新页再从旧高度过渡过去，新内容按往里走 / 往回走的方向滑进来。
    const from = shown.page && shown.page !== page ? panel.offsetHeight : null;
    fill('panel', pageInner(page, v, s, ui, now));
    if (from != null) turnPage(from, PAGE_DEPTH[page] < PAGE_DEPTH[shown.page] ? 'back' : 'fwd');
    else if (timers.has('turn')) retargetTurn();
    placePicks();
  } else endTurn(); // 收起后再打开不算换页（面板有自己的展开动画）；换页途中收起，换页的高度和滑入一并作废
  shown.page = page;
  panel.classList.toggle('open', open);
  panel.inert = !open;
}

/** 新页的内容从 dir 那边滑进来、淡入，高度从旧页过渡过去（auto 不能直接过渡：先量好新高度，从旧高度改过去，完了放回 auto）。新页从顶上看起。 */
function turnPage(from, dir) {
  endTurn();
  const p = el.panel;
  p.scrollTop = 0;
  const to = p.offsetHeight;
  p.style.height = `${from}px`;
  void p.offsetHeight; // 先把旧高度定下来，下一句改高度才有过渡；也让上一页没播完的滑入从头再播
  p.classList.add('sizing', `turn-${dir}`);
  p.style.height = `${to}px`;
  later('turn', 480, endTurn);
}

/** 换页途中同一页的内容又变了：不打断过渡，把高度的目标改成现在内容的高度（放回 auto 再量，过渡会断成一跳）。 */
function retargetTurn() {
  const p = el.panel;
  const last = p.lastElementChild;
  const to = Math.min(last.offsetTop + last.offsetHeight + parseFloat(getComputedStyle(p).paddingBottom), parseFloat(p.style.maxHeight));
  if (Math.abs(to - parseFloat(p.style.height)) > 1) p.style.height = `${to}px`;
}

function endTurn() {
  cancel('turn');
  el.panel.classList.remove('sizing', 'turn-fwd', 'turn-back');
  el.panel.style.height = '';
}

/**
 * 三选一（语言、外观）选中的那块底色是 .picks 的 ::before，换选项时滑过去：按选中按钮量好位置和宽度放进 --x、--w。
 * 第一次放好以后才打开过渡（--live），一进页面不会从最左边滑过来。
 */
function placePicks() {
  for (const g of el.panel.querySelectorAll('.picks')) {
    const on = g.querySelector('button.on');
    const first = !g.style.getPropertyValue('--w');
    g.style.setProperty('--x', `${on.offsetLeft}px`);
    g.style.setProperty('--w', `${on.offsetWidth}px`);
    if (first) void g.offsetWidth;
    g.style.setProperty('--live', '1');
  }
}

/** 菜单摆在右键那一下的位置：往下开（岛在下半屏时往上开），整块留在窗口和屏幕可用区域里；屏幕矮放不下时限高、里面滚。收起时留在原地淡出。 */
function renderMenu(v, s, win, room) {
  if (ui.menu) {
    fill('menu', menuInner(v, s, ui.expanded));
    const up = ui.layout.dir === 'up';
    const m = el.menu;
    m.style.maxHeight = `${Math.max(120, room.bottom - room.top - 16)}px`;
    const top = up ? ui.menu.y - m.offsetHeight : ui.menu.y;
    Object.assign(m.style, { left: `${clamp(ui.menu.x, 8, win.w - 8 - m.offsetWidth)}px`, top: `${clamp(top, room.top + 8, room.bottom - 8 - m.offsetHeight)}px`, transformOrigin: up ? '0 100%' : '0 0' });
  }
  el.menu.classList.toggle('open', Boolean(ui.menu));
  el.menu.inert = !ui.menu;
}

// ---------- 往页面里填内容：一律就地更新（patch.js） ----------

const shown = { page: null };
function fill(part, html) {
  if (shown[part] === html) return;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  patchChildren(el[part], tpl.content);
  shown[part] = html;
  // 页面的安全策略不认写在标签里的 style，额度环画多长只能用代码设；元素不换，长短变化照样有过渡。
  for (const arc of el[part].querySelectorAll('[data-arc]')) arc.style.strokeDasharray = `${arc.dataset.arc} 100`;
}

// ---------- 转圈、追着跑的色块 ----------
// 转到几度、跑到哪只看现在几点（起点都从页面打开那一刻算）：元素什么时候放进来、有没有换过，看着都是接着在转。
// 交给浏览器按每秒 60 步走，不跟着高刷新率的屏幕多画；只动看得见的，看不见的停在原地。

const steps = (ms) => ({ duration: ms, iterations: Infinity, easing: `steps(${(ms * 60) / 1000})` });
const motions = new WeakMap(); // 元素 → 它的动画
let moving = new Set();
function motionOf(n) {
  const axis = !n.dataset.v ? '' : ui.layout.edge === 'top' ? 'X' : 'Y'; // 色块横着跑还是竖着跑；转圈的是空的
  const had = motions.get(n);
  if (had?.axis === axis) return had;
  had?.cancel();
  const a = axis ? n.animate(chaseKeys(axis), steps(CHASE_MS)) : n.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], steps(SPIN_MS));
  motions.set(n, Object.assign(a, { axis }));
  return a;
}
function animate(places) {
  const now = new Set(places.flatMap((p) => [...p.querySelectorAll('.spin, .seg')]));
  for (const n of moving) if (!now.has(n)) motions.get(n).pause();
  for (const n of now) {
    const a = motionOf(n);
    const from = n.dataset.v ? -chasePhase(n.dataset.v, 0) * CHASE_MS : 0;
    if (a.playState !== 'running' || a.startTime !== from) a.startTime = from;
  }
  moving = now;
}

// ---------- 进度条 ↔ 灵动岛：同一块东西变过去 ----------
// 胶囊（#island）横向按中心摆（translateX(-50%)），纵向往下开时贴上沿、往上开时贴下沿。

function place(r, win, radius) {
  const up = ui.layout.dir === 'up';
  Object.assign(root.style, { left: `${r.l + r.w / 2}px`, top: up ? 'auto' : `${r.t}px`, bottom: up ? `${win.h - r.t - r.h}px` : 'auto' });
  if (radius) Object.assign(el.pill.style, { width: `${r.w}px`, height: `${r.h}px`, borderRadius: radius });
}

/** 贴边时接鼠标的那一条顺着进度条、比它长一些宽一些；有事等你的那一小截接在条的一头，隔 4 像素。 */
function placeDock({ edge, bar: at }, bar, win) {
  const top = edge === 'top';
  const near = edge === 'right' ? win.w - 18 : 0;
  Object.assign(el.dock.style, top ? { left: `${at.x - 60}px`, top: '0px', width: '120px', height: '18px' } : { left: `${near}px`, top: `${at.y - 60}px`, width: '18px', height: '120px' });
  el.dmark.style.borderRadius = bar.radius;
  Object.assign(el.dmark.style, top ? { left: `${64 + bar.w / 2}px`, top: '0px', width: '10px', height: `${bar.h}px` } : { left: near ? `${18 - bar.w}px` : '0px', top: `${64 + bar.h / 2}px`, width: `${bar.w}px`, height: '10px' });
}

/** 窗口挪了地方：先不带过渡把胶囊摆回它在屏幕上原来的位置，接下来 render() 带过渡把它动到新的样子。 */
function holdOnScreen(shift) {
  const r = el.pill.getBoundingClientRect();
  root.classList.add('jump');
  place({ l: r.left + shift.x, t: r.top + shift.y, w: r.width, h: r.height }, { h: window.innerHeight });
  void root.offsetWidth;
  root.classList.remove('jump');
}

/** 色块 ↔ 头像转圈：在跑的每家一个小环飞过去（路线在 motion.js 的 flightKeys）。from 是缩回前的样子。 */
function startFlight(open, from) {
  const { shape, layout } = ui;
  const start = performance.now();
  const total = open ? OPEN_MS : CLOSE_DELAY + CLOSE_MS;
  const rings = [];
  for (const seg of (open ? shape : from).mode === 'small' ? el.chase.children : []) {
    const vendor = seg.dataset.v;
    const av = el.small.querySelector(`.av.run[data-k="a-${vendor}"]`);
    if (!av) continue;
    const colors = [getComputedStyle(seg).backgroundColor, getComputedStyle(av).color];
    const ring = document.createElement('span');
    ring.className = 'fly';
    ring.dataset.v = vendor;
    el.pill.append(ring);
    ring.animate(flightKeys({
      open,
      from: open ? shape.bar : from.pill,
      to: open ? shape.pill : shape.bar,
      bar: shape.bar,
      along: layout.edge === 'top',
      ringX: av.offsetLeft + av.offsetWidth / 2 - el.small.offsetWidth / 2, // 头像中心离胶囊中心多远（内容层在胶囊里居中）
      phase: (t) => chasePhase(vendor, start + t),
      colors: open ? colors : colors.reverse(),
    }), { duration: total, fill: 'both' });
    rings.push(ring);
  }
  if (!rings.length) return el.pill.classList.remove('flying', 'hold');
  ui.flight = { vendors: rings.map((r) => r.dataset.v), rings };
  // 缩回：小环快落地时让条上的色块先露出来，和小环叠在同一个位置，再让小环淡掉。
  if (!open) later('land', total * 0.9, () => el.pill.classList.remove('hold'));
  later('flight', total + 30, endFlight);
}

/**
 * 飞完了，或者飞到一半被打断：还看得见的小环停在此刻的样子原地淡掉，条上的色块和头像按各自的过渡出来。
 * 小环的坐标是相对胶囊的，胶囊掉头时会带着它漂，所以按屏幕坐标钉住再淡。shift：窗口刚挪了地方时要加的差。
 */
function endFlight(shift = { x: 0, y: 0 }) {
  cancel('land');
  cancel('flight');
  for (const ring of ui.flight.rings) {
    const { opacity, borderRadius, boxShadow } = getComputedStyle(ring);
    const r = ring.getBoundingClientRect();
    for (const a of ring.getAnimations()) a.cancel();
    if (!Number(opacity)) {
      ring.remove();
      continue;
    }
    Object.assign(ring.style, { position: 'fixed', left: `${r.left + shift.x}px`, top: `${r.top + shift.y}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius, boxShadow });
    document.body.append(ring);
    const gone = () => ring.remove();
    ring.animate([{ opacity }, { opacity: 0 }], { duration: 120, fill: 'forwards' }).finished.then(gone, gone);
  }
  ui.flight = null;
  el.pill.classList.remove('flying', 'hold');
}

// ---------- 提示音 ----------

// 一开始就把声音引擎建好（第一次要响的时候才建，会卡住页面一下），不响的时候停着：开着它，没声音也一直在算。
let audio = null;
try {
  audio = new AudioContext();
  audio.suspend();
} catch {
  // 没有声卡之类的，不响就是了。
}

async function tone(notes, volume) {
  try {
    await audio.resume();
    let t = audio.currentTime + 0.02;
    let osc;
    for (const [freq, dur] of notes) {
      osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      t += dur * 0.85;
    }
    later('hush', 2000, () => audio.suspend());
  } catch {
    // 没有声卡之类的，不响就是了。
  }
}

/** 新出现"等你 / 停住了"响一声，新做完一件响一声轻的；刚打开时已有的不响。 */
function playSounds(view) {
  const alerts = [...view.waits, ...view.stops].map((x) => x.id);
  const dones = view.done.map((x) => x.id);
  const fresh = (ids) => ui.known && !view.muted && ids.some((id) => !ui.known.has(id));
  if (fresh(alerts)) tone([[880, 0.16], [660, 0.24]], 0.12);
  else if (fresh(dones)) tone([[587, 0.14], [880, 0.26]], 0.08);
  ui.known = new Set([...alerts, ...dones]);
}

send('ready');
