// 不靠抽样的那几条：把能走到的状态、或者整个输入范围一个不落走一遍，全都成立才算过。
// 有限状态的部分（latestOnly、扣着的请求、登录 / 退出 / 更新的先后）从起点出发，每个没见过的状态都试一遍所有下一步，直到再也走不到新状态：
// 走到底了，在写明的规模内（几个会话、几次同时查）就是证明，不是"没碰上反例"。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { mock, test } from 'node:test';
import { createAgents } from '../core/agents.mjs';
import { applyCodexLine, applyCodexPermission, newThread } from '../core/codex.mjs';
import { CODEX_HOLD_MS, createHolds } from '../core/holds.mjs';
import { makeT } from '../core/i18n.mjs';
import { latestOnly } from '../core/latest.mjs';
import { BAR_ROOM, dropPosition, floatLayout, floatPosition, layoutFor, SNAP, undockPosition, WIN } from '../core/layout.mjs';
import { applyHook, buildView, createState, setFiles } from '../core/model.mjs';
import { parseAgyUsage, parseClaudeUsage, parseCodexRollout } from '../core/quota.mjs';
import { jsonlTail } from '../core/sources.mjs';
import { cut } from '../core/text.mjs';
import { CODEX_ID, desktop, inTemp, source, T0 } from './helpers.mjs';

const flush = () => new Promise((done) => setImmediate(done));

/**
 * 从头走遍：play(步骤表) 从起点照着走一遍、每步核对，返回 { key 这时的状态, next 能走的下一步 }。
 * 走到见过的状态就不再往下。返回走过多少个状态；超过 max 说明状态没有收住（或者 key 里混进了只增不减的东西）。
 */
async function explore(play, max) {
  const seen = new Set();
  let edge = [[]];
  while (edge.length) {
    const more = [];
    for (const steps of edge) {
      let at;
      try {
        at = await play(steps);
      } catch (e) {
        throw new Error(`反例：${steps.map(String).join(' → ')}`, { cause: e });
      }
      if (seen.has(at.key)) continue;
      seen.add(at.key);
      assert.ok(seen.size <= max, `超过 ${max} 个状态还没走完`);
      more.push(...at.next.map((x) => [...steps, x]));
    }
    edge = more;
  }
  return seen.size;
}

test('装 / 卸钩子：怎么连点、每次成没成，停下来时做过的最后一次一定是最后要的；从不同时做两件', async (ctx) => {
  const play = async (steps) => {
    const runs = [];
    let told = false; // 全做完了告诉过界面
    let wanted = null;
    const q = latestOnly((x) => new Promise((ok, bad) => runs.push({ x, ok, bad })), () => (told = true));
    let open = 0; // 第几次还没做完
    for (const step of steps) {
      if (step === 'on' || step === 'off') {
        wanted = step;
        q.want(step);
      } else {
        runs[open][step]();
        open += 1;
      }
      await flush();
      assert.ok(runs.length - open <= 1, '同时做了两件');
      assert.equal(q.busy, runs.length > open);
      if (!q.busy) assert.equal(runs.at(-1).x, wanted, '停下来时和最后要的不一样');
      if (!q.busy) assert.deepEqual([q.failed, told], [step === 'bad', true]);
    }
    // 里面藏着的（排着的、正在做的）全由这几样决定：正在做哪个、最后要的哪个、上次成没成。
    return { key: JSON.stringify([runs[open]?.x, wanted, q.failed]), next: ['on', 'off', ...(q.busy ? ['ok', 'bad'] : [])] };
  };
  ctx.diagnostic(`走了 ${await explore(play, 50)} 个状态，走到底了`);
});

// ---------- 扣着的批准请求 ----------

/** 时间和编号换成先后名次：同样的局面只算一个状态。 */
const ranked = (x) => {
  const text = JSON.stringify(x, (_, v) => (v instanceof Map ? [...v] : typeof v === 'function' ? undefined : v && typeof v === 'object' && '_idleStart' in v ? 1 : v));
  const times = [...new Set([...text.matchAll(/\b1\d{12}\b/g)].map((m) => m[0]))].sort();
  return text.replace(/\b1\d{12}\b/g, (m) => `t${times.indexOf(m)}`);
};

test('扣着的批准请求：Claude、Codex 各一条会话，请求、结果、断开、交回、答题随便什么顺序——一个会话最多扣一条、每条最多回一次、不会没人管地一直扣着、决定只回给卡片上看到的那一条', async (ctx) => {
  const CMD = { x: { command: 'npm test' }, y: { command: 'rm -rf dist' } };
  const t = makeT('zh');
  const play = async (steps) => {
    const s = createState();
    setFiles(s, [desktop('a', 'local_a')]);
    const th = newThread({ id: CODEX_ID });
    s.codex.set(CODEX_ID, th);
    const holds = createHolds(s, () => {});
    const asked = []; // 每一条扣过的：{ who, cmd, said: [回过什么], gone }
    let now = T0;
    const iso = () => new Date(now).toISOString();
    const pending = (who) => asked.filter((x) => x.who === who && !x.said.length && !x.gone);
    let waits = [];
    const STEPS = {
      ask(who, cmd) {
        const h = { who, cmd, said: [], gone: false };
        const ev = { session_id: who === 'claude' ? 'a' : CODEX_ID, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: CMD[cmd] };
        if (who === 'claude') applyHook(s, ev, now);
        else applyCodexPermission(th, ev, now);
        assert.ok(holds.keep({ reply: (out) => (h.said.push(out), true), onClose: (fn) => (h.close = fn) }, who, ev));
        asked.push(h);
      },
      result(who, cmd) {
        if (who === 'claude') applyHook(s, { session_id: 'a', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: CMD[cmd] }, now);
        else applyCodexLine(th, { timestamp: iso(), type: 'response_item', payload: { type: 'function_call_output' } });
      },
      end(who) {
        if (who === 'claude') applyHook(s, { session_id: 'a', hook_event_name: 'Stop', last_assistant_message: '好了' }, now);
        else applyCodexLine(th, { timestamp: iso(), type: 'event_msg', payload: { type: 'task_complete', last_agent_message: '好了' } });
      },
      close(who) {
        const h = pending(who).at(-1);
        h.gone = true;
        h.close();
      },
      drop: (who) => holds.drop(who),
      back: () => [...s.holds].forEach(([id, h]) => h.vendor === 'codex' && holds.handBack(id)), // 扣满 2 分钟，或点了"进入 Codex"
      answer(who, allow) {
        const w = waits.find((x) => x.vendor === who);
        const h = pending(who).at(-1);
        assert.equal(w.answer.detail, CMD[h.cmd].command, '卡片上写的就是扣着的那一条');
        const before = asked.map((x) => x.said.length);
        assert.equal(holds.answer(w.answer.id, { allow }, t), true);
        assert.deepEqual(asked.map((x, i) => x.said.length - before[i]), asked.map((x) => Number(x === h)), '决定只回给那一条');
        assert.equal(h.said[0].decision?.behavior ?? h.said[0].hookSpecificOutput.decision.behavior, allow ? 'allow' : 'deny');
        assert.equal(holds.answer(w.answer.id, { allow }, t), false, '再点一下不算');
      },
    };
    for (const step of steps) {
      now += 1000;
      STEPS[step[0]](...step.slice(1));
      holds.sweep();
      waits = buildView(s, now).waits;
      const held = [...s.holds.values()];
      assert.equal(new Set(held.map((h) => h.owner)).size, held.length, '一个会话扣了两条');
      for (const h of asked) assert.ok(h.said.length <= 1, '同一条回了两次');
      assert.equal(asked.filter((h) => !h.said.length && !h.gone).length, held.length, '有一条没回、也没人记得它：会一直扣到超时');
      for (const w of waits.filter((x) => x.answer)) assert.ok(s.holds.has(w.answer.id), '卡片上的编号对不上');
      assert.equal(waits.filter((w) => w.answer).length, held.length, '扣着却没有卡片可答');
    }
    for (const h of s.holds.values()) clearTimeout(h.timer);
    const next = ['claude', 'codex'].flatMap((who) => [
      ['ask', who, 'x'], ['ask', who, 'y'], ['result', who, 'x'], ['end', who], ['drop', who],
      ...(pending(who).length ? [['close', who]] : []),
      ...(waits.some((w) => w.vendor === who && w.answer) ? [['answer', who, true], ['answer', who, false]] : []),
    ]);
    // 两个会话互不相干，时间先后各排各的；上一轮的起止和做完说的话不影响"等不等你"，不算进状态。
    const h = s.hooks.get('a');
    const lastOf = (who) => asked.filter((x) => x.who === who).slice(-1).map((x) => [x.said.length, x.gone]);
    return { key: [ranked([h?.wait, h?.phase, h?.at]), ranked([th.wait, th.phase, th.at]), JSON.stringify([[...s.holds.values()].map((x) => [x.owner, x.input]), lastOf('claude'), lastOf('codex')])].join(), next: [...next, ['back']] };
  };
  ctx.diagnostic(`走了 ${await explore(play, 4000)} 个状态，走到底了`);
});

test('Codex 的批准：灵动岛先交回，再是钩子不等了，最后才轮到 Codex 掐掉钩子', () => {
  const relay = Number(/totalMs = ([\d_]+)/.exec(source('core/codexHookClient.mjs'))[1].replaceAll('_', ''));
  const hook = Number(/timeout: (\d+),/.exec(source('core/codexHooks.mjs'))[1]) * 1000;
  assert.ok(CODEX_HOLD_MS + 2000 <= relay && relay + 2000 <= hook, `灵动岛扣 ${CODEX_HOLD_MS}、钩子等 ${relay}、Codex 等钩子 ${hook} 毫秒`);
});

// ---------- 登录、退出、更新的先后 ----------

test('同一家：安装、登录、重新登录、退出、更新、刷新、到点看一眼，点的顺序和每条命令回来的先后随便来——同时最多在动它一次；先问的结果不盖掉后问的；没人关窗口也不会卡死', async (ctx) => {
  const LOOKS = 3;
  // 两个起点：装着、登着；还没装。
  const play = async ([start, ...steps]) => {
    if (!start) return { key: '', next: [['装着'], ['没装']] };
    let here = start[0] === '装着';
    mock.timers.reset();
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: T0 });
    const asks = []; // 每次查：in 是查到的（登着没有，没装是 'missing'），还没回来是 null
    const acting = []; // 正在动登录、动程序的：开着的窗口、没跑完的退出
    let bad = null;
    let doing = null;
    const busyNow = () => acting.filter((x) => !x.done).length;
    const begin = (what) => {
      const a = Object.assign(new EventEmitter(), { what, done: false });
      acting.push(a);
      if (busyNow() > 1) bad = `同时在做：${acting.filter((x) => !x.done).map((x) => x.what)}`;
      return a;
    };
    const io = {
      env: { USERPROFILE: 'U:', APPDATA: 'U:' }, exists: () => false, readJson: () => null, apps: async () => [], openPath: async () => '', latest: async () => null,
      findCommand(part) {
        if (part.command === 'npm') return 'C:\\npm.cmd';
        if (part.command !== 'codex') return null;
        if (!here) asks.push({ in: 'missing', by: doing });
        return here ? 'C:\\bin\\codex.exe' : null;
      },
      lang: () => 'zh',
      run(_file, args) {
        if (args.includes('--version')) return Promise.resolve({ code: 0, stdout: '1.0.0' });
        return new Promise((done) => {
          if (args.includes('logout')) {
            const a = begin('退出');
            a.finish = () => done({ code: 0, stdout: '' });
          } else asks.push({ back: (signedIn) => done({ code: signedIn ? 0 : 1, stdout: signedIn ? 'Logged in using ChatGPT' : 'Not logged in' }), in: null, by: doing });
        });
      },
      openWindow: (_f, title, args) => Object.assign(begin(args[0] ?? '打开'), { again: title === 'relogin_title_clears' }),
      listed: () => ['codex'], codexPlan: () => null, t: (k) => k, log() {}, onChange() {}, onStatus() {}, onSignedAgain() {},
    };
    const a = createAgents(io);
    const row = () => a.view().providers.find((p) => p.vendor === 'codex');
    // 起点：查过一次。
    const first = a.refresh('codex');
    await flush();
    if (here) asks[0].back((asks[0].in = true));
    await first;
    await flush();
    const open = () => asks.map((x, i) => [x, i]).filter(([x]) => x.in === null);
    for (const step of steps) {
      const [what, i, signedIn] = step;
      doing = what === 'back' ? asks[i].by : what;
      if (what === 'back') {
        asks[i].back((asks[i].in = signedIn));
        // 没登着时开的登录窗口：查到登上了，凭据就写好了、它的活干完了，窗口自己过一会儿关。
        if (signedIn) for (const x of acting) if (x.what === 'login' && !x.again) x.done = true;
      } else if (what === 'finish') {
        const x = acting.find((y) => !y.gone);
        x.gone = x.done = true;
        if (x.what === 'install') here = i; // 窗口关了：装上了，或者没装上
        if (x.finish) x.finish();
        else x.emit('exit');
      } else if (what === 'tick') mock.timers.tick(3000);
      else void a[what]('codex', row().method ?? '');
      await flush();
      await flush();
      assert.equal(bad, null);
      if (what === 'finish' && i !== undefined) assert.deepEqual([row().state, row().failed], i ? ['installing', undefined] : ['missing', 'install_failed'], '装上了接着去登录，没装上写出来、能再点');
      const known = asks.findLast((x) => x.in !== null).in;
      const { state } = row();
      if (!['installing', 'opening', 'login'].includes(state)) assert.equal(state, known === 'missing' ? known : known ? 'in' : 'out', '显示的不是最后问的那次的结果');
      if (busyNow()) assert.ok(row().busy, '还在做，界面却当它闲着：能再点一次');
    }
    const waiting = open().map(([, i]) => i);
    const act = acting.find((x) => !x.gone);
    // 规模：同时最多 LOOKS 次查还没回来（真的查一次最多几十秒就有结果或超时，不会越攒越多）。
    const more = [...['install', 'login', 'relogin', 'logout', 'update', 'refresh', 'glance'].map((x) => [x]), ...(act ? (act.what === 'install' ? [['finish', true], ['finish', false]] : [['finish']]) : []), ...(row().state === 'login' ? [['tick']] : [])];
    const next = [...waiting.flatMap((i) => [['back', i, true], ['back', i, false]]), ...(waiting.length < LOOKS ? more : [])];
    const r = row();
    // 停住的时候（没人回、没人点）：要么闲着，要么确实有东西在等（查着、窗口开着、下一次 3 秒）。
    if (r.busy) assert.ok(waiting.length || act || r.state === 'login', `${r.busy}：什么都没在等，却一直忙着`);
    // 还没回的每一次查：是只看看还是有件事在等它、比它晚问的有没有回来了（回来了它就作废）。
    const pending = waiting.map((i) => [['refresh', 'glance', 'finish'].includes(asks[i].by), asks.slice(i).some((x) => x.in !== null)]);
    return { key: JSON.stringify([here, r.state, r.busy, r.method, r.failed, r.checking, act?.what, act?.done, pending, asks.at(-1).in]), next };
  };
  try {
    const n = await explore(play, 4000);
    ctx.diagnostic(`走了 ${n} 个状态，走到底了`);
  } finally {
    mock.timers.reset();
  }
});

// ---------- 整个输入范围 ----------

// 用户的两块屏幕，和一块带任务栏的小屏。横向的结果只看横坐标、纵向的只看纵坐标（公式里两边不相干），所以两个方向各走遍就是走遍了整块屏幕。
const SCREENS = [
  { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: { x: 0, y: 0, width: 2560, height: 1400 } },
  { id: 2, bounds: { x: 2560, y: -300, width: 3840, height: 2160 }, workArea: { x: 2560, y: -300, width: 3840, height: 2112 } },
  { id: 3, bounds: { x: -1366, y: 200, width: 1366, height: 1024 } },
];

test('屏幕上每一个像素：胶囊拖到那里、放回去，还在那里（差不到 1 像素），窗口横向不出屏幕', () => {
  const at = (L) => [L.bounds.x + L.pillX, L.dir === 'down' ? L.bounds.y + L.pillGap + 20 : L.bounds.y + WIN.height - L.pillGap - 20];
  for (const d of SCREENS) {
    const { x, y, width, height } = d.bounds;
    const check = (cx, cy) => {
      const L = floatLayout(floatPosition(cx, cy, 40, d), d);
      const [px, py] = at(L);
      if (Math.abs(px - cx) >= 1 || Math.abs(py - cy) >= 1 || L.bounds.x < x || L.bounds.x + WIN.width > x + width) assert.fail(`${JSON.stringify([d.id, cx, cy, px, py, L])}`);
    };
    for (let cx = x; cx <= x + width; cx++) for (const cy of [y + 26, y + height - 26]) check(cx, cy);
    for (let cy = y + 26; cy <= y + height - 26; cy++) check(x + width / 2, cy);
  }
});

test('三条边上的每一个位置：进度条整条在屏幕里，缩着和滑出来是同一个窗口，条对着胶囊；关掉贴边就停在滑出来的地方', () => {
  for (const d of SCREENS) {
    const b = d.bounds;
    for (const edge of ['top', 'left', 'right']) {
      const long = edge === 'top' ? b.width : b.height;
      for (let i = 0; i <= long; i++) {
        const pos = { display: d.id, edge, along: i / long, x: 0.5, y: 0 };
        const [dock, peek] = [layoutFor(pos, d), layoutFor(pos, d, true)];
        const bar = edge === 'top' ? dock.bounds.x + dock.bar.x - b.x : dock.bounds.y + dock.bar.y - b.y;
        const pill = edge === 'top' ? peek.pillX : peek.dir === 'down' ? peek.pillGap + 20 : WIN.height - peek.pillGap - 20;
        const back = layoutFor(undockPosition(pos, d), d);
        const still = back.bounds.x + back.pillX - peek.bounds.x - peek.pillX;
        const ok = bar >= BAR_ROOM - 1 && bar <= long - BAR_ROOM + 1 && ['x', 'y', 'width', 'height'].every((k) => dock.bounds[k] === peek.bounds[k]) && pill === (edge === 'top' ? dock.bar.x : dock.bar.y) && Math.abs(still) <= 1;
        if (!ok) assert.fail(JSON.stringify([pos, dock, peek, back]));
      }
    }
  }
});

test('外边上每一个像素：松手贴不贴，只看那一段外面有没有接着别的屏幕', () => {
  const inside = (d, x, y) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height;
  for (const d of SCREENS) {
    const { x, y, width, height } = d.bounds;
    const drop = (px, py, want) => {
      const got = dropPosition({ x: px, y: py }, px, py, 40, d, SCREENS).edge;
      if (got !== want) assert.fail(`(${px}, ${py}) 该是 ${want}，实际 ${got}`);
    };
    const other = (px, py) => SCREENS.some((o) => o !== d && inside(o, px, py));
    for (const depth of [0, SNAP - 1, SNAP]) {
      const far = depth === SNAP;
      for (let px = x + SNAP; px < x + width - SNAP; px++) {
        drop(px, y + depth, far || other(px, y - 1) ? null : 'top');
        if (depth === 0) drop(px, y + height - 1, null);
      }
      for (let py = y + SNAP; py < y + height - SNAP; py++) {
        drop(x + depth, py, far || other(x - 1, py) ? null : 'left');
        drop(x + width - 1 - depth, py, far || other(x + width, py) ? null : 'right');
      }
    }
  }
});

test('剩余额度：从 0 到 100 每 0.01 一档，三家都是真的一点不剩才写 0，还剩就往上取整、不超过 100、不会越用越多', () => {
  let last = 101;
  for (let i = 0; i <= 10_000; i++) {
    const used = i / 100;
    const want = i === 10_000 ? 0 : Math.ceil((10_000 - i) / 100);
    const got = [
      parseClaudeUsage(`Current session: ${used}% used`, T0).fiveHour.left,
      parseAgyUsage({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: (10_000 - i) / 10_000 }] }] } } }).fiveHour.left,
      parseCodexRollout(JSON.stringify({ payload: { rate_limits: { primary: { used_percent: used, window_minutes: 300 } } } }), T0).fiveHour.left,
    ];
    if (got.some((x) => x !== want) || want > last) assert.fail(`用了 ${used}%：该是 ${want}，算出来 ${got}`);
    last = want;
  }
});

test('一份记录分三次写，两个断点落在任何两个字节上：每行正好收到一次、一字不差', () =>
  inTemp((dir) => {
    const rows = [{ a: '中😀' }, { b: '\n' }, { c: 'é' }];
    const all = Buffer.from(rows.map((x) => `${JSON.stringify(x)}\n`).join(''));
    for (let i = 0; i <= all.length; i++)
      for (let j = i; j <= all.length; j++) {
        const file = path.join(dir, `${i}-${j}`);
        const read = jsonlTail(file);
        const got = [];
        for (const part of [all.subarray(0, i), all.subarray(i, j), all.subarray(j)]) {
          fs.appendFileSync(file, part);
          got.push(...read());
        }
        if (JSON.stringify(got) !== JSON.stringify(rows)) assert.fail(`断在 ${i}、${j}：${JSON.stringify(got)}`);
      }
  }));

test('截字：由普通字和表情组成的、六个字以内的所有写法，截到任何长度都不超长、不切开表情', () => {
  let all = [''];
  for (let n = 0; n < 6; n++) all = [...new Set([...all, ...all.flatMap((s) => ['a', '中', '😀'].map((c) => s + c))])];
  assert.equal(all.length, 1093);
  for (const s of all)
    for (let max = 1; max <= 8; max++) {
      const c = cut(s, max);
      if (c.length > max || !c.isWellFormed() || (s.length <= max ? c !== s : !c.endsWith('…') || !s.startsWith(c.slice(0, -1)))) assert.fail(`${s} 截到 ${max}：${c}`);
    }
});
