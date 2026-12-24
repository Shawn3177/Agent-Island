// 灵动岛窗口放在哪：自由停放、贴边缩进、贴边时滑出来。纯函数，坐标都是逻辑像素（shell/js/app.mjs）。
//
// 记下来的位置（settings.position）{ display, edge: null | 'top' | 'left' | 'right', along, x, y } 用比例不用像素，换分辨率、插拔显示器以后还能落在差不多的地方：
//   自由停放（edge 为 null）：x 是胶囊中心的横向比例；y 是窗口"锚边"的纵向比例（上半屏面板往下开，锚边是窗口上沿；下半屏往上开，是下沿）。
//   贴边：along 是沿着这条边的比例（上边是横向，左右边是纵向）。
export const WIN = { width: 720, height: 960 };
export const DEFAULT_POSITION = { display: null, edge: null, along: 0.5, x: 0.5, y: 0 };
export const SNAP = 12; // 拖动时鼠标离屏幕外边不到这么多就算"推到了边上"
const PILL_GAP = 6; // 胶囊离锚边多远
const SIDE_GAP = 40; // 贴左右边时离锚边多远：竖着的 72 像素进度条（中心对着胶囊中心）上下都画得下
const PILL_H = 40; // 胶囊高度按"在跑"的算
export const BAR_ROOM = 60; // 进度条中心离屏幕两头至少这么远：贴到角上也整条在屏幕里
// 自由停放时窗口在锚边外再多留这么多，胶囊的阴影（ui/island.css 的 --pill-drop）才不会被窗口边切成直的；离屏幕边不够这么多就有多少留多少。
const SHADOW_ROOM = 24;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const pickDisplay = (displays, id, primary) => displays.find((d) => d.id === id) ?? primary;

/** 存下来的位置读回来：写坏了的（缺一项、不是数）按默认的来，不能因为它打不开。 */
export function validPosition(p) {
  const ok = p && ['top', 'left', 'right', null].includes(p.edge) && ['along', 'x', 'y'].every((k) => Number.isFinite(p[k]));
  return { ...(ok ? p : DEFAULT_POSITION) };
}

/** 窗口摆好了：连同它哪一段在屏幕可用区域内（窗口自己的坐标），面板只能长到这段里。 */
function windowAt(display, x, y, rest) {
  const wa = display.workArea ?? display.bounds;
  return { ...rest, bounds: { x, y, ...WIN }, room: { top: Math.max(0, wa.y - y), bottom: Math.min(WIN.height, wa.y + wa.height - y) } };
}

/** 自由停放：横向不出这块屏幕。 */
export function floatLayout(pos, display) {
  const b = display.bounds;
  const dir = pos.y > 0.5 ? 'up' : 'down';
  const cx = b.x + clamp(pos.x, 0, 1) * b.width;
  const ay = b.y + clamp(pos.y, 0, 1) * b.height;
  const x = Math.round(clamp(cx - WIN.width / 2, b.x, b.x + b.width - WIN.width));
  const pad = Math.round(clamp(dir === 'down' ? ay - b.y : b.y + b.height - ay, 0, SHADOW_ROOM));
  const y = Math.round(dir === 'down' ? ay - pad : ay + pad - WIN.height);
  return windowAt(display, x, y, { mode: 'float', dir, pillX: Math.round(cx - x), pillGap: PILL_GAP + pad });
}

/**
 * 按记下的位置摆窗口。贴边时缩着（dock）和滑出来（peek）是同一个窗口，界面自己把胶囊收成那条进度条：换窗口那一下没法过渡。
 * bar 是进度条在窗口里的位置：贴上边是它的横向中心（贴着窗口上沿），贴左右边是它的纵向中心（贴着窗口那一侧）。
 */
export function layoutFor(pos, display, peek = false) {
  if (!pos.edge) return floatLayout(pos, display);
  const b = display.bounds;
  const mode = peek ? 'peek' : 'dock';
  const along = clamp(pos.along, 0, 1);
  if (pos.edge === 'top') {
    const f = floatLayout({ x: clamp(along * b.width, BAR_ROOM, b.width - BAR_ROOM) / b.width, y: 0 }, display);
    return { ...f, mode, edge: 'top', bar: { x: f.pillX, y: 0 } };
  }
  const dir = along > 0.5 ? 'up' : 'down';
  const cy = Math.round(clamp(b.y + along * b.height, b.y + BAR_ROOM, b.y + b.height - BAR_ROOM));
  const y = dir === 'down' ? cy - SIDE_GAP - PILL_H / 2 : cy + SIDE_GAP + PILL_H / 2 - WIN.height;
  const side = pos.edge === 'left' ? 0 : WIN.width;
  return windowAt(display, b.x + (side ? b.width - WIN.width : 0), y, { mode, edge: pos.edge, dir, pillX: side, pillGap: SIDE_GAP, bar: { x: side, y: cy - y } });
}

/** 关掉"贴边隐入"时，缩在边上的灵动岛就地展开：胶囊停在滑出来时的同一个地方，不跳。 */
export function undockPosition(pos, display) {
  if (!pos.edge) return pos;
  const p = layoutFor(pos, display, true);
  const cy = p.dir === 'down' ? p.bounds.y + p.pillGap + PILL_H / 2 : p.bounds.y + WIN.height - p.pillGap - PILL_H / 2;
  return { ...floatPosition(p.bounds.x + p.pillX, cy, PILL_H, display), display: pos.display };
}

/** 拖动中：胶囊中心 (cx, cy) 换成要记下的位置。pillH 是胶囊当前高度。 */
export function floatPosition(cx, cy, pillH, display) {
  const b = display.bounds;
  const ay = cy + (cy - b.y > b.height / 2 ? 1 : -1) * (pillH / 2 + PILL_GAP);
  return { display: display.id, edge: null, along: 0.5, x: (cx - b.x) / b.width, y: (ay - b.y) / b.height };
}

/**
 * 松手时落在哪：鼠标推到了屏幕的上、左、右外边就贴边（底边有任务栏，不贴），否则就停在那里。
 * 鼠标顶到的那一段旁边接着另一块屏幕的不算外边，不然拖不到那块屏幕上去；同一条边露在外面的部分照样能贴。
 */
export function dropPosition(point, cx, cy, pillH, display, displays, { dock = true } = {}) {
  const b = display.bounds;
  const along = { top: (cx - b.x) / b.width, left: (cy - b.y) / b.height, right: (cy - b.y) / b.height };
  const reached = { top: point.y - b.y < SNAP, left: point.x - b.x < SNAP, right: b.x + b.width - point.x <= SNAP };
  const edge = Object.keys(reached).find((e) => reached[e] && !displays.some((d) => d.id !== display.id && touches(b, d.bounds, e, point)));
  return dock && edge ? { display: display.id, edge, along: along[edge], x: 0.5, y: 0 } : floatPosition(cx, cy, pillH, display);
}

function touches(a, o, edge, p) {
  if (edge === 'top') return o.y + o.height === a.y && o.x <= p.x && p.x < o.x + o.width;
  return (edge === 'left' ? o.x + o.width === a.x : o.x === a.x + a.width) && o.y <= p.y && p.y < o.y + o.height;
}
