// 整个页面（ui/island.js）在假的页面环境里真的跑：鼠标、键盘、主程序推来的东西随便怎么来，该守的都守住。
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createState } from '../core/model.mjs';
import { STRINGS } from '../core/i18n.mjs';
import { layoutFor, WIN } from '../core/layout.mjs';
import { code, forAll, random, T0 } from './helpers.mjs';
import { chasePhase } from '../ui/motion.js';
import { clock, fire, openIsland, settle, someSettings, someWorld } from './page.mjs';

const list = (name) => [...new RegExp(`const ${name} = \\[([^\\]]+)\\]`).exec(code('shell/js/page.js'))[1].matchAll(/'([\w-]+)'/g)].map((m) => m[1]);
const SEND = list('SEND');
beforeEach(() => clock(T0));
afterEach(() => mock.timers.reset());

/** 固定的一份：什么都没有的世界，再按需要加。 */
const world = (view = {}, r = random(1)) => {
  const w = { ...someWorld(r), state: createState(), more: view };
  w.view = (lang) => ({ small: { type: 'idle', text: '', note: '' }, avatars: [], waits: [], stops: [], working: [], done: [], today: [], agents: {}, quota: {}, muted: false, lang, ...w.more });
  w.holds = { answer: () => true };
  return w;
};
const settingsOf = (more = {}) => ({ ...someSettings(random(5)), agents: ['claude', 'codex'], hooks: true, hooksBusy: false, hooksFailed: false, ...more });
const waitFor = (id, answer, more) => ({ key: `claude:${id}`, id, title: `会话${id}`, vendor: 'claude', jumpable: true, label: '等你', head: '等你批准', text: '要运行 ls', since: T0, time: '1 分', answer, ...more });
const APPROVE = (id) => ({ id, detail: 'ls -la', why: null });
const form = (...qs) => qs.map(([multi, n], q) => ({ q: `第${q}题`, multi, options: Array.from({ length: n }, (_, i) => ({ label: `选${q}${i}`, desc: '' })) }));
const doneOf = (id) => ({ key: `claude:${id}`, id, title: id, vendor: 'claude', jumpable: true, text: '好了', time: '刚刚', chips: [], helped: '' });
const avatar = (vendor, running) => ({ vendor, mark: vendor[0], running, count: 0 });
const open = (view, more = {}) => openIsland({ world: world(view), settings: settingsOf(), ...more });

// ---------- 随便怎么折腾 ----------

/** 每做一步之后都成立的。 */
function steady(m) {
  const docked = m.position.edge && !m.peeking && !m.drag;
  const shown = m.shown();
  assert.equal(shown.length, docked ? 0 : 1, `胶囊里不多不少一层：${shown}`);
  for (const k of ['small', 'urgent', 'answer', 'done']) assert.equal(m.el(k).inert, !shown.includes(k), '藏起来的层点不到、读屏也读不到');
  for (const id of ['panel', 'menu']) assert.equal(m.el(id).inert, !m.open(id));
  if (docked) assert.ok(!m.open('panel') && !m.open('menu'), '缩在边上时什么都不开着');
  if (m.keyboard) assert.ok(docked || m.open('panel') || m.open('menu') || ['answer', 'done'].includes(shown[0]), '接着键盘却什么都没开着：会吞掉用户打的字');
  assert.equal(m.el('island').classList.contains('kb'), m.keyboard);
  for (const [channel] of m.sent) assert.ok(SEND.includes(channel), `page.js 不放行 ${channel}`);
  // 一直在动的：看得见的个个在动，看不见的、已经拿走的一个都不动；走到哪只看几点，换了内容、换了元素也不从头开始。
  const seen = [m.el(shown[0] ?? 'chase'), ...(m.open('panel') ? [m.el('panel')] : [])].flatMap((x) => x.querySelectorAll('.spin, .seg'));
  const on = going(m);
  assert.deepEqual(new Set(on.map((a) => a.el)), new Set(seen));
  assert.equal(on.length, seen.length, '一个元素只有一个动画');
  const t = performance.now();
  for (const { el, keys, how, at } of on.map((a) => ({ ...a, at: a.at(t) }))) {
    const v = el.dataset.v;
    const off = Math.abs(at - (v ? chasePhase(v, t) : (t / 1200) % 1));
    assert.ok(Math.min(off, 1 - off) * how.duration < 17, `和这会儿该在的地方差不到一步：${at}`);
    assert.equal(/^steps\((\d+)\)$/.exec(how.easing)[1] / how.duration, 60 / 1000, '一秒 60 步');
    assert.ok(keys[0].transform.startsWith(!v ? 'rotate' : m.position.edge === 'top' ? 'translateX' : 'translateY'), '贴上边横着跑，贴两侧竖着跑');
  }
}
/** 这会儿正在动的转圈、色块。 */
const going = (m) => m.doc.motions.filter((a) => a.how.iterations === Infinity && a.playState === 'running');

test('随便点、随便按键、状态随便来：每一步都守规矩；鼠标走开、键盘交回以后，除了固定住的面板全都收干净', () =>
  forAll(140, async (r) => {
    mock.timers.reset();
    clock(T0);
    const lang = r.pick(['zh', 'en']);
    const m = await openIsland({ world: someWorld(r), settings: someSettings(r, lang), lang, position: { edge: r.pick([null, 'top', 'left', 'right']), y: r.pick([0, 0.9]) } });
    steady(m);
    const replied = [];
    const OPS = {
      click: async () => (r.bool(0.9) ? m.click(r.pick(m.reachable('[data-act], [data-ans], #pill, .title, .gh, #dock, .menu'))) : m.reachable('[data-act]').at(0)?.click()),
      right: () => m.click(r.pick(m.reachable('[data-act], .title, #pill, #dock')), { button: 2, clientX: r.int(0, 720), clientY: r.int(0, 960) }),
      move: () => m.move(r.pick([null, m.doc.body, ...m.reachable('*')])),
      cursor: () => m.on('cursor', r.pick([-1, 300]), 20, m.passing),
      view: () => ((replied.push(...m.world.replies), (m.world = someWorld(r))), m.push()),
      settings: () => ((m.settings = someSettings(r, lang)), m.sendSettings()),
      wait: () => m.wait(r.pick([50, 450, 2000, 11_000])),
      hotkey: () => m.hotkey(),
      key: () => m.key(r.pick(['1', '2', '5', 'Enter', ' ', 'Escape', 'Backspace', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'Tab', 'x']), { repeat: r.bool(0.2), ctrlKey: r.bool(0.1) }),
      blur: () => m.keyboard && ((m.keyboard = false), m.on('keyboard-off')),
      tray: () => m.on('open-settings'),
      async drag() {
        m.move(m.el('pill'));
        if (m.passing || !m.reachable('#pill').length) return;
        fire(m.el('pill'), 'pointerdown');
        fire(m.el('pill'), 'pointermove', { screenX: r.pick([3, 50]) });
        if (r.bool()) await m.wait(500);
        m.position = { ...m.position, edge: m.drag ? r.pick([null, 'top', 'left']) : m.position.edge };
        fire(m.el('pill'), r.pick(['pointerup', 'pointercancel']));
      },
    };
    const names = Object.keys(OPS);
    for (let i = 0; i < 30; i++) {
      const op = r.bool(0.35) ? 'click' : r.pick(names);
      await OPS[op]();
      await settle();
      try {
        steady(m);
      } catch (e) {
        throw new Error(`第 ${i} 步 ${op} 之后`, { cause: e });
      }
    }
    replied.push(...m.world.replies);
    assert.equal(new Set(replied.map((x) => x.ev)).size, replied.length, '同一个请求只回一次');
    // 收场
    m.move(null);
    for (let i = 0; i < 3; i++) await m.key('Escape');
    assert.equal(m.keyboard, false, 'Esc 一定交得回键盘');
    m.on('cursor', -1, -1, m.passing);
    await m.wait(25_000);
    steady(m);
    assert.ok(!m.open('menu') && !['answer', 'done', 'urgent'].includes(m.shown()[0]), `还开着：${m.shown()}`);
    if (!m.open('panel')) assert.ok(!m.position.edge || !m.peeking, '贴边的缩回去');
    assert.equal(m.passing, true, '鼠标不在岛上：点击放给后面的窗口');
    assert.equal(m.doc.body.querySelectorAll('.fly').length, 0, '小环飞完都收掉');
    for (const c of ['flying', 'hold', 'dragging', 'pressed']) assert.ok(!m.el('pill').classList.contains(c), c);
    assert.ok(!m.el('island').classList.contains('morph') && !m.el('panel').classList.contains('sizing'));
    assert.equal(m.audio, false, '不响的时候声音引擎停着，不空算');
  }));

// ---------- 点了就做那件事 ----------

const EXPECT = {
  set: (d) => ['setting', d.key, d.what !== 'on'], lang: (d) => ['set-lang', d.key], theme: (d) => ['set-theme', d.key], page: () => ['settings-open'], detail: () => ['settings-open'],
  reloadSettings: () => ['settings-open'], resetPosition: () => ['reset-position'], checkUpdate: () => ['check-update'], quit: () => ['quit'], jump: (d) => ['jump', d.key], dismiss: (d) => ['dismiss', d.key, d.what], remove: (d) => ['setting', `agent.${d.vendor}`, false],
};
const account = (m, vendor) => {
  const p = m.settings.providers.find((x) => x.vendor === vendor);
  return p?.email ?? p?.method ?? '';
};
const asked = (m, d) => EXPECT[d.act]?.(d) ?? (['check', 'login', 'open', 'install', 'howto', 'update', 'logout', 'relogin'].includes(d.act) ? ['agent', d.act, d.vendor, account(m, d.vendor)] : null);
const needsTwo = (m, d) => ['logout', 'remove'].includes(d.act) || (d.act === 'relogin' && m.settings.providers.find((x) => x.vendor === d.vendor).loginClears);

/** 打开面板的某一页。 */
async function toPage(m, r) {
  await m.click(m.el('pill'), { button: 2 });
  await m.click(m.el('menu').querySelector(`[data-key="${r.pick(['agents', 'settings'])}"]`));
  for (let i = r.int(0, 3); i > 0; i--) {
    const next = m.el('panel').querySelectorAll('[data-act="page"], [data-act="detail"]');
    if (next.length) await m.click(r.pick(next));
  }
}

test('每个按钮：鼠标按下就做、只做一次；读屏只发 click 也做、也只做一次；会退出、会清掉登录的第一下只变成确认，第二下才做，带着界面上看到的账号', () =>
  forAll(150, async (r) => {
    mock.timers.reset();
    clock(T0);
    const m = await openIsland({ world: someWorld(r), settings: someSettings(r) });
    await toPage(m, r);
    assert.ok(m.open('panel'));
    const button = r.pick(m.el('panel').querySelectorAll('[data-act]'));
    const d = { ...button.dataset };
    const want = asked(m, d);
    const press = r.bool() ? () => m.click(button) : async () => (button.click(), settle());
    m.sent.length = 0;
    const acted = () => m.sent.filter(([c]) => !['interactive', 'peek'].includes(c));
    await press();
    if (needsTwo(m, d)) {
      assert.deepEqual(acted(), [], '第一下什么都没做');
      assert.match(m.el('panel').querySelector(`[data-act="${d.act}"]`).getAttribute('class'), /danger/);
      const how = r.pick(['again', 'late', 'elsewhere', 'switched']);
      if (how === 'late') await m.wait(6500);
      if (how === 'elsewhere') await m.click(m.el('panel').querySelector('.dhero') ?? m.el('panel'));
      if (how === 'switched') {
        const p = m.settings.providers.find((x) => x.vendor === d.vendor);
        m.settings = { ...m.settings, providers: m.settings.providers.map((x) => (x === p ? { ...p, email: 'other@x.com' } : x)) };
        m.sendSettings();
      }
      m.sent.length = 0;
      await m.click(m.el('panel').querySelector(`[data-act="${d.act}"]`));
      return assert.deepEqual(acted(), how === 'again' ? [want] : [], `第二下（${how}）`);
    }
    if (want) assert.deepEqual(acted(), [want.filter((x) => x !== undefined || want[0] === 'agent')]);
    else assert.deepEqual(acted(), d.act === 'dismissAll' ? m.world.view().done.map((x) => ['dismiss', x.key, 'done']) : [], d.act);
  }));

test('按着胶囊挪过 10 像素才是拖，没挪动松开才算点', async () => {
  for (const px of [0, 5, 9, 11, 200]) {
    mock.timers.reset();
    clock(T0);
    const m = await open();
    const pill = m.el('pill');
    m.move(pill);
    fire(pill, 'pointerdown');
    assert.ok(!m.open('panel'), '按下还不算');
    fire(pill, 'pointermove', { screenX: px });
    fire(pill, 'pointerup');
    await settle();
    assert.equal(m.open('panel'), px < 10);
    assert.deepEqual(m.sent.filter(([c]) => c.startsWith('drag')).map(([c]) => c), px < 10 ? [] : ['drag-start', 'drag-end']);
  }
});

// ---------- 右键菜单 ----------

test('右键菜单：胶囊上右键收起悬停开的面板，固定住的、面板上右键的留着；开关点了菜单不收，别的收；点外面只收菜单', () =>
  forAll(60, async (r) => {
    mock.timers.reset();
    clock(T0);
    const m = await openIsland({ world: someWorld(r), settings: someSettings(r) });
    await m.wait(12_000); // 提醒、刚做完都缩回去了
    m.move(m.el('pill'));
    await m.wait(500);
    assert.ok(m.open('panel'), '停一会儿展开');
    const pinned = r.bool();
    if (pinned) await m.click(m.el('menu').querySelector('[data-act="more"]') ?? (await m.click(m.el('pill'), { button: 2 }), m.el('menu').querySelector('[data-act="more"]')));
    const onPanel = r.bool();
    await m.click(m.el(onPanel ? 'panel' : 'pill'), { button: 2 });
    assert.ok(m.open('menu'));
    assert.equal(m.open('panel'), pinned || onPanel);
    assert.ok(m.el('menu').querySelector(`[data-act="${pinned || onPanel ? 'collapse' : 'more'}"]`), '第一项跟着面板');
    const items = m.el('menu').querySelectorAll('button');
    if (r.bool()) {
      const item = r.pick(items);
      const d = { ...item.dataset };
      const stays = item.getAttribute('role') === 'menuitemcheckbox' || !d.act;
      m.sent.length = 0;
      await m.click(item);
      assert.equal(m.open('menu'), stays);
      const want = asked(m, d);
      if (want) assert.deepEqual(m.sent[0], want);
    } else {
      m.sent.length = 0;
      const was = m.open('panel');
      await m.click(r.pick(m.reachable('[data-act], [data-ans], #pill').filter((n) => !m.el('menu').contains(n))));
      assert.ok(!m.open('menu'));
      assert.deepEqual(m.sent.filter(([c]) => c !== 'interactive'), [], '点外面那一下不算点到别的东西');
      assert.equal(m.open('panel'), was);
    }
  }));

test('右键菜单：移到菜单上不收，离开一会儿收', async () => {
  const m = await open();
  await m.click(m.el('pill'), { button: 2 });
  m.move(m.el('menu').children[3]);
  await m.wait(3000);
  assert.ok(m.open('menu') && !m.passing);
  m.move(m.doc.body);
  assert.equal(m.passing, true, '离开马上放开点击');
  await m.wait(500);
  assert.ok(!m.open('menu'));
});

// ---------- 答题 ----------

/** 照 choice 把一张选择题答完，用鼠标或键盘。返回答的时候走没走过回头路。 */
async function fill(m, qs, choice, r) {
  const card = m.el('answer');
  const pick = async (q, i) => (m.keyboard ? m.key(String(i + 1)) : m.click(card.querySelectorAll('[data-ans="pick"]')[i]));
  let back = r.bool(0.4);
  for (let q = 0; q < qs.length; q++) {
    assert.equal(card.querySelector('.qt').childNodes[0].nodeValue, qs[q].q);
    if (q && back) {
      back = false;
      await (m.keyboard ? m.key('Backspace') : m.click(card.querySelector('[data-ans="prev"]')));
      q -= 1;
      const on = card.querySelectorAll('[data-ans="pick"]').map((b) => b.classList.contains('on'));
      assert.deepEqual(on.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), choice[q], '退回去，选过的还在');
      if (qs[q].multi) await (m.keyboard ? m.key('Tab') : 0); // 不改，直接再交
      else await pick(q, choice[q][0]);
      if (qs[q].multi) await m.click(card.querySelector('[data-ans="multi"]'));
      continue;
    }
    for (const i of choice[q]) {
      await pick(q, i);
      if (r.bool(0.2) && qs[q].multi) (await pick(q, i), await pick(q, i)); // 点掉再点上
    }
    if (!qs[q].multi) continue;
    const submit = card.querySelector('[data-ans="multi"]');
    if (m.keyboard) {
      assert.equal(m.doc.activeElement, submit, '多选按完数字，焦点在"提交"上');
      await m.key('Enter');
    } else await m.click(submit);
  }
}

test('选择题：鼠标点、键盘按数字，中间退回去改，送出去的正好是选的那些；答完键盘马上交回', () =>
  forAll(150, async (r) => {
    mock.timers.reset();
    clock(T0);
    const qs = form(...r.list(1, 4, () => [r.bool(), r.int(2, 5)]));
    const choice = qs.map((q) => (q.multi ? r.some(q.options.map((_, i) => i), 0.5) : [r.int(0, q.options.length - 1)]));
    qs.forEach((q, i) => choice[i].length || choice[i].push(0));
    const m = await open({ waits: [waitFor('a', { id: 'h1', form: qs })] });
    m.world.holds.answer = () => ((m.world.more = {}), true);
    if (r.bool()) await m.hotkey();
    else await m.click(m.el('pill'));
    assert.deepEqual(m.shown(), ['answer']);
    const kb = m.keyboard;
    await fill(m, qs, choice, r);
    assert.deepEqual(m.answers, [['h1', { picks: choice }]]);
    assert.ok(!m.keyboard, '键盘交回去了');
    if (kb) assert.deepEqual(m.last('keyboard'), ['keyboard', false]);
    assert.deepEqual(m.shown(), ['done'], '绿一下');
    await m.wait(1500);
    assert.deepEqual(m.shown(), ['small']);
  }));

test('批准：焦点先落在命令上，按回车不会就批了；换了一张卡焦点重新落；长按回车不算', async () => {
  const plan = { id: 'h2', plan: '# 计划\n\n先改这里' };
  const m = await open({ waits: [waitFor('a', APPROVE('h1')), waitFor('b', plan)] });
  let left = m.world.more.waits;
  m.world.holds.answer = (id) => ((m.world.more = { waits: (left = left.filter((w) => w.answer.id !== id)) }), true);
  await m.hotkey();
  assert.equal(m.doc.activeElement, m.el('answer').querySelector('.acode'));
  for (const key of ['Enter', ' ', '1', 'Enter']) await m.key(key);
  assert.deepEqual(m.answers, []);
  const allow = m.el('answer').querySelector('[data-ans="allow"]');
  allow.focus();
  await m.key('Enter', { repeat: true });
  assert.deepEqual(m.answers, [], '按住不放的回车不算');
  await m.key('Enter');
  assert.deepEqual(m.answers, [['h1', { allow: true }]]);
  assert.ok(m.keyboard, '还有一件：键盘留着');
  await m.wait(1500);
  assert.equal(m.doc.activeElement, m.el('answer').querySelector('.aplan'), '接着下一件，焦点落在计划上，不停在上一张的"允许"');
  await m.key('Enter');
  assert.equal(m.answers.length, 1);
});

test('答完、跳走、进它自己的窗口、Esc、再按一次快捷键、卡片在别处答掉、点了别的程序：键盘都交回去', async () => {
  const ways = {
    out: (m) => m.click(m.el('answer').querySelector('[data-ans="out"]')),
    deny: (m) => m.click(m.el('answer').querySelector('[data-ans="deny"]')),
    esc: (m) => m.key('Escape'),
    hotkey: (m) => m.hotkey(),
    elsewhere: async (m) => ((m.world.more = {}), m.push(), settle()),
  };
  for (const [way, act] of Object.entries(ways)) {
    mock.timers.reset();
    clock(T0);
    const m = await open({ waits: [waitFor('a', APPROVE('h1'))] });
    m.world.holds.answer = () => ((m.world.more = {}), true);
    await m.hotkey();
    assert.ok(m.keyboard);
    await act(m);
    assert.ok(!m.keyboard && !m.el('island').classList.contains('kb'), way);
    if (way === 'out') assert.deepEqual(m.last('answer-elsewhere'), ['answer-elsewhere', 'h1', 'claude:a']);
  }
  const m = await open();
  await m.hotkey();
  assert.ok(m.keyboard && m.open('panel'), '没有能答的就打开面板');
  m.keyboard = false;
  m.on('keyboard-off');
  assert.ok(!m.open('panel'), '快捷键打开的面板跟着收');
});

test('接着键盘时 Esc 先关菜单、马上看得见，再按一次才交回键盘', async () => {
  const m = await open();
  await m.hotkey();
  await m.click(m.el('panel'), { button: 2 });
  await m.key('Escape');
  assert.ok(!m.open('menu') && m.keyboard);
  await m.key('Escape');
  assert.ok(!m.keyboard);
});

test('答到一半收起，再打开接着答；答题卡的按钮按下不做，松开还在同一个上才做', async () => {
  const qs = form([false, 3], [false, 2]);
  const m = await open({ waits: [waitFor('a', { id: 'h1', form: qs })] });
  await m.click(m.el('pill'));
  await m.click(m.el('answer').querySelectorAll('[data-ans="pick"]')[2]);
  m.move(null);
  await m.wait(9000);
  assert.notEqual(m.shown()[0], 'answer', '离开一会儿收起');
  await m.click(m.el('pill'));
  assert.ok(m.el('answer').querySelector('[data-ans="prev"]'), '还在第二题');
  const b = m.el('answer').querySelector('[data-ans="pick"]');
  fire(b, 'pointerdown');
  fire(b.parentNode, 'click'); // 松手时滑到别处：浏览器把 click 发给它们共同的上一层
  await settle();
  assert.deepEqual(m.answers, []);
  await m.click(b);
  assert.deepEqual(m.answers, [['h1', { picks: [[2], [0]] }]]);
});

test('答题卡开着时右键出菜单，再点到"允许"上：只收菜单，不当成批准；菜单收了再点才算', async () => {
  const m = await open({ waits: [waitFor('a', APPROVE('h1'))] });
  await m.click(m.el('pill'));
  const yes = () => m.el('answer').querySelector('[data-ans="allow"]');
  for (const how of [{}, { detail: 0 }]) {
    await m.click(m.el('answer').querySelector('.acode'), { button: 2 });
    assert.ok(m.open('menu'));
    if (how.detail === 0) fire(yes(), 'click', how);
    else await m.click(yes());
    assert.deepEqual([m.open('menu'), m.answers.length], [false, 0]);
  }
  await m.click(yes());
  assert.equal(m.answers.length, 1);
});

test('"已答"还亮着的时候自己点开了别的一件：听他的，不被自动打开的下一件盖掉；这时拖到边上，卡片也照样会收', async () => {
  const three = ['a', 'b', 'c'].map((id) => waitFor(id, APPROVE(`h-${id}`)));
  const m = await open({ waits: three });
  m.world.holds.answer = (id) => ((m.world.more = { waits: m.world.more.waits.filter((w) => w.answer.id !== id) }), true);
  await m.click(m.el('pill'));
  await m.click(m.el('answer').querySelector('[data-ans="allow"]'));
  assert.deepEqual(m.shown(), ['done']);
  await m.click(m.el('pill')); // 打开面板
  await m.click(m.el('panel').querySelector('[data-key="c"]'));
  await m.wait(1500);
  assert.match(m.el('answer').textContent, /会话c/);
  m.position = { ...m.position, edge: 'top' };
  m.layout(false);
  m.move(null);
  m.layout(true);
  assert.deepEqual(m.shown(), ['answer']);
  await m.wait(9000);
  assert.notEqual(m.shown()[0], 'answer');
});

test('没送到（已经在 Claude 里答了）：卡片收起，不闪"已答"', async () => {
  const m = await open({ waits: [waitFor('a', APPROVE('h1'))] });
  m.world.holds.answer = () => ((m.world.more = {}), false);
  await m.click(m.el('pill'));
  await m.click(m.el('answer').querySelector('[data-ans="allow"]'));
  assert.deepEqual(m.shown(), ['small']);
});

// ---------- 提醒、刚做完、声音 ----------

test('急事展开 10 秒缩回小胶囊，鼠标停着不缩；缩在边上时自己滑出来、滑出来才开始算', async () => {
  const m = await open();
  m.world.more = { waits: [waitFor('a', APPROVE('h1'))] };
  m.push();
  assert.deepEqual(m.shown(), ['urgent']);
  await m.wait(9000);
  m.move(m.el('pill'));
  await m.wait(300);
  await m.wait(20_000);
  assert.ok(m.shown()[0] !== 'small' || m.open('panel'), '鼠标停着');
  m.move(null);
  await m.wait(12_500);
  assert.deepEqual(m.shown(), ['small']);
  assert.equal(m.el('pill').dataset.act, 'answer', '点小胶囊还能接着答');
  // 缩回去以后靠一句小字提醒，头像上不挂点（用户嫌碍眼）。
  const waiting = { running: true, count: 2, vendor: 'claude', mark: 'C', doneDot: false };
  m.world.more = { waits: m.world.more.waits, avatars: [waiting], small: { type: 'working', text: '写周报', time: '0:32', note: '1 件等你' } };
  m.push();
  assert.deepEqual(['ptext', 'ptime', 'pnote'].map((id) => m.el(id).textContent), ['写周报', '0:32', '1 件等你']);
  assert.deepEqual([...m.el('avs').querySelector('.av').children].map((x) => String(x.getAttribute('class')).split(' ')[0]).sort(), ['badge', 'face', 'ring'], '头像上只有转圈、logo 和几条在跑');

  mock.timers.reset();
  clock(T0);
  const d = await open({}, { position: { edge: 'top' } });
  await d.wait(1000);
  assert.equal(d.peeking, false);
  d.world.more = { waits: [waitFor('b', APPROVE('h2'))] };
  d.push();
  await settle();
  assert.ok(d.peeking);
  assert.ok(d.el('dock').classList.contains('alert'));
  assert.deepEqual(d.shown(), ['urgent']);
  await d.wait(9500);
  assert.deepEqual(d.shown(), ['urgent']);
  await d.wait(3000);
  assert.equal(d.peeking, false, '到点缩回边上');
  await d.click(d.el('dock'));
  assert.deepEqual(d.shown(), ['answer'], '点那一条直接打开答题卡');
});

test('刚做完的亮 8 秒，鼠标停着一直亮、走开再留 2 秒', async () => {
  const m = await open();
  m.world.more = { done: [doneOf('x')] };
  m.push();
  assert.deepEqual(m.shown(), ['done']);
  await m.wait(7900);
  assert.deepEqual(m.shown(), ['done']);
  await m.wait(300);
  assert.deepEqual(m.shown(), ['small']);
});

test('提示音：打开时已有的不响，新来的急事、新做完的各响一次，关了不响，同一件不重复响；响完声音引擎停下', async () => {
  const m = await open({ waits: [waitFor('old', APPROVE('h0'))] });
  assert.equal(m.page.tones, 0);
  const add = async (more) => (Object.assign(m.world.more, more), m.push(), settle());
  await add({ waits: [waitFor('old', APPROVE('h0')), waitFor('n', APPROVE('h1'))] });
  assert.equal(m.page.tones, 2);
  assert.equal(m.page.audio, true);
  await add({});
  assert.equal(m.page.tones, 2);
  await add({ done: [doneOf('x')] });
  assert.equal(m.page.tones, 4);
  await add({ done: [doneOf('y')], muted: true });
  assert.equal(m.page.tones, 4);
  await m.wait(2500);
  assert.equal(m.page.audio, false);
});

// ---------- 贴边、穿透 ----------

test('贴边：碰一下就走不滑出来，停一会儿才滑；缩回以后之前排着的"悬停展开"作废', async () => {
  const m = await open({}, { position: { edge: 'left' } });
  m.move(m.el('dock'));
  await m.wait(100);
  m.move(m.doc.body);
  await m.wait(1000);
  assert.equal(m.peeking, false);
  m.move(m.el('dock'));
  await m.wait(300);
  assert.equal(m.peeking, true);
  m.move(m.el('pill')); // 悬停展开排上了（0.4 秒）
  m.layout(false); // 这时被缩回去（比如点了"贴边隐入"、拖走）
  await m.wait(1000);
  m.layout(true);
  await settle();
  assert.ok(!m.open('panel'), '没人停在上面，面板不该开着');
});

test('穿透：前台是管理员权限的游戏时页面收不到移动，只靠主程序发来的鼠标位置也接得住、放得开', async () => {
  const m = await open();
  const at = (el) => ((m.page.under = el), m.on('cursor', el ? 300 : -1, 20, m.passing));
  at(m.el('pill'));
  assert.equal(m.passing, false);
  at(m.doc.body);
  assert.equal(m.passing, true);
  at(m.el('pill'));
  at(null);
  assert.equal(m.passing, true);
  // 页面自己刚收到过鼠标事件：不拿晚到的旧位置把它拉回来，过 0.2 秒再按最后的位置补判。
  m.move(m.doc.body);
  at(m.el('pill'));
  assert.equal(m.passing, true);
  await m.wait(250);
  assert.equal(m.passing, false);
});

test('摆完窗口（主程序一律先放开点击）鼠标还停在上面：马上接回来', async () => {
  const m = await open();
  m.move(m.el('pill'));
  m.layout();
  assert.equal(m.passing, false);
});

// ---------- 换页、飞行 ----------

test('换页：往里走从右边进、返回从左边进，过渡完高度放开、从顶上看起；收起再打开不算换页', async () => {
  const m = await open();
  const panel = m.el('panel');
  const turn = () => ['turn-fwd', 'turn-back'].find((c) => panel.classList.contains(c));
  await m.click(m.el('pill'), { button: 2 });
  await m.click(m.el('menu').querySelector('[data-key="settings"]'));
  assert.equal(turn(), undefined, '打开面板不算换页');
  panel.scrollTop = 99;
  await m.click(panel.querySelector('[data-act="page"]'));
  assert.equal(turn(), 'turn-fwd');
  assert.equal(panel.scrollTop, 0);
  await m.wait(500);
  assert.equal(turn(), undefined);
  assert.equal(panel.style.height, '');
  await m.click(panel.querySelector('.back'));
  assert.equal(turn(), 'turn-back');
});

test('进度条和灵动岛之间：在跑的每家一个小环飞过去，飞完收掉；飞到一半掉头、有一家停了，也收得干净', () =>
  forAll(80, async (r) => {
    mock.timers.reset();
    clock(T0);
    const running = r.some(['claude', 'codex', 'gemini'], 0.7);
    const m = await open({ avatars: ['claude', 'codex', 'gemini'].map((v) => avatar(v, running.includes(v))) }, { position: { edge: r.pick(['top', 'left', 'right']) } });
    const rings = () => m.el('pill').querySelectorAll('.fly').length;
    m.layout(true);
    assert.equal(rings(), running.length);
    assert.equal(m.el('pill').classList.contains('flying'), running.length > 0);
    const how = r.pick(['land', 'turn', 'stop']);
    if (how !== 'land') await m.wait(r.int(1, 400));
    if (how === 'turn') m.layout(false);
    if (how === 'stop' && running.length) {
      m.world.more = { avatars: [] };
      m.push();
    }
    // 掉头、有一家停了：马上收掉飞着的，不等它飞完。
    if ((how === 'turn' || how === 'stop') && running.length) assert.deepEqual([rings(), m.el('pill').classList.contains('flying')], [0, false], how);
    await m.wait(1200);
    assert.equal(m.doc.body.querySelectorAll('.fly').length, 0, how);
    assert.ok(!m.el('pill').classList.contains('flying') && !m.el('pill').classList.contains('hold'));
  }));

test('没东西在动就全停下，有东西动才走；停了马上又动，也接得上', async () => {
  const m = await open({ avatars: [avatar('claude', false)] });
  for (const gap of [0, 5, 100, 1000]) {
    m.world.more = { avatars: [avatar('claude', true)] };
    m.push();
    m.push();
    assert.equal(going(m).length, 1, '再画一次不会多开一个');
    m.world.more = { avatars: [avatar('claude', false)] };
    m.push();
    assert.equal(going(m).length, 0);
    mock.timers.tick(gap);
  }
});

test('面板、菜单只长到屏幕可用区域里（任务栏在哪边、屏幕多矮都一样），再长在里面滚；实在太矮也留 160、120 像素', () =>
  forAll(150, async (r) => {
    mock.timers.reset();
    clock(T0);
    const bounds = { x: 0, y: 0, width: 1920, height: r.pick([600, 768, 1080, 1440]) };
    const [top, bottom] = [r.pick([0, 48]), r.pick([0, 48, 200])];
    const display = { id: 1, bounds, workArea: { ...bounds, y: top, height: bounds.height - top - bottom } };
    const edge = r.pick([null, 'left', 'right', 'top']);
    const L = layoutFor({ display: 1, edge, along: r.real(0, 1), x: r.real(0, 1), y: r.real(0, 1) }, display, true);
    const m = await open();
    m.page.on('layout', { ...L, origin: { x: L.bounds.x, y: L.bounds.y } });
    await m.click(m.el('pill'), { button: 2, clientX: 300, clientY: r.int(0, 960) });
    const px = (n, k) => Number.parseFloat(n.style[k]);
    const [h, menu] = [px(m.el('pill'), 'height'), m.el('menu')];
    assert.ok(px(menu, 'maxHeight') <= Math.max(120, L.room.bottom - L.room.top - 16));
    if (L.room.bottom - L.room.top - 16 >= menu.offsetHeight) assert.ok(px(menu, 'top') >= L.room.top + 8 && px(menu, 'top') + menu.offsetHeight <= L.room.bottom - 8);
    await m.click(menu.querySelector('[data-act="more"]'));
    assert.ok(m.open('panel'));
    const tall = px(m.el('panel'), 'maxHeight');
    const space = L.dir === 'up' ? WIN.height - px(m.el('island'), 'bottom') - h - 8 - L.room.top : L.room.bottom - px(m.el('island'), 'top') - h - 8;
    assert.ok(tall === 160 || tall <= space, `能用 ${space}，面板最高 ${tall}`);
  }));

test('等收到同一种语言的文字和状态再画：不闪代号，切换语言时不闪一帧半中半英', async () => {
  const m = await open({ avatars: [avatar('claude', false)], waits: [waitFor('a', APPROVE('h1'))] });
  const before = m.el('urgent').textContent;
  m.settings = { ...m.settings, lang: 'en', strings: STRINGS.en };
  m.sendSettings();
  assert.equal(m.el('urgent').textContent, before);
  m.lang = 'en';
  m.push();
  assert.notEqual(m.el('urgent').textContent, before);
  assert.equal(m.doc.documentElement.lang, 'en');
});
