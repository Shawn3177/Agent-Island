// 窗口摆在哪（core/layout.mjs）：随机的显示器和位置。用户那两块屏幕上每个整数坐标都走一遍的在 test/proofs.test.mjs。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BAR_ROOM, DEFAULT_POSITION, dropPosition, floatLayout, floatPosition, layoutFor, pickDisplay, SNAP, undockPosition, validPosition, WIN } from '../core/layout.mjs';
import { forAll } from './helpers.mjs';

const PILL = 40;
/** 胶囊在屏幕上的位置：横向中心（离窗口边不够时界面往里收，这里是没收之前的）和上沿。 */
const pillX = (l) => l.bounds.x + l.pillX;
const pillTop = (l, h = PILL) => (l.dir === 'down' ? l.bounds.y + l.pillGap : l.bounds.y + l.bounds.height - l.pillGap - h);

const someDisplay = (r, id = 1) => {
  const bounds = { x: r.int(-4000, 4000), y: r.int(-3000, 3000), width: r.int(1024, 5120), height: r.int(960, 2880) };
  const bar = r.pick([0, 0, 40, 48, 72]);
  return { id, bounds, workArea: { ...bounds, height: bounds.height - bar } };
};

test('自由停放：窗口横向不出屏幕；上半屏往下开、下半屏往上开；胶囊外留够阴影的地方，离屏幕边不够就到屏幕边为止', () =>
  forAll(3000, (r) => {
    const d = someDisplay(r);
    const b = d.bounds;
    const pos = { x: r.pick([r.real(0, 1), 0, 1, -0.5, 1.5]), y: r.pick([r.real(0, 1), 0, 0.5, 1, 2]) };
    const l = floatLayout(pos, d);
    assert.deepEqual([l.mode, l.dir, l.bounds.width, l.bounds.height], ['float', pos.y > 0.5 ? 'up' : 'down', WIN.width, WIN.height]);
    assert.ok(l.bounds.x >= b.x && l.bounds.x + WIN.width <= b.x + b.width);
    const [top, bottom] = [pillTop(l), pillTop(l) + PILL];
    assert.ok(top >= b.y && bottom <= b.y + b.height, '胶囊在屏幕里');
    const [room, screenRoom] = l.dir === 'down' ? [l.pillGap, top - b.y] : [l.pillGap, b.y + b.height - bottom];
    assert.equal(room, Math.min(30, screenRoom), '阴影那一侧');
    assert.ok(l.dir === 'down' ? l.bounds.y >= b.y : l.bounds.y + WIN.height <= b.y + b.height, '阴影那一侧窗口不伸到别的屏幕上');
    // 面板能用的高度：窗口伸出屏幕可用区域的那段不算。
    const wa = d.workArea;
    assert.ok(l.bounds.y + l.room.top >= wa.y && l.bounds.y + l.room.bottom <= wa.y + wa.height);
    assert.ok(l.room.top === 0 || l.bounds.y + l.room.top === wa.y);
    assert.ok(l.room.bottom === WIN.height || l.bounds.y + l.room.bottom === wa.y + wa.height);
  }));

test('拖着走：胶囊中心在哪，放回去还在哪（差不到 1 像素）；换了屏幕也一样', () =>
  forAll(3000, (r) => {
    const d = someDisplay(r);
    const b = d.bounds;
    const h = r.pick([30, 34, PILL]);
    const [cx, cy] = [b.x + r.int(0, b.width), b.y + r.int(h / 2 + 6, b.height - h / 2 - 6)];
    const l = floatLayout(floatPosition(cx, cy, h, d), d);
    assert.ok(Math.abs(pillX(l) - cx) <= 1 && Math.abs(pillTop(l, h) + h / 2 - cy) <= 1, `${[cx, cy, h]} → ${[pillX(l), pillTop(l, h) + h / 2]}`);
  }));

test('贴边：缩着和滑出来是同一个窗口；进度条整条（连柔光）在窗口和屏幕里、对着胶囊；贴着的那一侧就是屏幕边', () =>
  forAll(3000, (r) => {
    const d = someDisplay(r);
    const b = d.bounds;
    const edge = r.pick(['top', 'left', 'right']);
    const pos = { edge, along: r.pick([r.real(0, 1), 0, 1, -3, 4]) };
    const [dock, peek] = [layoutFor(pos, d), layoutFor(pos, d, true)];
    assert.deepEqual({ ...dock, mode: 'peek' }, peek, '换窗口那一下没法过渡');
    assert.equal(dock.mode, 'dock');
    // 进度条长 72、粗 5，外面 10 像素柔光；贴着屏幕边的那一侧不算。
    const [cx, cy] = [peek.bounds.x + peek.bar.x, peek.bounds.y + peek.bar.y];
    const box = edge === 'top' ? [cx - 46, cy, cx + 46, cy + 15] : [edge === 'left' ? cx : cx - 15, cy - 46, edge === 'left' ? cx + 15 : cx, cy + 46];
    for (const a of [b, peek.bounds]) assert.ok(box[0] >= a.x && box[1] >= a.y && box[2] <= a.x + a.width && box[3] <= a.y + a.height, `${edge} ${pos.along}`);
    if (edge === 'top') assert.deepEqual([peek.bounds.y, pillX(peek)], [b.y, cx]);
    else {
      assert.equal(cx, edge === 'left' ? b.x : b.x + b.width);
      assert.equal(pillTop(peek) + PILL / 2, cy);
    }
    assert.ok(pillTop(peek) >= b.y && pillTop(peek) + PILL <= b.y + b.height);
    const [size, at] = edge === 'top' ? [b.width, cx - b.x] : [b.height, cy - b.y];
    const want = Math.max(BAR_ROOM, Math.min(size - BAR_ROOM, pos.along * size));
    assert.ok(Math.abs(at - want) <= 1, '沿着边的位置就是记下的比例');

    // 关掉"贴边隐入"：就地展开，胶囊不跳（左右边只看高度：展开后往屏幕里收）。
    const after = floatLayout(undockPosition({ display: 1, ...pos }, d), d);
    assert.ok(Math.abs(pillTop(after) - pillTop(peek)) <= 1);
    if (edge === 'top') assert.ok(Math.abs(pillX(after) - pillX(peek)) <= 1);
    else assert.equal(after.bounds.x, peek.bounds.x);
  }));

test('松手：推到上、左、右的外边才贴；旁边接着另一块屏幕的那一段不贴；底边不贴；关掉贴边都不贴', () =>
  forAll(4000, (r) => {
    const d = someDisplay(r);
    const b = d.bounds;
    // 旁边再放一两块屏幕：紧挨着某条边（错开多少随机），或者离着一点。
    const near = r.list(0, 2, (i) => {
      const o = someDisplay(r, 2 + i);
      const gap = r.pick([0, 0, 0, 1, 50]);
      const side = r.pick(['top', 'left', 'right', 'bottom']);
      const slide = (from, len, mine) => r.int(from - mine + 1, from + len - 1);
      if (side === 'left' || side === 'right') Object.assign(o.bounds, { x: side === 'left' ? b.x - o.bounds.width - gap : b.x + b.width + gap, y: slide(b.y, b.height, o.bounds.height) });
      else Object.assign(o.bounds, { x: slide(b.x, b.width, o.bounds.width), y: side === 'top' ? b.y - o.bounds.height - gap : b.y + b.height + gap });
      return o;
    });
    const span = (from, size) => r.pick([from + r.int(0, SNAP), from + size - 1 - r.int(0, SNAP), from + r.int(0, size - 1)]);
    const p = { x: span(b.x, b.width), y: span(b.y, b.height) };
    const drop = dropPosition(p, p.x, p.y, PILL, d, r.shuffle([d, ...near]));
    const covered = (x, y) => near.some(({ bounds: o }) => x >= o.x && x < o.x + o.width && y >= o.y && y < o.y + o.height);
    const open = { top: p.y - b.y < SNAP && !covered(p.x, b.y - 1), left: p.x - b.x < SNAP && !covered(b.x - 1, p.y), right: b.x + b.width - p.x <= SNAP && !covered(b.x + b.width, p.y) };
    assert.equal(drop.edge, Object.keys(open).find((e) => open[e]) ?? null);
    assert.equal(drop.display, 1);
    assert.deepEqual(validPosition(drop), drop, '存下来再读还是它');
    assert.equal(dropPosition(p, p.x, p.y, PILL, d, [d, ...near], { dock: false }).edge, null);
  }));

test('记下的显示器拔掉了用主屏；位置写坏了按默认的来，不能因为它打不开', () => {
  const [a, b] = [{ id: 1 }, { id: 2 }];
  assert.deepEqual([pickDisplay([a, b], 2, a), pickDisplay([a], 2, a), pickDisplay([a, b], null, a)], [b, a, a]);
  for (const bad of [null, {}, 'x', { edge: 'bottom', along: 0, x: 0, y: 0 }, { edge: null, along: 0, x: '1', y: 0 }, { edge: 'top', x: 0, y: 0 }]) assert.deepEqual(validPosition(bad), DEFAULT_POSITION);
  assert.notEqual(validPosition(null), DEFAULT_POSITION, '给的是一份新的，改它不会改到默认值');
});
