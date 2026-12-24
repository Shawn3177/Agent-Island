// 界面的三个纯函数模块：内容（ui/pages.js）、就地更新（ui/patch.js）、位置和飞行路线（ui/motion.js），和它们跟样式表的约定。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { barRect, bezier, chaseKeys, chasePhase, chaseX, CHASE_MS, CLOSE_DELAY, CLOSE_MS, flightKeys, OPEN_MS, pillRect, SEG } from '../ui/motion.js';
import { answerInner, avatarsInner, chaseInner, confirmKey, doneInner, esc, flashInner, menuInner, PAGE_DEPTH, pageInner, pageKey, setStrings, twoStep, urgentInner } from '../ui/pages.js';
import { patchChildren } from '../ui/patch.js';
import { STRINGS } from '../core/i18n.mjs';
import { layoutFor, WIN } from '../core/layout.mjs';
import { VENDORS } from '../core/model.mjs';
import { PROVIDERS } from '../core/providers.mjs';
import { code, forAll, source } from './helpers.mjs';
import { layoutOf, parse, someSettings, someWorld } from './page.mjs';

const all = (n) => [n, ...n.children.flatMap(all)];
const keysIn = (file, from) => {
  const text = code(file);
  const body = text.slice(text.indexOf(from), text.indexOf('\n};', text.indexOf(from)));
  return [...body.matchAll(/^ {2}(?:async )?(\w+)(?:\(|:|,)/gm)].map((m) => m[1]);
};
const AGENT_ACTS = keysIn('main.mjs', 'const AGENT_ACTS = {');
const ACTS = [...keysIn('ui/island.js', 'const ACTS = {'), ...AGENT_ACTS];
const SWITCHES = [...keysIn('main.mjs', 'const SWITCH = {'), ...PROVIDERS.map((p) => `agent.${p.vendor}`), 'show.gemini', 'show.grok'];
const LISTS = { lang: ['system', 'zh', 'en'], theme: ['system', 'dark', 'light'], page: Object.keys(PAGE_DEPTH) };

/** 一段模板该守的规矩（写了 style、没转义、标签没配上在 parse 里就报错了）。 */
function wellFormed(html) {
  const root = parse(html);
  assert.doesNotMatch(html, /undefined|NaN|\[object|\{\w+\}/);
  for (const n of all(root)) {
    const keys = n.children.map((c) => c.getAttribute('data-k')).filter(Boolean);
    assert.equal(new Set(keys).size, keys.length, `同一层的 data-k 重了，就地更新会认错：${keys}`);
    const { act, ans, key, vendor, what } = n.dataset;
    if (act != null) {
      assert.ok(ACTS.includes(act), `点了没反应：data-act="${act}" 在 ui/island.js 的 ACTS 里没有`);
      if (act === 'set') assert.ok(SWITCHES.includes(key) && ['on', 'off'].includes(what), `主进程不认得这个开关：${key}`);
      if (LISTS[act]) assert.ok(LISTS[act].includes(key), `${act} ${key}`);
      if (['jump', 'answer', 'dismiss'].includes(act)) assert.ok(key);
      if (['detail', 'agent', 'login', 'logout', 'relogin', 'open', 'install', 'howto', 'update', 'remove'].includes(act)) assert.ok(PROVIDERS.some((p) => p.vendor === vendor), `${act} 没写是哪一家`);
    }
    if (ans != null) assert.ok(act == null && ['pick', 'multi', 'prev', 'next', 'out', 'allow', 'deny'].includes(ans), '答题卡里的按钮用 data-ans（松手时生效）');
    // 按钮要念得出来：有字，或者写了 aria-label。
    if (n.nodeName === 'BUTTON') assert.ok(n.textContent.replace(/[\s↻]/g, '') || n.getAttribute('aria-label'), `按钮没有名字：${html.slice(0, 200)}`);
    if (n.nodeName === 'IMG') assert.ok(existsSync(new URL(`../ui/${n.getAttribute('src')}`, import.meta.url)) && n.getAttribute('alt') != null);
    if (n.nodeName === 'SOURCE') assert.ok(existsSync(new URL(`../ui/${n.getAttribute('srcset')}`, import.meta.url)));
    if (n.getAttribute('fill') || n.getAttribute('stroke')) for (const a of ['fill', 'stroke']) assert.ok([null, 'none', 'currentColor'].includes(n.getAttribute(a)), 'SVG 不写颜色：用 class，颜色在 island.css');
  }
  return root;
}

test('智能体那几个动作：页面发得出来的，主进程都接得住，一个不多一个不少', () => {
  const [, sent] = /fromEntries\(\[([^\]]+)\]\.map\(\(what\) => \[what, agentDo/.exec(code('ui/island.js'));
  assert.deepEqual([...sent.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), AGENT_ACTS.toSorted());
});

test('没装的：能装的给"安装"，装不了的写明缺什么、给"官网教程"；没装成的写出来，详情页两条路都给；正在装的不能再点', () =>
  forAll(200, (r) => {
    const lang = r.pick(['zh', 'en']);
    setStrings(STRINGS[lang]);
    const s = someSettings(r, lang);
    const p = r.pick(s.providers);
    Object.assign(p, r.pick([{ state: 'missing', busy: null }, { state: 'installing', busy: 'installing' }]), { product: undefined, version: null, update: undefined, relogin: false, logout: false, canInstall: r.bool(), failed: r.pick([undefined, 'install_failed']) });
    if (p.busy) Object.assign(p, { canInstall: true, failed: undefined });
    s.agents = [p.vendor];
    const page = (name) => parse(pageInner(name, someWorld(r, Date.now()).view(lang), s, { detail: p.vendor }, Date.now()));
    const acts = (root) => root.querySelectorAll('[data-act]').map((b) => b.dataset.act).filter((a) => ['install', 'howto', 'login', 'open'].includes(a));
    const [list, detail] = [page('agents'), page('detail')];
    const want = p.busy ? [] : p.canInstall ? ['install'] : ['howto'];
    // Codex 桌面版用户的那一行右边是会话开关，装在详情页里装。
    assert.deepEqual(acts(list), p.vendor === 'codex' && s.codexSeen ? [] : want);
    assert.deepEqual(acts(detail), p.failed && p.canInstall ? ['install', 'howto'] : want);
    for (const root of [list, detail]) {
      assert.equal(root.textContent.includes(STRINGS[lang].installing), Boolean(p.busy));
      assert.equal(root.textContent.includes(STRINGS[lang].install_failed), Boolean(p.failed));
      if (!p.busy && !p.failed && !p.canInstall && !(p.vendor === 'codex' && s.codexSeen)) assert.ok(root.textContent.includes(STRINGS[lang].need_node));
    }
  }));

test('每一页、每一层、菜单：随便什么状态，模板都写得规矩——转义了、没有 style 和颜色、点得到的都有人接、每个按钮都念得出来', () =>
  forAll(250, (r) => {
    const lang = r.pick(['zh', 'en']);
    setStrings(STRINGS[lang]);
    const now = Date.now();
    const v = someWorld(r, now).view(lang);
    const s = someSettings(r, lang);
    const check = wellFormed;
    for (const x of [...v.waits.map((w) => ({ ...w, type: 'wait' })), ...v.stops.map((w) => ({ ...w, type: 'stop' }))]) {
      const text = check(urgentInner(x, r.int(0, 3), r.bool())).textContent;
      assert.ok(text.includes(x.title) && text.includes(x.text), '用户的原文一个字不改');
    }
    for (const d of v.done) assert.ok(check(doneInner(d)).textContent.includes(d.text));
    check(flashInner({ who: 'Claude', title: r.text(0, 9), label: r.text(0, 9) }));
    check(avatarsInner(v.avatars, r.bool()));
    check(chaseInner(v.avatars.map((a) => a.vendor)));
    check(menuInner(v, s, r.bool()));
    for (const w of v.waits.filter((x) => x.answer)) checkCard(w, r, check);
    for (const page of Object.keys(PAGE_DEPTH)) {
      const ui = { page: page === 'main' || page === 'agent' ? null : page, agent: page === 'agent' ? r.pick(Object.keys(v.agents)) : null, detail: r.pick(s.providers).vendor, detailFrom: r.pick(['main', 'agents']), confirm: null };
      if (page === 'agent' && !ui.agent) continue;
      assert.equal(pageKey(v, s, ui), page);
      if (page === 'detail' && r.bool()) ui.confirm = confirmKey(r.pick(['logout', 'relogin', 'remove']), s.providers.find((p) => p.vendor === ui.detail));
      const root = check(pageInner(page, v, s, ui, now));
      // 每一家在每种登录状态下都有事可做，不会点进去什么都没有。
      if (page === 'agents') for (const vendor of s.agents) assert.ok(root.querySelector(`[data-k="pm-${vendor}"]`));
      if (page === 'main') for (const [list, kind] of [['waits', 'wait'], ['stops', 'stop'], ['working', 'run'], ['done', 'done']]) assert.equal(root.querySelectorAll(`.row.${kind}`).length, v[list].length, '有几件列几行');
      if (page === 'detail') checkUpdate(root, s.providers.find((p) => p.vendor === ui.detail));
    }
  }));

/** 答题卡：批准的原文整段都在；选择题每个选项和它的说明都在；"进入"只在能跳的时候有，写着进入谁、带它的 logo。 */
function checkCard(w, r, check) {
  const a = w.answer;
  const others = r.int(0, 2);
  const q = a.form ? r.int(0, a.form.length - 1) : 0;
  const picks = (a.form ?? []).map((f) => r.some(f.options.map((_, i) => i), 0.4).slice(0, f.multi ? 9 : 1));
  const root = check(answerInner(w, { q, picks }, others));
  assert.equal(root.querySelectorAll('[data-act]').length, 0, '答题卡里的按钮一律松手才生效');
  const out = root.querySelector('.aout');
  assert.equal(Boolean(out), w.jumpable);
  if (out) assert.ok(out.querySelector('img') && /进入|Open/.test(out.textContent));
  assert.equal(Boolean(root.querySelector('[data-ans="next"]')), others > 0);
  if (!a.form) {
    const box = root.querySelector(a.plan != null ? '.aplan' : '.acode');
    assert.equal(box.getAttribute('tabindex'), '0', '键盘能走到、能滚');
    if (a.plan == null) assert.equal(box.textContent, a.detail, '要批准的原文一个字不少');
    else assert.ok(a.plan.endsWith(box.textContent) && `${w.text}${box.textContent}`.length >= a.plan.replace(/^#+[ \t]*/, '').trim().length - 80);
    assert.deepEqual(root.querySelectorAll('[data-ans]').map((b) => b.dataset.ans).slice(-2), ['deny', 'allow']);
    return;
  }
  const f = a.form[q];
  const opts = root.querySelectorAll('[data-ans="pick"]');
  assert.equal(opts.length, f.options.length);
  f.options.forEach((o, i) => assert.ok(opts[i].textContent.includes(o.label) && opts[i].textContent.includes(o.desc) && opts[i].dataset.i === String(i), '说明写在自己那个选项下面'));
  assert.equal(Boolean(root.querySelector('[data-ans="prev"]')), q > 0);
  const submit = root.querySelector('[data-ans="multi"]');
  assert.equal(Boolean(submit), f.multi);
  if (submit) assert.equal(submit.hasAttribute('disabled'), picks[q].length === 0, '一个都没选不能交');
}

/** 会改东西的按钮不能名不副实："检查更新"只再查一次，不装。 */
function checkUpdate(root, p) {
  const b = root.querySelector('[data-k="d-up"]');
  if (!b || b.nodeName !== 'BUTTON') return;
  const { zh, en } = STRINGS;
  assert.equal(b.dataset.act, [zh.check_update, en.check_update].includes(b.textContent) ? 'check' : 'update');
  if (b.dataset.act === 'update') assert.ok(p.update);
}

test('转义：随便什么字，放在属性里、放在文字里，读出来都还是原来那些字', () =>
  forAll(500, (r) => {
    const x = r.text(0, 20);
    const [n] = parse(`<b title="${esc(x)}">${esc(x)}</b>`).childNodes;
    assert.deepEqual([n.getAttribute('title'), n.textContent], [x, x]);
    assert.doesNotMatch(esc(x), /[<>"']/);
  }));

test('点两下才做的：退出登录、移出、会先清掉旧登录的重新登录；确认绑着第一下时看到的账号', () => {
  const p = { vendor: 'codex', method: 'chatgpt', loginClears: true };
  assert.deepEqual(['logout', 'remove', 'relogin', 'login', 'open', 'update'].map((a) => twoStep(a, p)), [true, true, true, false, false, false]);
  assert.equal(twoStep('relogin', { ...p, loginClears: false }), false);
  const keys = [confirmKey('logout', p), confirmKey('logout', { ...p, email: 'a@b.c' }), confirmKey('logout', { ...p, vendor: 'claude' }), confirmKey('remove', p)];
  assert.equal(new Set(keys).size, 4);
});

// ---------- 就地更新 ----------

const TAGS = ['div', 'span', 'button'];
const tree = (r, depth = 0) =>
  r.list(0, 4, () => r.int(0, 9)).filter((k, i, a) => a.indexOf(k) === i).map((k) => {
    if (r.bool(0.2)) return r.text(1, 5).replace(/[<&]/g, '.');
    const tag = r.pick(TAGS);
    const key = r.bool(0.7) ? ` data-k="${tag}${k}"` : '';
    return `<${tag}${key}${r.bool() ? ` class="c${r.int(0, 3)}"` : ''}${r.bool(0.3) ? ' hidden' : ''}>${depth < 3 ? tree(r, depth + 1) : ''}</${tag}>`;
  }).join('');
const show = (n) => (n.nodeType === 1 ? `<${n.nodeName} ${n.attributes.filter((a) => a.name !== 'style').map((a) => `${a.name}=${a.value}`).sort()}>${n.childNodes.map(show).join('')}</>` : n.nodeValue);

test('就地更新：更新完和新内容一样；先后没变的元素（按 data-k）还是原来那个，代码设的样式留着', () =>
  forAll(1500, (r) => {
    const [a, b] = [tree(r), tree(r)];
    const root = parse(a);
    const old = new Map(root.children.filter((n) => n.dataset.k).map((n) => [n.dataset.k, n]));
    for (const n of old.values()) n.setAttribute('style', 'x');
    const next = parse(b);
    const want = next.childNodes.map(show).join('');
    patchChildren(root, next);
    assert.equal(root.childNodes.map(show).join(''), want, `${a} → ${b}`);
    // 新旧两边都有、而且按先后依次对得上的那些键：从前往后贪心地留。
    let at = -1;
    const order = [...old.keys()];
    for (const n of root.children) {
      const i = order.indexOf(n.dataset.k ?? '');
      if (i <= at) continue;
      at = i;
      assert.equal(n, old.get(n.dataset.k), `${n.dataset.k} 被换掉了：过渡会断、转圈从头开始`);
      assert.equal(n.getAttribute('style'), 'x');
    }
    const same = root.childNodes.slice();
    patchChildren(root, parse(b));
    assert.deepEqual(root.childNodes.map((n, i) => n === same[i]), same.map(() => true), '内容没变就一个都不动');
  }));

// ---------- 位置和飞行 ----------

const css = source('ui/island.css').replace(/\/\*[\s\S]*?\*\//g, '');

test('飞行用的曲线、时长和样式表里胶囊的过渡一致（改一边要改另一边）', () => {
  const value = (name) => new RegExp(`${name}:\\s*([^;]+);`).exec(css)[1].trim();
  const numbers = (text) => /\(([^)]+)\)/.exec(text)[1].split(',').map(Number);
  const motion = code('ui/motion.js');
  for (const [name, js] of [['--spring', 'SPRING'], ['--settle', 'SETTLE']]) assert.deepEqual(numbers(value(name)), numbers(new RegExp(`const ${js} = bezier\\([^)]+\\)`).exec(motion)[0]));
  assert.equal(value('--dur'), `${OPEN_MS}ms`);
  const short = (ms) => String(ms / 1000).replace(/^0/, '').replace('.', '\\.');
  const back = new RegExp(`${short(CLOSE_MS)}s var\\(--settle\\) ${short(CLOSE_DELAY)}s`);
  for (const what of ['width', 'height', 'left', 'top', 'bottom']) assert.match(css, new RegExp(`${what} ${back.source}`), `缩回时 ${what} 的过渡`);
});

test('缓动曲线：和 CSS 的一样过起点终点、一路单调（弹性的除外），和逐段细分算出来的一致', () => {
  for (const [x1, y1, x2, y2] of [[0.34, 1.56, 0.64, 1], [0.32, 0.72, 0, 1], [0.45, 0.05, 0.55, 0.95], [0, 0, 1, 1]]) {
    const f = bezier(x1, y1, x2, y2);
    assert.ok(Math.abs(f(0)) < 1e-9 && Math.abs(f(1) - 1) < 1e-9);
    const point = (a, b, s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
    for (let i = 0; i <= 1000; i++) {
      const s = i / 1000;
      assert.ok(Math.abs(f(point(x1, x2, s)) - point(y1, y2, s)) < 1e-3, `${[x1, y1, x2, y2]} 在 ${s}`);
    }
  }
});

test('条上的色块：从条外进、到条外出，一圈里不倒退、不跳；在跑的几家错开，先来后来位置都对得上', () => {
  assert.ok(chaseX(0) <= -SEG + 1e-9 && chaseX(1) >= 72);
  for (let i = 1; i <= 2000; i++) {
    const step = chaseX(i / 2000) - chaseX((i - 1) / 2000);
    assert.ok(step >= 0 && step < 0.12, `第 ${i} 步走了 ${step}`);
  }
  // 交给浏览器跑的关键帧和这里算的是同一条路：小环起飞、落地都按这里算。
  const [a, b] = chaseKeys('X');
  const [from, to] = [a, b].map((k) => Number(/^translateX\((.+)px\)$/.exec(k.transform)[1]));
  const ease = bezier(.../^cubic-bezier\((.+)\)$/.exec(a.easing)[1].split(',').map(Number));
  for (let i = 0; i <= 100; i++) assert.ok(Math.abs(from + (to - from) * ease(i / 100) - chaseX(i / 100)) < 1e-6);
  for (const v of Object.keys(VENDORS)) assert.ok(Math.abs(chasePhase(v, 5) - chasePhase(v, 5 + CHASE_MS)) < 1e-9);
  assert.equal(new Set(Object.keys(VENDORS).map((v) => chasePhase(v, 0))).size, Object.keys(VENDORS).length);
});

const win = { w: WIN.width, h: WIN.height };
test('小环的路线：起止正好落在条上的色块和头像的转圈上，中间一直连着、不跳', () =>
  forAll(600, (r) => {
    const edge = r.pick(['top', 'left', 'right']);
    const L = layoutOf({ edge, along: r.real(0, 1) }, true);
    const bar = barRect(L, win, false);
    const pill = pillRect(L, win, r.int(120, 540), 40);
    const open = r.bool();
    const total = open ? OPEN_MS : CLOSE_DELAY + CLOSE_MS;
    const t0 = r.real(0, 1e7);
    const vendor = r.pick(Object.keys(VENDORS));
    const phase = (t) => chasePhase(vendor, t0 + t);
    const ringX = r.int(-80, 80);
    const keys = flightKeys({ open, from: open ? bar : pill, to: open ? pill : bar, bar, along: edge === 'top', ringX, phase, colors: ['a', 'b'] });
    const px = (k, host) => ({ x: Number.parseFloat(k.left) + Number.parseFloat(k.width) / 2 + host.l, y: Number.parseFloat(k.top) + Number.parseFloat(k.height) / 2 + host.t, w: Number.parseFloat(k.width), h: Number.parseFloat(k.height) });
    const seg = (at) => {
      const x = chaseX(phase(at)) + SEG / 2;
      return edge === 'top' ? { x: bar.l + x, y: bar.t + bar.h / 2, w: SEG, h: bar.h } : { x: bar.l + bar.w / 2, y: bar.t + x, w: bar.w, h: SEG };
    };
    const ring = { x: pill.l + pill.w / 2 + ringX, y: pill.t + pill.h / 2, w: 28.5, h: 28.5 };
    const near = (a, b, what) => assert.ok(['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.01), `${what}：${JSON.stringify([a, b])}`);
    if (open) near(px(keys[0], bar), seg(0), '起步在色块上');
    else near(px(keys.at(-1), bar), seg(total), '落到色块上');
    near(open ? px(keys.at(-1), pill) : px(keys[0], pill), ring, '套住头像的转圈');
    for (let i = 1; i < keys.length; i++) {
      assert.ok(Math.abs(Number.parseFloat(keys[i].left) - Number.parseFloat(keys[i - 1].left)) < 60 && keys[i].opacity >= 0 && keys[i].opacity <= 1);
      assert.ok(keys[i].offset > keys[i - 1].offset);
    }
    assert.deepEqual([keys[0].offset, keys.at(-1).offset], [0, 1]);
  }));

test('胶囊、进度条整个在窗口里', () =>
  forAll(1000, (r) => {
    const d = { id: 1, bounds: { x: 0, y: 0, width: r.int(1024, 3840), height: r.int(960, 2160) } };
    const { bounds: _, ...L } = layoutFor({ edge: r.pick([null, 'top', 'left', 'right']), along: r.real(0, 1), x: r.real(0, 1), y: r.real(0, 1) }, d, r.bool());
    const boxes = [pillRect(L, win, r.int(60, 540), r.pick([30, 40, 60])), ...(L.edge ? [barRect(L, win, r.bool())] : [])];
    for (const b of boxes) assert.ok(b.l >= 0 && b.t >= 0 && b.l + b.w <= win.w && b.t + b.h <= win.h, JSON.stringify([L, b]));
  }));

// ---------- 样式表 ----------

test('颜色只在 island.css 开头的深浅两套里定，两套的名字一一对应；页面脚本里不写颜色', () => {
  const dark = /^:root \{([\s\S]*?)\n\}/m.exec(css)[1];
  const light = /@media \(prefers-color-scheme: light\) \{\s*:root \{([\s\S]*?)\n  \}/.exec(css)[1];
  const names = (block) => [...block.matchAll(/(--[\w-]+):/g)].map((m) => m[1]).filter((n) => !['--spring', '--dur', '--settle'].includes(n)).sort();
  assert.ok(names(light).length > 30);
  assert.deepEqual(names(light), names(dark), '深色里加了一个颜色名，浅色里也要给它一个值');
  const COLOR = /#[0-9a-fA-F]{3,8}\b|(?:rgb|hsl)a?\([^)]*\)/g;
  assert.deepEqual(css.replace(dark, '').replace(light, '').match(COLOR) ?? [], [], '颜色写进开头两段，样式里用 var(--名字)，要半透明用 color-mix');
  for (const f of ['ui/island.js', 'ui/pages.js', 'ui/motion.js']) assert.deepEqual(code(f).match(COLOR) ?? [], [], `${f} 里不写颜色`);
  for (const [, name] of css.matchAll(/var\((--[\w-]+)/g)) assert.ok(css.includes(`${name}:`) || code('ui/island.js').includes(`'${name}'`), `样式里用了没定的 ${name}`);
});

test('每家都有 logo 和深浅两套颜色', () => {
  for (const { vendor } of PROVIDERS) assert.equal(css.split(`--${vendor}:`).length - 1, 2, `${vendor} 要在深浅两段各给一个颜色`);
});
