// 胶囊、贴边进度条在窗口里的位置，和两者之间飞的小环的路线。纯计算，位置大小都用窗口坐标的 { l, t, w, h }。
// 时长和曲线要和 ui/island.css 里胶囊的过渡一致（--spring、--dur、--settle），改一边要改另一边（测试守着）。

// 展开用弹性（--spring、--dur）；缩回时内容先开始淡，60 毫秒后胶囊再用不回弹的曲线（--settle）收 380 毫秒。
export const OPEN_MS = 520;
export const CLOSE_DELAY = 60;
export const CLOSE_MS = 380;
// 进度条：在跑时长 72、粗 5，都闲着时只剩一小截（28 × 4）。色块是条长的 30%，从条外左边跑到条外右边，1.8 秒一圈。
const BAR = { len: 72, thick: 5, stubLen: 28, stubThick: 4 };
export const SEG = BAR.len * 0.3;
export const CHASE_MS = 1800;
// 每家在进度条上的固定位置（错开四分之一圈）：有人加入或退出时，已经在跑的色块不用挪。
const CHASE_SLOT = { claude: 0, gemini: 1, codex: 2, grok: 3 };
const RING = 28.5; // 头像外那圈转圈的外径（30 的框里半径 13、线宽 2.5）：飞过去的小环张到这么大，正好套上。

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 三次贝塞尔缓动（和 CSS 的 cubic-bezier 一样）：给定时间进度，算出走了多少。 */
export function bezier(x1, y1, x2, y2) {
  const curve = (a, b) => {
    const c = 3 * a;
    const d = 3 * (b - a) - c;
    return { at: (s) => (((1 - c - d) * s + d) * s + c) * s, slope: (s) => (3 * (1 - c - d) * s + 2 * d) * s + c };
  };
  const [x, y] = [curve(x1, x2), curve(y1, y2)];
  return (t) => {
    let s = t;
    for (let i = 0; i < 10; i++) {
      const [miss, slope] = [x.at(s) - t, x.slope(s)];
      if (Math.abs(miss) < 1e-5 || Math.abs(slope) < 1e-6) break;
      s -= miss / slope;
    }
    return y.at(clamp(s, 0, 1));
  };
}
const SPRING = bezier(0.34, 1.56, 0.64, 1);
const SETTLE = bezier(0.32, 0.72, 0, 1);
const CHASE = [0.45, 0.05, 0.55, 0.95];
const CHASE_EASE = bezier(...CHASE);

/** 这一刻（毫秒）某一家的色块跑到这一圈的几成：只看几点，不看它什么时候放进来的，先来后来位置都对得上。 */
export const chasePhase = (vendor, t) => (t / CHASE_MS + (CHASE_SLOT[vendor] ?? 0) / 4) % 1;
/** 色块在条上的位置（顺着条的方向，从条头算起）：0 是刚从条头外面进来，1 是刚从条尾出去。 */
export const chaseX = (phase) => SEG * (-1 + 4.4 * CHASE_EASE(clamp(phase, 0, 1)));
/** 色块跑一圈的关键帧：两头和 chaseX 一样，中间同一条曲线。axis 是 X 或 Y。 */
export const chaseKeys = (axis) => [{ transform: `translate${axis}(${chaseX(0)}px)`, easing: `cubic-bezier(${CHASE.join(', ')})` }, { transform: `translate${axis}(${chaseX(1)}px)` }];

/** 灵动岛的样子：横向对着主进程给的位置，整颗在窗口里（贴边滑出、靠屏幕两侧时往里收）。win 是窗口的 { w, h }。 */
export function pillRect(L, win, w, h) {
  const cx = clamp(L.pillX, w / 2 + 6, win.w - w / 2 - 6);
  return { l: cx - w / 2, t: L.dir === 'up' ? win.h - L.pillGap - h : L.pillGap, w, h };
}

/** 进度条的样子：贴上边是横的、贴左右边是竖的，紧贴屏幕边；都闲着时（stub）是一小截。只有离开屏幕边的那一侧是圆的。 */
export function barRect(L, win, stub) {
  const [len, thick, r] = stub ? [BAR.stubLen, BAR.stubThick, '2px'] : [BAR.len, BAR.thick, '3px'];
  if (L.edge === 'top') return { l: L.bar.x - len / 2, t: 0, w: len, h: thick, stub, radius: `0 0 ${r} ${r}` };
  const left = L.edge === 'left';
  return { l: left ? 0 : win.w - thick, t: L.bar.y - len / 2, w: thick, h: len, stub, radius: left ? `0 ${r} ${r} 0` : `${r} 0 0 ${r}` };
}

/**
 * 色块 ↔ 头像转圈：一个小环一边飞一边在细条和圆环之间变。每一帧都按胶囊此刻的位置大小（和 CSS 过渡同一条曲线）算两头在哪，再混合：
 * 展开时起步带着色块原来的速度、前段就走完大半，落到头像上正好套住转圈；缩回时最后一段的位置和速度跟条上的色块一样，交接看不出来。
 *   open 展开还是缩回；from、to 胶囊从哪到哪；bar 进度条；along 条是不是横的；ringX 头像中心离胶囊中心多远；phase(毫秒) 起飞后那一刻色块跑到几成。
 * 返回 Web Animations 的关键帧（坐标相对胶囊）。
 */
export function flightKeys({ open, from, to, bar, along, ringX, phase, colors }) {
  const total = open ? OPEN_MS : CLOSE_DELAY + CLOSE_MS;
  const mix = (a, b, s) => Object.fromEntries(Object.keys(b).map((k) => [k, a[k] + (b[k] - a[k]) * s]));
  const box = ({ l, t, w, h }) => ({ l, t, w, h });
  const frames = Math.round(total / 10);
  return Array.from({ length: frames + 1 }, (_, i) => {
    const p = i / frames;
    const t = p * total;
    const g = mix(box(from), box(to), open ? SPRING(p) : SETTLE(clamp((t - CLOSE_DELAY) / CLOSE_MS, 0, 1)));
    // 跑过一圈的不跟着跳回条头：展开时在条尾外面停住，缩回时先在条头外面等着，路线一直是连着的。
    const x = chaseX(open ? phase(0) + t / CHASE_MS : phase(total) - (total - t) / CHASE_MS) + SEG / 2;
    const chip = along ? { x: bar.l + x - g.l, y: bar.t + bar.h / 2 - g.t, w: SEG, h: bar.h } : { x: bar.l + bar.w / 2 - g.l, y: bar.t + x - g.t, w: bar.w, h: SEG };
    const ring = { x: g.w / 2 + ringX, y: g.h / 2, w: RING, h: RING };
    const c = open ? mix(chip, ring, 1 - (1 - p) ** 3 * (1 + 3 * p)) : mix(ring, chip, 1 - (1 - p) ** 3);
    // 展开：落到头像上之前一直看得见，最后两成和淡进来的转圈交接；缩回：头像淡掉时出现，落到条上前和条上的色块交接。
    const opacity = open ? Math.min(1, (1 - p) / 0.2) : Math.min(1, p / 0.12, (1 - p) / 0.08);
    const end = i === 0 || i === frames;
    return { offset: p, left: `${c.x - c.w / 2}px`, top: `${c.y - c.h / 2}px`, width: `${c.w}px`, height: `${c.h}px`, borderRadius: `${Math.min(c.w, c.h) / 2}px`, opacity, ...(end && { boxShadow: `inset 0 0 0 2.5px ${colors[i ? 1 : 0]}` }) };
  });
}
