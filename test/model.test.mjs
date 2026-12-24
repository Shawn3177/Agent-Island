// 状态汇总（core/model.mjs）、Codex 会话的状态（core/codex.mjs）、文字和时间写法（core/text.mjs）、中英文（core/i18n.mjs）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCodexLine, applyCodexPermission, newThread } from '../core/codex.mjs';
import { makeT, resolveLang, STRINGS } from '../core/i18n.mjs';
import { applyDispatch, applyHook, buildView, createState, dismiss, dropBefore, linkFor, markGone, setFiles } from '../core/model.mjs';
import { ago, cut, dayStart, duration, oneLine, timer, whenText } from '../core/text.mjs';
import { ASK, background, code, CODEX_ID, CORE, desktop, forAll, HOUR, MIN, T0, terminal, UI } from './helpers.mjs';

const hook = (s, sid, name, t, more = {}) => applyHook(s, { session_id: sid, hook_event_name: name, ...more }, t);
const strings = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);
const zh = makeT('zh');

const TOOLS = [
  ['Bash', { command: 'git push origin main', description: 'push it' }],
  ['Bash', { command: 'npm test' }],
  ['Read', { file_path: 'a.md' }],
  ['Edit', { file_path: 'D:\\a\\b.ts' }],
  ['mcp__db__query', { sql: 'select 1' }],
  ['AskUserQuestion', { questions: [{ question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }] }],
  ['ExitPlanMode', { plan: '# Plan\n1. do it' }],
  ['mcp__ccd_session__start_session', { initiation: 'offer', title: 'Side task' }],
  ['mcp__ccd_turn__wrap_up', { recap: 'All done.', ask: 'Ship it?' }],
  ['mcp__ccd_turn__wrap_up', { recap: 'All done.' }],
  [undefined, undefined],
];
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Elicitation', 'ElicitationResult', 'Stop', 'StopFailure', 'Interrupt', 'SubagentStart', 'SubagentStop', 'SessionEnd'];

test('随便什么事件、什么顺序来：状态始终对得上（每条会话只在一处、后台的不出现、两种语言同一个形状、不露代号）', () =>
  forAll(150, (r) => {
    const s = createState();
    setFiles(s, [desktop('a', 'local_a'), desktop('b', 'local_b', { status: 'busy', statusUpdatedAt: T0 - 5 * MIN }), terminal('c'), background('d')]);
    const key = { a: 'local_a', b: 'local_b', c: 'c' };
    const th = newThread({ id: CODEX_ID, cwd: 'D:\\repo\\shop' });
    s.codex.set(CODEX_ID, th);
    let t = T0;
    for (let i = 0; i < 40; i++) {
      t += r.int(0, 3 * MIN);
      const sid = r.pick(['a', 'b', 'c', 'd']);
      const [tool_name, tool_input] = r.pick(TOOLS);
      const name = r.pick(tool_name ? EVENTS : EVENTS.filter((x) => x !== 'PermissionRequest')); // 批准请求一定带着工具
      const before = s.hooks.get(sid) && structuredClone(s.hooks.get(sid));
      const turn = hook(s, sid, name, t, { tool_name, tool_input, agent_id: r.pick(['x', 'y', undefined]), message: 'Fill this in', last_assistant_message: r.pick(['## Result\n\nFixed.', undefined]), error: r.pick(['rate_limit', 'unknown', 'socket hang up', { message: 'boom' }, undefined]) });
      if (r.bool(0.3)) applyDispatch(s, { type: 'start', id: `d${i}`, t, agent: r.pick(['codex', 'gemini', 'cursor', 'claude', 'newcomer']), purpose: r.pick(['plan', 'review', 'work', 'ask']), host: r.pick(['local_a', null]), session: r.pick(['a', 'c', null]), cwd: 'D:\\x', pid: 1 });
      if (r.bool(0.3)) applyDispatch(s, { type: 'end', id: `d${r.int(0, i)}`, t, ok: r.bool(), code: r.pick(['TIMEOUT', 'AGENT_FAILED', 'constructor']), message: r.pick(['', 'exit code 1']), tokens: r.int(0, 3e6) });
      if (tool_name && r.bool(0.2)) applyCodexPermission(th, { tool_name, tool_input }, t);
      if (r.bool(0.4)) applyCodexLine(th, { timestamp: new Date(t - r.int(0, MIN)).toISOString(), type: 'event_msg', payload: { type: r.pick(['task_started', 'task_complete', 'turn_aborted']), last_agent_message: 'Done here.', error: r.pick([null, { message: 'stream lost' }]) } });

      const frozen = structuredClone({ ...s, holds: null });
      const v = buildView(s, t);
      const en = buildView(s, t, { lang: 'en' });
      assert.deepEqual({ ...s, holds: null }, frozen, '算界面不改状态');
      const all = [...v.waits, ...v.stops, ...v.working, ...v.done];
      assert.equal(new Set(all.map((x) => x.key)).size, all.length, '一条会话只在一处');
      assert.ok(!all.some((x) => x.key === 'd') && !v.working.some((x) => x.title === ''), '派出去的后台 Claude 不显示');
      const ids = (w) => [w.waits, w.stops, w.working, w.done].map((l) => l.map((x) => x.id ?? x.key));
      assert.deepEqual(ids(en), ids(v), '两种语言列着同样的东西');
      for (const x of strings(en)) assert.doesNotMatch(x, /[\u4e00-\u9fff]|undefined|NaN|\[object|\{\w+\}|\b(rate_limit|turn_done|wait_tag|purpose_)/, '英文界面里没有中文、没有没填上的占位和代号');
      for (const x of strings(v)) assert.doesNotMatch(x, /undefined|NaN|\[object|\{\w+\}/);
      assert.equal(v.small.type === 'working', v.working.length > 0 || [...s.dispatches.values()].some((d) => d.end == null), '有在跑的才写在跑');
      assert.equal(v.small.note, [v.waits.length && `${v.waits.length} 件等你`, v.stops.length && `${v.stops.length} 件停住了`].filter(Boolean).join(' · '), '几件等你、停住了，写在小胶囊上');
      assert.equal(v.small.type === 'idle', !v.small.text && !v.small.note, '什么都没有才变暗');
      for (const a of v.avatars) assert.ok(!a.count || a.running || v.working.some((w) => w.vendor === a.vendor));
      for (const vendor of ['claude', 'codex', 'gemini']) {
        const h = buildView(s, t, { hide: [vendor] });
        assert.ok(![...h.waits, ...h.stops, ...h.working, ...h.done, ...h.avatars, ...h.today].some((x) => x.vendor === vendor), '不显示的那家：会话、头像、卡片都没有');
      }
      // 这一步该留下什么。
      const at = (list) => v[list].find((x) => x.key === key[sid]);
      if (!key[sid]) {
        assert.equal(turn, null, '后台的不记用时');
        continue;
      }
      if (name === 'UserPromptSubmit') assert.ok(at('working') && !at('waits'), '发了新消息：之前等着的、停住的都清掉');
      if (['Stop', 'StopFailure', 'Interrupt'].includes(name)) {
        assert.equal(s.hooks.get(sid).phase, 'idle');
        if (before?.turnStart != null) assert.ok(turn && turn.key === key[sid] && turn.start <= turn.end && turn.end === t);
      }
      if (name === 'StopFailure') assert.ok(at('stops'));
      if (/^PostToolUse|PermissionDenied/.test(name) && before?.wait?.kind === 'approve') {
        const same = before.wait.tool === tool_name && before.wait.input === JSON.stringify(tool_input ?? {});
        assert.equal(Boolean(at('waits')), !same, '只有等批准的那一个操作有了结果才消掉，并行的别的工具跑完不算');
      }
    }
  }));

test('一轮里：等你批准 → 跑完消掉 → 收尾带问题变成等你拍板 → 发新消息清掉；写的字照原样', () => {
  const s = createState();
  setFiles(s, [desktop('a', 'local_1'), terminal('b')]);
  const wait = (t) => buildView(s, t).waits.map((w) => [w.label, w.text, w.time]);
  const push = { tool_name: 'Bash', tool_input: { command: 'git push origin main\necho done' } };
  hook(s, 'a', 'UserPromptSubmit', T0);
  hook(s, 'a', 'PermissionRequest', T0 + MIN, push);
  assert.deepEqual(wait(T0 + 3 * MIN), [['批准', '要运行 git push origin main', '已等 2 分']]);
  hook(s, 'a', 'PostToolUse', T0 + 4 * MIN, push);
  assert.deepEqual(wait(T0 + 4 * MIN), []);
  hook(s, 'a', 'PreToolUse', T0 + 5 * MIN, { tool_name: 'mcp__ccd_turn__wrap_up', tool_input: { recap: '改好了。', ask: '就按这版开工吗？' } });
  assert.deepEqual(hook(s, 'a', 'Stop', T0 + 5 * MIN), { key: 'local_1', start: T0, end: T0 + 5 * MIN });
  assert.deepEqual(wait(T0 + 5 * MIN), [['拍板', '就按这版开工吗？', '刚刚']]);
  hook(s, 'a', 'UserPromptSubmit', T0 + 6 * MIN);
  assert.deepEqual(wait(T0 + 6 * MIN), []);

  // 做完了：用收尾小结，没有就用回答第一行；收起后不再显示，下一次做完照样显示。
  hook(s, 'a', 'PreToolUse', T0 + 7 * MIN, { tool_name: 'mcp__ccd_turn__wrap_up', tool_input: { recap: '日报写好了' } });
  hook(s, 'a', 'Stop', T0 + 7 * MIN);
  hook(s, 'b', 'UserPromptSubmit', T0);
  hook(s, 'b', 'Stop', T0 + 8 * MIN, { last_assistant_message: '## 结论\n\n已经修好了。' });
  const done = (t) => buildView(s, t).done.map((d) => [d.title, d.text, d.time, d.jumpable]);
  assert.deepEqual(done(T0 + 9 * MIN), [['daily', '结论', '1 分前', false], ['Ops', '日报写好了', '2 分前', true]]);
  assert.equal(buildView(s, T0 + 9 * MIN).small.text, '2 件做完了');
  dismiss(s, 'local_1', 'done', T0 + 9 * MIN);
  assert.equal(done(T0 + 9 * MIN).length, 1);
  hook(s, 'a', 'Stop', T0 + 10 * MIN, { last_assistant_message: '又一件' });
  assert.equal(done(T0 + 10 * MIN).length, 2);
});

test('灵动岛半路才开：这一轮从会话记录里 busy 的起点算，不从看到的第一个事件算', () =>
  forAll(50, (r) => {
    const s = createState();
    setFiles(s, [desktop('a', 'local_1', { status: 'busy', statusUpdatedAt: T0 })]);
    const seen = T0 + r.int(1, 30) * MIN;
    const end = seen + r.int(1, 30) * MIN;
    assert.equal(buildView(s, seen).working[0].start, T0);
    hook(s, 'a', 'PostToolUse', seen, { tool_name: 'Read' });
    assert.equal(buildView(s, end).working[0].start, T0);
    assert.deepEqual(hook(s, 'a', 'Stop', end), { key: 'local_1', start: T0, end });
  }));

test('派活：在跑的计时、做完的用时、没跑成的原因、进程没了；只有派活在跑也算在跑，但不算 Claude 自己在干活', () => {
  const s = createState();
  setFiles(s, [desktop('a', 'local_1')]);
  hook(s, 'a', 'UserPromptSubmit', T0);
  const start = (id, agent, purpose, at, pid = 1) => applyDispatch(s, { type: 'start', id, t: at, agent, purpose, host: 'local_1', session: 'a', cwd: 'D:\\repo', pid });
  const end = (id, at, more) => applyDispatch(s, { type: 'end', id, t: at, ok: false, ...more });
  start('g', 'gemini', 'plan', T0 + MIN);
  end('g', T0 + 5 * MIN, { ok: true, tokens: 12_000 });
  start('x', 'codex', 'review', T0 + 6 * MIN);
  end('x', T0 + 6 * MIN, { code: 'QUOTA_EXHAUSTED', message: '额度用完' });
  start('o', 'claude', 'review', T0 + 7 * MIN, 13);
  const now = T0 + 10 * MIN + 12_000;
  let v = buildView(s, now);
  assert.deepEqual(v.working[0].chips.map((c) => [c.label, c.state, c.time]), [['Gemini 出方案', 'ok', '4 分'], ['Codex 没额度', 'fail', ''], ['Claude 审查', 'running', '3:12']]);
  assert.deepEqual([v.small.text, v.small.time], ['Claude 审查', '3:12']);
  assert.deepEqual(v.today.map((x) => [x.vendor, x.count, x.running]), [['claude', '1 个会话', true], ['gemini', '1 次', false], ['codex', '1 次', false]], 'Grok 今天没动静、也查不到额度，不占位');
  assert.equal(v.agents.gemini.summary, '1 次成功 · 4 分 · 1.2 万 token');
  assert.equal(buildView(s, now, { hide: ['gemini'] }).working[0].chips.length, 3, '派给它的活照样挂在派活的会话下面');
  hook(s, 'a', 'Stop', now);
  v = buildView(s, now);
  assert.deepEqual([v.working.length, v.small.type, v.avatars[0].running], [1, 'working', true]);
  markGone(s, (pid) => pid !== 13, now + MIN);
  v = buildView(s, now + MIN);
  assert.deepEqual(v.done[0].chips.map((c) => c.label), ['Gemini 出方案', 'Codex 没额度', 'Claude 中途停了']);
  assert.equal(v.done[0].helped, 'Gemini、Codex 帮了忙');
  start('g2', 'gemini', 'plan', now + MIN);
  assert.deepEqual(buildView(s, now + 2 * MIN).avatars.map((a) => [a.vendor, a.running]), [['claude', false], ['gemini', true], ['codex', false]], '只有派出去的别家在跑：Claude 不算在干活');
  // 没跑成的原因：认得的用短说法，别的写 shawn 记下的原文，没有原文就不写（不写成"没跑成：没跑成"）。
  const why = (more) => (end('g2', now + 2 * MIN, more), buildView(s, now + 3 * MIN).agents.gemini.rows[0].text.split(' · ').at(-1));
  assert.deepEqual([why({ code: 'AGENT_FAILED', message: '退出码 1' }), why({ code: 'AGENT_FAILED', message: '' }), why({ code: 'TIMEOUT', message: '超过 25 分钟' }), why({ message: '要重新登录' }), why({ code: 'constructor', message: '' })], ['没跑成：退出码 1', '没跑成', '没跑成：超时', '没跑成：要重新登录', '没跑成']);
});

test('跨午夜的派活只算零点以后那一段；换天丢掉昨天的，还在跑的、还开着的会话留着', () =>
  forAll(80, (r) => {
    const s = createState();
    const midnight = new Date(2026, 11, 12).getTime();
    const runs = r.list(1, 6, (i) => ({ id: `r${i}`, start: midnight - r.int(-60, 600) * MIN, len: r.int(1, 300) * MIN, ends: r.bool(0.8) }));
    const now = midnight + 11 * HOUR;
    for (const d of runs) {
      applyDispatch(s, { type: 'start', id: d.id, t: d.start, agent: 'gemini', purpose: 'plan', pid: 1 });
      if (d.ends) applyDispatch(s, { type: 'end', id: d.id, t: d.start + d.len, ok: true });
    }
    const today = runs.filter((d) => !d.ends || d.start + d.len >= midnight);
    const ms = today.reduce((sum, d) => sum + (d.ends ? d.start + d.len : now) - Math.max(d.start, midnight), 0);
    const parts = buildView(s, now).agents.gemini?.summary.split(' · ');
    assert.equal(parts?.at(-1), today.length ? duration(ms, zh) : undefined);

    setFiles(s, [desktop('open', 'local_open')]);
    for (const [sid, at] of [['open', midnight - HOUR], ['gone', midnight - HOUR], ['fresh', midnight + HOUR]]) {
      hook(s, sid, 'Stop', at, { last_assistant_message: 'x' });
      dismiss(s, sid === 'open' ? 'local_open' : sid, 'done', at);
    }
    dropBefore(s, midnight);
    assert.deepEqual([...s.dispatches.keys()].sort(), today.map((d) => d.id).sort());
    assert.deepEqual([[...s.hooks.keys()], [...s.dismissed.keys()]], [['open', 'fresh'], ['local_open:done', 'fresh:done']], '不在了的会话留下的不越积越多；还开着的那条收起过，不能又冒出来');
    assert.equal(buildView(s, now).done.length, 0);
  }));

test('停住了说人话：官方的几种各一句，代号不给人看；用完额度写几点恢复（两个都用完按晚的），额度补查回来已经显示的跟着改', () => {
  const s = createState();
  setFiles(s, [desktop('a', 'local_a')]);
  const stop = (more) => (hook(s, 'a', 'StopFailure', T0 + MIN, more), buildView(s, T0 + 2 * MIN).stops[0].text);
  const said = [
    [{ error: 'authentication_failed' }, '登录失效了，重新登录后再继续'],
    [{ error: 'billing_error' }, '账户或付款有问题'],
    [{ error: 'server_error', last_assistant_message: 'API Error: 529' }, '服务器忙或出错'],
    [{ error: 'max_output_tokens' }, '回答太长被截断'],
    [{ error: 'invalid_request', last_assistant_message: 'API Error: 400 too long' }, '接口报错：API Error: 400 too long'],
    [{ error: 'model_not_found', error_details: 'model x does not exist' }, '接口报错：model x does not exist'],
    [{ error: 'connection timeout' }, '接口报错：connection timeout'],
    [{ error: 'unknown' }, '接口报错'],
    [{ error: 'constructor' }, '接口报错'],
    [{ error: 'rate_limit', error_details: '429' }, '达到用量上限'],
  ];
  for (const [more, text] of said) assert.equal(stop(more), text);
  const limit = (five, week) => {
    s.quota.claude = { fiveHour: { left: five, resetsAt: T0 + 3 * HOUR }, week: { left: week, resetsAt: T0 + 24 * HOUR }, at: T0 };
    return buildView(s, T0 + 2 * MIN).stops[0].text;
  };
  assert.deepEqual([limit(40, 40), limit(0, 40), limit(0, 0)], ['达到用量上限', '额度用完了，12:30 恢复', '额度用完了，明天 09:30 恢复']);
});

test('额度显示：两成以内算快用完、0 才算用完、查不到是横线；过了重置时间按满额；半小时没查到新数标旧的', () =>
  forAll(200, (r) => {
    const s = createState();
    setFiles(s, [desktop('a', 'local_a')]);
    const win = () => (r.bool(0.2) ? null : { left: r.int(0, 100), resetsAt: r.pick([null, T0 + r.int(-120, 120) * MIN]) });
    const q = { fiveHour: win(), week: win(), at: T0 - r.int(0, 90) * MIN };
    s.quota.claude = q;
    const v = buildView(s, T0);
    const [tile] = v.today;
    for (const [bar, w, i] of [[tile.bars[0], q.fiveHour, 0], [tile.bars[1], q.week, 1]]) {
      const left = w && (w.resetsAt && w.resetsAt <= T0 ? 100 : w.left);
      assert.deepEqual([bar.level, bar.text], w ? [left === 0 ? 'out' : left <= 20 ? 'low' : 'ok', `${left}%`] : ['none', '—']);
      assert.equal(Boolean(v.quota.claude.bars[i].resets), w?.resetsAt > T0);
    }
    assert.equal(Boolean(tile.old), T0 - q.at > 30 * MIN);
    assert.equal(v.quota.claude.old, tile.old);
  }));

test('详情页的额度：什么时候重置的写法、额外点数、Gemini 订阅里别的模型组；Grok 只在派活因额度失败时标用完', () => {
  const s = createState();
  const at = (...d) => new Date(...d).getTime();
  const now = at(2026, 11, 11, 10, 0); // 周五
  s.quota.codex = { fiveHour: { left: 100, resetsAt: at(2026, 11, 11, 13, 34) }, week: { left: 0, resetsAt: at(2026, 11, 16, 9, 55) }, credits: true, at: now };
  s.quota.claude = { fiveHour: { left: 40, resetsAt: at(2026, 11, 12, 1, 34) }, week: { left: 90, resetsAt: at(2027, 0, 2, 8, 0) }, at: now - 3 * 24 * HOUR };
  s.quota.gemini = { fiveHour: { left: 60 }, week: null, others: [{ name: 'Claude and GPT models', fiveHour: null, week: { left: 100 } }], at: now };
  const resets = (lang) => ['codex', 'claude'].flatMap((v) => buildView(s, now, { lang }).quota[v].bars.map((b) => b.resets));
  assert.deepEqual(resets('zh'), ['13:34 重置', '周三 09:55 重置', '明天 01:34 重置', '1/2 08:00 重置']);
  assert.deepEqual(resets('en'), ['Resets 13:34', 'Resets Wed 09:55', 'Resets tomorrow 01:34', 'Resets 1/2 08:00']);
  const { quota } = buildView(s, now);
  assert.deepEqual([quota.codex.credits, quota.claude.old, quota.gemini.others.map((g) => [g.name, g.bars.map((b) => b.text)])], [true, '没能更新，这是 3 天前的额度', [['Claude 和 GPT 模型', ['—', '100%']]]]);
  applyDispatch(s, { type: 'start', id: 'k', t: now, agent: 'cursor', purpose: 'review', pid: 1 });
  applyDispatch(s, { type: 'end', id: 'k', t: now, ok: false, code: 'QUOTA_EXHAUSTED' });
  assert.deepEqual(buildView(s, now).today.find((x) => x.vendor === 'grok').bars.map((b) => b.text), ['0%', '—'], 'shawn 记的 cursor 算 Grok');
});

test('Codex 的会话：在跑、做完、出错、打断；等你批准只由更晚的结果收掉，迟到的旧记录不收；被强关的到点不再显示', () =>
  forAll(300, (r) => {
    const s = createState();
    const th = newThread({ id: CODEX_ID, cwd: 'D:\\repo\\shop' });
    s.codex.set(CODEX_ID, th);
    const line = (t, type, more) => applyCodexLine(th, { timestamp: new Date(t).toISOString(), type: type === 'x_output' ? 'response_item' : 'event_msg', payload: { type, ...more } });
    let [t, wait, working] = [T0, null, false];
    for (let i = 0; i < 25; i++) {
      t += r.int(1, 5) * MIN;
      const kind = r.pick(['ask', 'x_output', 'task_started', 'task_complete', 'turn_aborted', 'agent_message', 'old']);
      if (kind === 'ask') {
        if (!working) line(t, 'task_started'); // 批准请求总在一轮里面
        applyCodexPermission(th, { tool_name: 'Bash', tool_input: { command: 'ls' } }, t);
        [wait, working] = [t, true];
      } else if (kind === 'old') {
        const at = t - r.int(1, 60) * MIN;
        line(at, 'x_output');
        if (at >= wait) wait = null;
      } else {
        const error = r.bool(0.3) && kind === 'task_complete' ? { message: 'stream disconnected' } : undefined;
        line(t, kind, { last_agent_message: '改好了。', error });
        if (kind !== 'agent_message') wait = null;
        if (kind === 'task_started') working = true;
        if (kind === 'task_complete' || kind === 'turn_aborted') working = false;
        if (kind === 'task_started') assert.deepEqual([th.done, th.stop], [null, null], '新一轮开始，上一轮的收掉');
        if (kind === 'task_complete') assert.ok(error ? /stream disconnected/.test(zh(th.stop.key, th.stop.params)) : th.done.text === '改好了。');
      }
      const v = buildView(s, t);
      assert.equal(v.waits.length, wait == null ? 0 : 1);
      assert.equal(v.working.length, wait == null && working && t - th.at < 30 * MIN ? 1 : 0);
    }
    // 不再写新记录：半小时后不算在跑，等你批准的 8 小时后也收掉。
    const quiet = Math.max(th.at, th.wait?.since ?? 0);
    assert.equal(buildView(s, quiet + 31 * MIN).working.length, 0);
    assert.equal(buildView(s, quiet + 7 * HOUR).waits.length, wait == null ? 0 : 1);
    assert.equal(buildView(s, quiet + 9 * HOUR).waits.length, 0);
  }));

test('Codex 的批准：比请求早的记录一律不收，三天前的老会话有事也显示；改文件写文件名', () => {
  const s = createState();
  const th = newThread({ id: CODEX_ID, cwd: 'D:\\repo\\shop' });
  Object.assign(th, { title: '修购物车', at: T0 - 72 * HOUR });
  s.codex.set(CODEX_ID, th);
  applyCodexPermission(th, { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src\\cart.ts\n@@' } }, T0);
  for (const type of ['task_started', 'task_complete', 'turn_aborted']) {
    applyCodexLine(th, { timestamp: new Date(T0 - 1).toISOString(), type: 'event_msg', payload: { type } });
    assert.ok(th.wait, `迟到的 ${type}`);
  }
  const [w] = buildView(s, T0 + MIN).waits;
  assert.deepEqual([w.title, w.vendor, w.head, w.text, w.jumpable], ['修购物车', 'codex', '等你批准', '要修改 cart.ts', true]);
});

test('跳转链接只给开着的桌面会话和像样的线程编号，别的一律不给', () => {
  const s = createState();
  const odd = ['local_x/../y', 'local_x?a=1', 'https://x', 'local_'];
  setFiles(s, [desktop('a', 'local_745c-9'), terminal('b'), ...odd.map((host, i) => desktop(`o${i}`, host))]);
  for (const id of [CODEX_ID, 'not-a-thread']) s.codex.set(id, newThread({ id }));
  const links = ['local_745c-9', `codex:${CODEX_ID}`, 'b', 'local_other', 'codex:not-a-thread', `codex:${CODEX_ID.replace('0', '1')}`, 'local_745c-9/../x'].map((k) => linkFor(s, k));
  for (const k of odd) assert.equal(linkFor(s, k), null, `${k} 不像会话编号，不拼进地址`);
  assert.deepEqual(links, ['claude://claude.ai/epitaxy/local_745c-9', `codex://threads/${CODEX_ID}`, null, null, null, null, null]);
});

test('截字不切开表情、不超长；取一行不带换行和 Markdown 记号', () =>
  forAll(500, (r) => {
    const s = r.text(0, 60);
    const max = r.int(2, 40);
    const c = cut(s, max);
    assert.ok(c.length <= max && c.isWellFormed(), JSON.stringify([s, max, c]));
    assert.equal(s.length <= max, c === s);
    const l = oneLine(s, max);
    assert.ok(l.length <= max && l.isWellFormed() && !/\n|\*\*/.test(l) && !/^[\s#>*-]/.test(l), JSON.stringify([s, l]));
  }));

test('时间写法', () =>
  forAll(300, (r) => {
    const sec = r.int(0, 100 * 3600);
    assert.equal(timer(sec * 1000 + r.int(0, 999)).split(':').reduce((n, x) => n * 60 + Number(x), 0), sec, '计时读回来就是那么多秒');
    const at = T0 + r.int(0, 40 * 24 * 60) * MIN;
    const text = whenText(at, T0, zh);
    const days = Math.round((dayStart(at) - dayStart(T0)) / (24 * HOUR));
    assert.match(text, days === 0 ? /^\d\d:\d\d$/ : days === 1 ? /^明天 / : at - T0 < 7 * 24 * HOUR ? /^周. / : /^\d+\/\d+ /);
    if (r.bool(0.02)) assert.deepEqual([duration(40_000, zh), duration(28 * MIN, zh), duration(72 * MIN, zh), duration(HOUR, zh), ago(30_000, zh), ago(2 * MIN, zh), ago(3 * HOUR, zh)], ['40 秒', '28 分', '1 小时 12 分', '1 小时', '刚刚', '2 分前', '3 小时前']);
  }));

test('中英文：键和占位一一对应，代码里用到的键都有、有的键都用得到；跟随系统时中文系统用中文、别的用英文', () => {
  const base = (d) => Object.keys(d).filter((k) => !k.endsWith('_one')).sort();
  const holes = (x) => new Set([...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
  assert.deepEqual(base(STRINGS.en), base(STRINGS.zh));
  for (const k of base(STRINGS.zh)) assert.deepEqual([...holes(STRINGS.en[k])].sort(), [...holes(STRINGS.zh[k])].sort(), `${k} 的占位要一样`);
  for (const k of Object.keys(STRINGS.en).filter((x) => x.endsWith('_one'))) for (const h of holes(STRINGS.en[k])) assert.ok(holes(STRINGS.zh[k.slice(0, -4)]).has(h), `${k} 用了基础键没有的占位 {${h}}`);
  const all = ['main.mjs', ...CORE.filter((f) => !f.includes('i18n')), ...UI].map(code).join('\n');
  for (const [, k] of all.matchAll(/\b[tTE]\('(\w+)'/g)) assert.ok(k in STRINGS.zh, `用了对照表里没有的 ${k}`);
  const made = /^(purpose|wait_tag|wait_head|group|acct)_/; // 按种类拼出来的
  for (const k of base(STRINGS.zh)) assert.ok(made.test(k) || new RegExp(`\\b${k}\\b`).test(all), `没有地方用 ${k}：删掉`);
  assert.deepEqual([resolveLang('system', ['zh-CN']), resolveLang('system', ['en-US', 'zh-CN']), resolveLang('en', ['zh-CN']), resolveLang('zh', [])], ['zh', 'en', 'en', 'zh']);
  assert.deepEqual([1, 3].map((n) => makeT('en')('n_sessions', { n })), ['1 session', '3 sessions']);
});

test('等你答的那张卡：同一件一直是同一张（答到一半的留着），换了一件就换一张（答到一半的不能带过去）', () =>
  forAll(300, (r) => {
    const s = createState();
    setFiles(s, [desktop('a', 'local_a')]);
    const asks = r.list(2, 4, (i) => ({ questions: [{ question: `${i}？`, options: [{ label: '甲' }, { label: '乙' }] }] }));
    const ids = new Map();
    let t = T0;
    for (let i = 0; i < 8; i++) {
      const input = r.pick(asks);
      // 先说要用这个工具、再请求批准；几条并行的可能都先说完再一条条请求。
      if (r.bool()) hook(s, 'a', 'PreToolUse', (t += r.int(1, 999)), { tool_name: 'AskUserQuestion', tool_input: input });
      hook(s, 'a', 'PermissionRequest', (t += r.int(1, 999)), { tool_name: 'AskUserQuestion', tool_input: input });
      const [w] = buildView(s, t, {}).waits;
      const was = ids.get(w.id);
      assert.ok(!was || was === input, '同一张卡换了题');
      ids.set(w.id, input);
      if (r.bool()) {
        hook(s, 'a', 'PermissionRequest', (t += r.int(1, 999)), { tool_name: 'AskUserQuestion', tool_input: structuredClone(input) });
        assert.equal(buildView(s, t, {}).waits[0].id, w.id, '同一件再来一次，还是那张');
      }
    }
  }));

test('选择题、计划、另开会话的提醒：用户自己的原文不翻，灵动岛的话按语言换', () => {
  const s = createState();
  setFiles(s, ['a', 'b', 'c', 'd'].map((x) => desktop(x, `local_${x}`)));
  const ask = (sid, tool_name, tool_input) => hook(s, sid, 'PreToolUse', T0, { tool_name, tool_input });
  ask('a', 'AskUserQuestion', ASK);
  ask('b', 'ExitPlanMode', {});
  ask('c', 'mcp__ccd_session__start_session', { initiation: 'offer', title: '修登录' });
  hook(s, 'd', 'Elicitation', T0);
  const said = (lang) => buildView(s, T0, { lang }).waits.map((w) => [w.head, w.text]);
  assert.deepEqual(said('zh'), [['等你回答', '错误提示放在哪？'], ['等你拍板', '方案写好了，等你拍板'], ['等你拍板', '要不要另开一个会话：修登录'], ['等你填写', '有个工具要你填写信息']]);
  assert.deepEqual(said('en'), [['Needs your answer', '错误提示放在哪？'], ['Needs a decision', 'The plan is ready for your decision'], ['Needs a decision', 'Start a separate session: 修登录?'], ['Needs input', 'A tool needs information from you']]);
});
