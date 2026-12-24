// 主程序（main.mjs）要的：窗口、托盘、快捷键、屏幕、打开链接、联网。做法都是请外壳做（host.mjs），这里只管接起来和换算坐标。
// 坐标：主程序里一律是"逻辑像素"（系统缩放 150% 时 1 个等于 1.5 个真实像素，和网页里的一样），外壳那头是真实像素。
import { acceptPage, Emitter, host, later, newId, onHost } from './host.mjs';

export const VK = { Q: 0x51 };
const MOD = { Alt: 1, Ctrl: 2, Shift: 4, Win: 8 };

export const app = Object.assign(new Emitter(), {
  languages: () => globalThis.process.boot.languages,
  appData: () => globalThis.process.boot.appData,
  exit: (code) => host('exit', code),
  /** 放开"只开一个"的锁，再开一个新的自己；随后要 exit。 */
  restart: () => host('restart'),
});
onHost('quit', () => app.emit('quit-asked')); // 有人用 --quit 又开了一次

// ---------- 屏幕 ----------

/**
 * 几块屏幕的真实像素换成逻辑像素。主屏从原点起，别的屏幕挨着谁就跟着谁摆：缩放不一样时，挨着的边还是挨着，不留缝也不叠。
 * list：[{ id, bounds: [x, y, 宽, 高], workArea, scale, primary }]
 */
export function toLogical(list) {
  const [first, ...rest] = [...list].sort((a, b) => b.primary - a.primary);
  if (!first) return [];
  const size = (d) => ({ width: Math.round(d.bounds[2] / d.scale), height: Math.round(d.bounds[3] / d.scale) });
  const put = (d, x, y) => {
    const local = ([wx, wy, w, h]) => ({ x: x + Math.round((wx - d.bounds[0]) / d.scale), y: y + Math.round((wy - d.bounds[1]) / d.scale), width: Math.round(w / d.scale), height: Math.round(h / d.scale) });
    return { id: d.id, scale: d.scale, primary: d.primary, real: { x: d.bounds[0], y: d.bounds[1], width: d.bounds[2], height: d.bounds[3] }, bounds: { x, y, ...size(d) }, workArea: local(d.workArea) };
  };
  const done = [put(first, 0, 0)];
  const meet = (a, an, b, bn) => a < b + bn && b < a + an;
  /** d 挨着已经摆好的 p 的哪一边：沿着那条边的偏移按 p 的缩放换。 */
  const beside = (p, d) => {
    const [r, [x, y, w, h], b, s] = [p.real, d.bounds, p.bounds, size(d)];
    const [dx, dy] = [Math.round((x - r.x) / p.scale), Math.round((y - r.y) / p.scale)];
    if (meet(y, h, r.y, r.height)) {
      if (x === r.x + r.width) return [b.x + b.width, b.y + dy];
      if (x + w === r.x) return [b.x - s.width, b.y + dy];
    }
    if (meet(x, w, r.x, r.width)) {
      if (y === r.y + r.height) return [b.x + dx, b.y + b.height];
      if (y + h === r.y) return [b.x + dx, b.y - s.height];
    }
    return null;
  };
  for (let left = rest; left.length; ) {
    const hit = left.flatMap((d) => done.map((p) => [d, beside(p, d)])).find(([, at]) => at);
    const [d, [x, y]] = hit ?? [left[0], left[0].bounds.map(Math.round)]; // 只碰着角的，谁也不挨着：照真实坐标摆
    done.push(put(d, x, y));
    left = left.filter((o) => o !== d);
  }
  return done;
}

const within = (b, p) => p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
const far = (b, p) => Math.max(b.x - p.x, 0, p.x - (b.x + b.width - 1)) ** 2 + Math.max(b.y - p.y, 0, p.y - (b.y + b.height - 1)) ** 2;
const nearest = (list, p, of) => list.find((d) => within(of(d), p)) ?? [...list].sort((a, b) => far(of(a), p) - far(of(b), p))[0];
export const pointToLogical = (list, p) => {
  const d = nearest(list, p, (x) => x.real);
  return { x: d.bounds.x + (p.x - d.real.x) / d.scale, y: d.bounds.y + (p.y - d.real.y) / d.scale };
};
/** 窗口整个按一块屏幕的缩放算：中心在哪块就是哪块。 */
export const rectToReal = (list, b) => {
  const d = nearest(list, { x: b.x + b.width / 2, y: b.y + Math.min(b.height, 200) / 2 }, (x) => x.bounds);
  return [d.real.x + (b.x - d.bounds.x) * d.scale, d.real.y + (b.y - d.bounds.y) * d.scale, b.width * d.scale, b.height * d.scale].map(Math.round);
};

let displays = null;
let cursor = null; // 外壳报来的鼠标位置：在窗口范围里动了就报，出去了报一次
const all = () => (displays ??= toLogical(host('displays')));
export const screen = Object.assign(new Emitter(), {
  displays: all,
  primary: () => all().find((d) => d.primary) ?? all()[0],
  nearest: (p) => nearest(all(), p, (d) => d.bounds),
  cursor() {
    cursor ??= host('cursor');
    const p = pointToLogical(all(), { x: cursor[0], y: cursor[1] });
    return { x: Math.round(p.x), y: Math.round(p.y) };
  },
});
onHost('cursor', (x, y) => {
  cursor = [x, y];
  screen.emit('cursor');
});
onHost('displays', () => {
  displays = null;
  screen.emit('change');
});

// ---------- 窗口 ----------

/** 灵动岛那一扇窗口。刚建出来是藏着的、不拿焦点、让点击穿透。事件：ready（页面画好了）、minimize、blur（借着键盘时点了别的程序）。 */
export class IslandWindow extends Emitter {
  #bounds;
  constructor(bounds) {
    super();
    this.place(bounds);
    onHost('minimize', () => this.emit('minimize'));
    onHost('blur', () => this.emit('blur'));
  }
  /** 主程序都接好了，开始收页面发来的。 */
  load() {
    acceptPage(({ loaded, ask, channel, args }) => {
      if (loaded) return this.emit('ready');
      const value = ipc.handlers[channel]?.(...args);
      if (ask) postMessage({ reply: ask, value });
    });
  }
  bounds = () => this.#bounds;
  place(bounds) {
    this.#bounds = bounds;
    host('place', ...rectToReal(all(), bounds));
  }
  send = (channel, ...args) => postMessage({ channel, args });
  show = () => host('show');
  hide = () => host('hide');
  onTop = () => host('on-top');
  minimized = () => host('state')[0];
  visible = () => host('state')[1];
  through = (on) => host('through', on);
  /** 借键盘 / 还给借之前在用的那个程序。 */
  keyboard = (on) => host('keyboard', on);
  /** 正在拖：鼠标出了窗口也接着报。 */
  dragging = (on) => host('drag', on);
}

/** 页面能请主程序做的事。返回值只有 answer 用得到。 */
export const ipc = { handlers: {}, on: (channel, fn) => void (ipc.handlers[channel] = fn) };

/** 深色、浅色、跟随系统：页面里的 prefers-color-scheme 跟着变。 */
export const setTheme = (name) => host('theme', name);

// ---------- 托盘、快捷键 ----------

let menu = [];
onHost('menu', (i) => menu[i]?.click?.());
/** items：{ label, checked?, click } 或 { type: 'separator' }。 */
export function setTray(icon, tip, items) {
  menu = items;
  host('tray', icon, tip, items.map(({ click, ...x }) => x));
}

/** 注册全局快捷键（写成 'Ctrl+Alt+Q'），被别的程序占了返回 false。 */
export function registerHotkey(keys, fn) {
  const parts = keys.split('+');
  const key = VK[parts.pop()];
  const ok = host('hotkey', parts.reduce((n, m) => n | MOD[m], 0), key);
  if (ok) onHost('hotkey', fn);
  return ok;
}

// ---------- 别的程序、网络 ----------

export const shell = {
  /** 打开网址或 claude:// 这类链接，没有程序认的报错。 */
  openExternal: async (url) => host('open', url),
  openPath: async (file) => host('open', file),
  /** link：{ target, args, cwd, description, icon }，已经有的只改给了的几项。 */
  writeLink: (file, link) => host('link-write', file, link),
  readLink: (file) => host('link-read', file),
};

/** 联网，跟着系统代理走。返回的和浏览器的 fetch 差不多：ok、status、text()、body（一段一段地读）。 */
export async function netFetch(url, { signal } = {}) {
  const id = newId();
  const stopped = new Promise((_, reject) => signal?.addEventListener('abort', () => (host('net-close', id), reject(signal.reason)), { once: true }));
  stopped.catch(() => {});
  signal?.throwIfAborted();
  const { head } = await Promise.race([later('net-open', id, url), stopped]);
  const body = async function* () {
    try {
      for (let r; (r = await Promise.race([later('net-read', id), stopped])).body.length; ) yield r.body;
    } finally {
      host('net-close', id);
    }
  };
  return {
    ok: head.status >= 200 && head.status < 300,
    status: head.status,
    body: body(),
    async text() {
      const parts = [];
      for await (const b of this.body) parts.push(b);
      return new Blob(parts).text();
    },
  };
}
