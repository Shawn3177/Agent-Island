// 够把 ui/island.js 整个跑起来的页面环境：元素树、事件、选择器、解析模板。大小是编的（不算排版），时间跟着假时钟走。
import { mock } from 'node:test';
import { applyCodexPermission, newThread } from '../core/codex.mjs';
import { createHolds } from '../core/holds.mjs';
import { STRINGS } from '../core/i18n.mjs';
import { layoutFor } from '../core/layout.mjs';
import { applyDispatch, applyHook, buildView, createState, setFiles } from '../core/model.mjs';
import { PROVIDERS } from '../core/providers.mjs';
import { LANG_CHOICES, SHOW_SWITCH, THEME_CHOICES } from '../core/settings.mjs';
import { CODEX_ID, desktop, MIN, source, terminal } from './helpers.mjs';

const VOID = ['img', 'source', 'link', 'meta'];
const unesc = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
let doc = null;

class Node {
  constructor(type, name) {
    Object.assign(this, { nodeType: type, nodeName: name, parentNode: null, childNodes: [], heard: [] });
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get nextSibling() {
    return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null;
  }
  contains(n) {
    for (; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  remove() {
    // 真的浏览器里，拿着焦点的元素没了，焦点回到 body。
    if (doc && this.contains(doc.activeElement)) doc.activeElement = doc.body;
    if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  insertBefore(n, ref) {
    n.remove();
    this.childNodes.splice(ref ? this.childNodes.indexOf(ref) : this.childNodes.length, 0, n);
    n.parentNode = this;
  }
  append(n) {
    this.insertBefore(n, null);
  }
  addEventListener(type, fn, how) {
    this.heard.push({ type, fn, capture: how === true || Boolean(how?.capture) });
  }
}

class Element extends Node {
  constructor(name) {
    super(1, name.toUpperCase());
    const map = (this.map = new Map());
    this.style = { setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k] ?? ''; } };
    this.inert = false;
    this.scrollTop = 0;
    this.dataset = new Proxy({}, {
      get: (_, k) => map.get(`data-${String(k)}`),
      set: (_, k, v) => (map.set(`data-${k}`, String(v)), true),
      deleteProperty: (_, k) => (map.delete(`data-${k}`), true),
      ownKeys: () => [...map.keys()].filter((k) => k.startsWith('data-')).map((k) => k.slice(5)),
      getOwnPropertyDescriptor: (_, k) => (map.has(`data-${k}`) ? { value: map.get(`data-${k}`), enumerable: true, configurable: true } : undefined),
    });
    const words = () => (map.get('class') ?? '').split(' ').filter(Boolean);
    const put = (xs) => map.set('class', xs.join(' '));
    this.classList = {
      contains: (c) => words().includes(c),
      add: (...cs) => put([...new Set([...words(), ...cs])]),
      remove: (...cs) => put(words().filter((x) => !cs.includes(x))),
      toggle(c, on = !words().includes(c)) { this[on ? 'add' : 'remove'](c); },
    };
  }
  get tagName() { return this.nodeName; }
  get attributes() { return [...this.map].map(([name, value]) => ({ name, value })); }
  getAttribute(k) { return this.map.get(k) ?? null; }
  hasAttribute(k) { return this.map.has(k); }
  setAttribute(k, v) { this.map.set(k, String(v)); }
  removeAttribute(k) { this.map.delete(k); }
  set className(v) { this.map.set('class', v); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get lastElementChild() { return this.children.at(-1) ?? null; }
  get textContent() { return this.childNodes.map((n) => (n.nodeType === 1 ? n.textContent : n.nodeValue)).join(''); }
  set textContent(s) {
    for (const n of [...this.childNodes]) n.remove();
    if (s) this.append(textNode(s));
  }
  set innerHTML(html) { this.content = parse(html); }
  get offsetWidth() { return 60 + this.textContent.length * 7; }
  get scrollWidth() { return Math.min(420, this.offsetWidth); }
  get offsetHeight() { return Number.parseFloat(this.style.height) || 40 + this.children.length * 30; }
  get offsetLeft() { return 20 + (this.parentNode?.childNodes.indexOf(this) ?? 0) * 30; }
  get offsetTop() { return (this.parentNode?.childNodes.indexOf(this) ?? 0) * 30; }
  getBoundingClientRect() { return { left: 100, top: 10, width: 200, height: 40 }; }
  matches(sel) { return sel.split(',').some((s) => matchOne(this, s.trim())); }
  closest(sel) {
    for (let n = this; n?.nodeType === 1; n = n.parentNode) if (n.matches(sel)) return n;
    return null;
  }
  querySelectorAll(sel) { return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  focus() { doc.activeElement = this; }
  click() { fire(this, 'click', { detail: 0 }); }
  setPointerCapture() {}
  getAnimations() { return []; }
  animate(keys, how) {
    const a = new Motion(this, keys, how);
    doc.motions.push(a);
    return a;
  }
}

/** 元素上的动画（Web Animations）：刚建好还没定从几点开始；暂停要到下一帧才生效，这之间 startTime 还在；定了 startTime 就接着走。 */
class Motion {
  playState = 'running';
  #start = null;
  constructor(el, keys, how) {
    Object.assign(this, { el, keys, how, finished: new Promise((done) => how.iterations !== Infinity && setTimeout(done, how.duration)) });
  }
  get startTime() { return this.#start; }
  set startTime(t) { [this.#start, this.playState] = [t, 'running']; }
  pause() {
    this.playState = 'paused';
    setTimeout(() => this.playState === 'paused' && (this.#start = null), 16);
  }
  cancel() { [this.#start, this.playState] = [null, 'idle']; }
  /** 这一刻走到一圈的几成（按 steps(n) 一格一格走）。 */
  at(t) {
    const n = Number(/^steps\((\d+)\)$/.exec(this.how.easing)[1]);
    const p = (((t - this.#start) / this.how.duration) % 1 + 1) % 1;
    return Math.floor(p * n + 1e-6) / n;
  }
}

const textNode = (s) => Object.assign(new Node(3, '#text'), { nodeValue: s });

/** 一段选择器：标签、#id、.类、[属性="值"]、:not([属性])。别的写法直接报错，免得悄悄匹配不上。 */
function matchOne(el, sel) {
  let rest = sel;
  let ok = true;
  const take = (re, test) => {
    const m = re.exec(rest);
    if (m) [rest, ok] = [rest.slice(m[0].length), ok && test(m)];
    return Boolean(m);
  };
  const attr = (m) => (m[2] === undefined ? el.hasAttribute(m[1]) : el.getAttribute(m[1]) === m[2]);
  take(/^(?:\*|[a-z]+)/, (m) => m[0] === '*' || el.nodeName.toLowerCase() === m[0]);
  while (rest) {
    if (take(/^\.([\w-]+)/, (m) => el.classList.contains(m[1])) || take(/^#([\w-]+)/, (m) => el.getAttribute('id') === m[1]) || take(/^\[([\w-]+)(?:="([^"]*)")?\]/, attr) || take(/^:not\(\[([\w-]+)(?:="([^"]*)")?\]\)/, (m) => !attr(m))) continue;
    throw new Error(`假页面不认得选择器 ${sel}`);
  }
  return ok;
}

/** 解析模板，写得不规矩（没转义的尖括号、标签没配上、写了 style）就报错。 */
export function parse(html) {
  const root = new Element('fragment');
  let cur = root;
  let at = 0;
  for (const m of html.matchAll(/<\/([\w-]+)>|<([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|<!--[\s\S]*?-->|([^<]+)/g)) {
    if (m.index !== at) break;
    at += m[0].length;
    if (m[1]) {
      if (cur.nodeName !== m[1].toUpperCase()) throw new Error(`标签没配上：</${m[1]}> 对着 <${cur.nodeName}>`);
      cur = cur.parentNode;
    } else if (m[2]) {
      const el = new Element(m[2]);
      for (const [, k, v] of m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
        if (k === 'style') throw new Error('模板里写了 style：页面的安全策略会拦掉，用 class 或代码设');
        if (el.hasAttribute(k)) throw new Error(`<${m[2]}> 写了两个 ${k}`);
        el.setAttribute(k, unesc(v ?? ''));
      }
      cur.append(el);
      if (!m[4] && !VOID.includes(m[2])) cur = el;
    } else if (m[5]) cur.append(textNode(unesc(m[5])));
  }
  if (at !== html.length || cur !== root) throw new Error(`模板写得不规矩：${html.slice(at, at + 80) || '标签没关上'}`);
  return root;
}

/** 从 target 发一个事件：先捕获、再冒泡。返回事件。 */
export function fire(target, type, more = {}) {
  let stopped = false;
  const e = { type, target, button: 0, detail: 1, pointerId: 1, clientX: 360, clientY: 30, screenX: 0, screenY: 0, relatedTarget: null, prevented: false, preventDefault() { e.prevented = true; }, stopPropagation() { stopped = true; }, ...more };
  const path = [];
  for (let n = target; n; n = n.parentNode) path.push(n);
  for (const [nodes, capture] of [[[...path].reverse(), true], [path, false]])
    for (const n of nodes) {
      if (stopped) return e;
      for (const h of [...n.heard]) if (h.type === type && h.capture === capture) h.fn(e);
    }
  return e;
}

let opened = 0;
/**
 * 打开一个新的灵动岛页面（要先开假时钟）。send(通道, 参数…) 收到页面发给主进程的；answer(编号, 选择) 替主进程回答送没送到。
 * 返回 { doc, on(通道, 参数…) 替主进程推东西, el(id), tones 响过几个音, audio 声音引擎开着没有, under 鼠标下面是哪个元素 }。
 */
export async function openPage({ send = () => {}, answer = () => true } = {}) {
  const page = { under: null, tones: 0, audio: true };
  const heard = {};
  const body = parse(/<body>\s*([\s\S]*?)<script/.exec(source('ui/index.html'))[1]);
  body.nodeName = 'BODY';
  const html = new Element('html');
  html.append(body);
  doc = Object.assign(new Node(9, '#document'), { documentElement: html, body, activeElement: body, motions: [], title: '', createElement: (name) => new Element(name), getElementById: (id) => body.querySelector(`[id="${id}"]`), elementFromPoint: () => page.under });
  doc.append(html);
  const param = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
  class AudioContext {
    currentTime = 0;
    async resume() { page.audio = true; }
    async suspend() { page.audio = false; }
    createGain = () => ({ gain: param, connect: (x) => x });
    createOscillator = () => ({ frequency: param, connect: (x) => x, start: () => (page.tones += 1), stop() {} });
  }
  const window = { innerWidth: 720, innerHeight: 960, island: { on: (channel, fn) => (heard[channel] = fn), send, answer: async (...a) => answer(...a) } };
  const start = Date.now();
  for (const [k, value] of Object.entries({ window, document: doc, Node, AudioContext, performance: { now: () => Date.now() - start }, getComputedStyle: () => ({ opacity: '1', color: 'c', backgroundColor: 'b', borderRadius: '', boxShadow: '', paddingBottom: '20px' }) })) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  await import(`../ui/island.js?${++opened}`);
  return Object.assign(page, { doc, on: (channel, ...args) => heard[channel](...args), el: (id) => doc.getElementById(id) });
}

// ---------- 主进程会推来的东西：随机的状态、设置、窗口摆法 ----------

/** 随机的一份状态：真的走一遍事件和扣着的批准请求，再由 buildView 算出来。标题、问题、命令里混着引号、尖括号、表情。 */
export function someWorld(r, now = Date.now()) {
  const state = createState();
  const replies = []; // 真的回给 Claude / Codex 的：{ ev, out }
  const holds = createHolds(state, () => {});
  const name = () => r.text(1, 12).trim() || 'x';
  const files = r.list(0, 4, (i) => (r.bool(0.8) ? desktop(`s${i}`, `local_${i}`, { name: name() }) : terminal(`s${i}`)));
  setFiles(state, files);
  const ask = (vendor, sid, source) => {
    const [tool_name, tool_input] = r.pick([['Bash', { command: name(), description: r.pick([name(), undefined]) }], ['Edit', { file_path: 'a.ts' }], ['ExitPlanMode', { plan: `# ${name()}\n${r.text(5, 60)}` }], ['AskUserQuestion', { questions: r.list(1, 3, (q) => ({ question: `${q}${name()}`, multiSelect: r.bool(), options: r.list(2, 5, (o) => ({ label: `${o}${name()}`, description: r.pick([undefined, name()]) })) })) }]]);
    const ev = { session_id: sid, hook_event_name: 'PermissionRequest', tool_name, tool_input };
    source(ev);
    if (r.bool(0.8)) holds.keep({ reply: (out) => (replies.push({ ev, out }), true), onClose() {} }, vendor, ev);
  };
  for (const { sessionId: sid } of files) {
    const at = now - r.int(1, 90) * MIN;
    const hook = (hook_event_name, t, more) => applyHook(state, { session_id: sid, hook_event_name, ...more }, t);
    if (r.bool(0.9)) hook('UserPromptSubmit', at);
    if (r.bool(0.4)) ask('claude', sid, (ev) => applyHook(state, ev, now - r.int(0, 50) * 1000));
    else if (r.bool(0.4)) hook('Stop', now, { last_assistant_message: name() });
    else if (r.bool(0.2)) hook('StopFailure', now, { error: 'rate_limit' });
  }
  if (r.bool(0.4)) {
    const th = Object.assign(newThread({ id: CODEX_ID, cwd: 'D:\\x' }), { title: name(), phase: r.pick(['working', 'idle']), turnStart: now - MIN, at: now });
    state.codex.set(CODEX_ID, th);
    if (r.bool()) ask('codex', CODEX_ID, (ev) => applyCodexPermission(th, ev, now));
  }
  for (const agent of r.some(['codex', 'gemini', 'grok', 'claude', 'newcomer'], 0.3)) {
    applyDispatch(state, { type: 'start', id: `d-${agent}`, t: now - r.int(1, 30) * MIN, agent, purpose: r.pick(['plan', 'review', 'work', 'ask']), host: r.pick(['local_0', null]), cwd: 'D:\\x', pid: 1 });
    if (r.bool()) applyDispatch(state, { type: 'end', id: `d-${agent}`, t: now, ok: r.bool(), message: name(), tokens: r.int(0, 1e6) });
  }
  const win = () => r.pick([null, { left: r.int(0, 100), resetsAt: r.pick([null, now + r.int(1, 9999) * MIN]) }]);
  for (const v of r.some(['claude', 'codex', 'gemini'], 0.7)) state.quota[v] = { fiveHour: win(), week: win(), credits: r.bool(), others: r.list(0, 2, (i) => ({ name: `${i}${name()}`, fiveHour: win(), week: win() })), at: now - r.int(0, 60) * MIN };
  for (const h of state.holds.values()) clearTimeout(h.timer); // Codex 的 2 分钟交回：这里用不着，留着测试要等它到点才退
  return { state, holds, replies, view: (lang = 'zh', more) => buildView(state, Date.now(), { lang, ...more }) };
}

/** 随机的一份设置，形状同 main.mjs 的 sendSettings。 */
export function someSettings(r, lang = 'zh') {
  const all = PROVIDERS.map((p) => p.vendor);
  const providers = PROVIDERS.map((p) => {
    const part = r.pick(p.parts);
    const [state, busy] = r.pick([['in', null], ['in', 'loggingOut'], ['in', 'updating'], ['out', null], ['installed', null], ['missing', null], ['installing', 'installing'], ['error', null], ['unknown', null], ['opening', 'opening'], ['login', 'login']]);
    const signedIn = state === 'in';
    const here = !['missing', 'installing', 'unknown'].includes(state);
    return { vendor: p.vendor, name: p.name, mark: p.mark, state, busy, canInstall: r.bool(), loginCode: Boolean(part.loginCode), product: here ? part.label : undefined, kind: here ? part.kind : undefined, hint: here && !part.login ? part.hint : undefined, email: signedIn ? r.pick([undefined, `${r.text(1, 5)}@x.com`]) : undefined, method: signedIn ? r.pick([undefined, 'claude', 'chatgpt', 'apikey', 'google']) : undefined, plan: r.pick([undefined, 'Max 20x']), version: here ? r.pick([null, '1.2.3']) : null, latest: r.pick([null, '1.2.3', '2.0.0']), newer: r.bool(0.3), update: here ? r.pick([undefined, 'x update']) : undefined, latestCheck: r.bool(), loginClears: Boolean(part.loginClears), relogin: signedIn && Boolean(part.login), logout: signedIn && Boolean(part.logout), checking: r.bool(0.2), checkedAt: r.pick([null, Date.now() - r.int(0, 99) * MIN]), failed: r.pick([undefined, undefined, 'update_failed', 'npm_missing', 'logout_failed', 'login_failed', 'install_failed']) };
  });
  return {
    lang, langSetting: r.pick(LANG_CHOICES), theme: r.pick(THEME_CHOICES), strings: STRINGS[lang], dock: r.bool(), sound: r.bool(), autostart: r.bool(),
    hooks: r.pick([true, true, false, null]), hooksBusy: r.bool(0.2), hooksFailed: r.bool(0.2), codexSessions: r.bool(), codexSeen: r.bool(),
    codexHook: { installed: r.bool(), trusted: r.bool(), disabled: r.bool(0.2), busy: r.bool(0.2), failed: r.bool(0.2) },
    hotkey: { keys: 'Ctrl+Alt+Q', ok: r.bool(0.8) }, agents: r.shuffle(r.some(all, 0.5)), hidden: r.some(SHOW_SWITCH, 0.3), showSwitch: SHOW_SWITCH, quotaVendors: ['claude', 'gemini', 'codex'],
    version: '1.0.0', update: r.pick([null, { state: 'idle' }, { state: 'checking' }, { state: 'latest' }, { state: 'loading', version: '1.0.1', percent: r.int(0, 100) }, { state: 'ready', version: '1.0.1' }, { state: 'waiting', version: '1.0.1' }, { state: 'installing', version: '1.0.1' }, { state: 'failed', why: r.pick(['update_offline', 'update_broken', 'update_bad_file', 'update_blocked', 'update_last_failed']) }]),
    providersCheckedAt: r.pick([0, Date.now()]), providersChecking: r.bool(0.3), providers,
  };
}

const SCREEN = { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 } };
/** 主进程发来的窗口摆法（main.mjs 的 applyLayout）。 */
export function layoutOf(position, peeking = false) {
  const { bounds, ...rest } = layoutFor({ along: 0.5, x: 0.5, y: 0, edge: null, ...position }, SCREEN, peeking);
  return { ...rest, origin: { x: bounds.x, y: bounds.y } };
}

// ---------- 页面加一个照规矩回话的主进程，和一只鼠标 ----------

/** 让已经排上的（微任务、主进程的回话）都走完。 */
export const settle = () => new Promise((done) => setImmediate(done));

/**
 * 打开页面，主进程按 main.mjs 的规矩回话：穿透的切换、滑出缩回、拖动、接交键盘、答题。世界（someWorld）和设置由测试给。
 * 鼠标：move(元素) 移到上面（null 是移出窗口），click(元素) 点一下。窗口让点击穿透时，点击落到后面的窗口，页面收不到。
 */
export async function openIsland({ world, settings, position = {}, lang = 'zh' }) {
  const sent = [];
  const main = { sent, world, settings, lang, passing: true, peeking: false, keyboard: false, drag: false, position: { along: 0.5, x: 0.5, y: 0, edge: null, ...position } };
  const page = await openPage({
    send(channel, ...args) {
      sent.push([channel, ...args]);
      if (channel === 'interactive' && !main.drag) main.passing = !args[0];
      if (channel === 'keyboard') main.keyboard = args[0];
      if (channel === 'peek' && !main.drag && main.position.edge && main.peeking !== args[0]) queueMicrotask(() => main.layout(args[0]));
      if (channel === 'drag-start') Object.assign(main, { drag: true, passing: false, peeking: false });
      if (channel === 'drag-end') queueMicrotask(() => (Object.assign(main, { drag: false }), main.layout()));
    },
    answer(id, choice) {
      main.answers.push([id, choice]);
      const ok = main.world.holds.answer(id, choice, Date.now());
      queueMicrotask(main.push);
      return ok;
    },
  });
  const all = (n) => [n, ...n.children.flatMap(all)];
  Object.assign(main, page, {
    page,
    answers: [],
    push: () => page.on('view', main.world.view(main.lang)),
    sendSettings: () => page.on('settings', main.settings),
    layout(peeking = false) {
      Object.assign(main, { peeking, passing: !main.drag });
      page.on('layout', layoutOf(main.position, peeking));
    },
    move(to, more) {
      page.under = to;
      if (to) fire(to, 'pointermove', more);
      else fire(page.doc.documentElement, 'pointerout');
    },
    async click(on, more) {
      main.move(on, more);
      if (main.passing) return false;
      fire(on, 'pointerdown', more);
      if (!more?.button) {
        fire(on, 'pointerup', more);
        if (page.doc.contains(on)) fire(on, 'click', more);
      } else fire(on, 'contextmenu', more);
      await settle();
      return true;
    },
    async key(key, more) {
      if (!main.keyboard) return;
      const at = page.doc.activeElement;
      const e = fire(at, 'keydown', { key, ...more });
      // 按钮自己会把回车、空格变成点一下（detail 是 0）。
      if (!e.prevented && at.nodeName === 'BUTTON' && !at.hasAttribute('disabled') && ['Enter', ' '].includes(key)) at.click();
      await settle();
    },
    async hotkey() {
      page.on('hotkey');
      await settle();
    },
    async wait(ms) {
      for (let left = ms; left > 0; left -= 250) {
        mock.timers.tick(Math.min(left, 250));
        await settle();
      }
    },
    /** 这会儿看得见、点得到的（藏起来的层都是 inert）。 */
    reachable: (sel) => ['island', 'menu', 'dock'].flatMap((id) => all(page.el(id))).filter((n) => n.matches(sel) && !hidden(n)),
    shown: () => ['small', 'urgent', 'answer', 'done'].filter((k) => page.el(k).classList.contains('on')),
    open: (id) => page.el(id).classList.contains('open'),
    last: (channel) => sent.findLast((x) => x[0] === channel),
  });
  main.layout();
  main.sendSettings();
  main.push();
  await settle();
  return main;
}
const hidden = (n) => {
  for (; n; n = n.parentNode) if (n.inert) return true;
  return false;
};
/** 从头开始的假时钟；用完 mock.timers.reset()。 */
export const clock = (now) => mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now });
