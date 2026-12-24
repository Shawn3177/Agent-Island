// 三家额度的原始输出怎么解析、什么时候查（core/quota.mjs）；"同一件事一次只做一个"（core/latest.mjs）在 test/proofs.test.mjs。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQuotas, loadQuotas, parseAgyUsage, parseClaudeReset, parseClaudeUsage, parseCodexRollout } from '../core/quota.mjs';
import { forAll, HOUR, MIN, T0 } from './helpers.mjs';

test('Claude 的真实输出：两个窗口的剩余和重置时间；一行都没有是查不到', () => {
  const now = Date.UTC(2026, 11, 11, 2);
  const text = ['You are currently using your subscription to power your Claude Code usage', '', 'Current session: 19% used · resets Dec 11, 2pm (Asia/Singapore)', 'Current week (all models): 41% used · resets Dec 15, 10:30am (Asia/Singapore)', 'Current week (Fable): 7% used · resets Dec 15, 10am (Asia/Singapore)'].join('\n');
  assert.deepEqual(parseClaudeUsage(text, now), { fiveHour: { left: 81, resetsAt: Date.UTC(2026, 11, 11, 6) }, week: { left: 59, resetsAt: Date.UTC(2026, 11, 15, 2, 30) } });
  assert.deepEqual(parseClaudeUsage('Current session: 99.6% used', now), { fiveHour: { left: 1 }, week: null });
  for (const bad of ['Not logged in', '', null, undefined]) assert.equal(parseClaudeUsage(bad, now), null);
});

const ZONES = ['Asia/Singapore', 'Asia/Kolkata', 'America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'America/St_Johns', 'Pacific/Apia', 'UTC'];
/** 时间戳写成 Claude 那个样子（只写钟点，或者带上月日）。 */
function claudeWrites(t, timeZone, withDate) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(t).map((x) => [x.type, x.value]));
  const clock = `${p.hour}${p.minute === '00' ? '' : `:${p.minute}`}${p.dayPeriod.toLowerCase()}`;
  return `${withDate ? `${p.month} ${p.day}, ` : ''}${clock} (${timeZone})`;
}

test('Claude 写的重置时间：哪个时区、跨不跨年、碰不碰上夏令时切换，都换得回原来那一刻', () =>
  forAll(3000, (r) => {
    const zone = r.pick(ZONES);
    const now = Date.UTC(2026, 0, 1) + r.int(0, 3 * 365 * 24 * 60) * MIN;
    const withDate = r.bool();
    const at = Math.ceil((now + 1) / MIN) * MIN + r.int(0, withDate ? 7 * 24 * 60 : 22 * 60) * MIN;
    const text = claudeWrites(at, zone, withDate);
    const got = parseClaudeReset(text, now);
    // 夏令时往回拨的那一个多小时，同一个钟面出现两次，分不出是哪一次：读回来写法一样就算对。
    assert.equal(claudeWrites(got, zone, true), claudeWrites(at, zone, true), `${text}，现在 ${new Date(now).toISOString()}`);
    assert.ok(Math.abs(got - at) <= HOUR);
  }));

test('Claude 写的重置时间：每个时区每次切夏令时的前后两天，每一刻钟都换得回原来那一刻', () => {
  const offset = (t, timeZone) => new Date(new Date(t).toLocaleString('en-US', { timeZone })) - new Date(new Date(t).toLocaleString('en-US', { timeZone: 'UTC' }));
  const day = 24 * HOUR;
  let changes = 0;
  for (const zone of ZONES) {
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += day) {
      if (offset(t, zone) === offset(t + day, zone)) continue;
      changes++;
      for (let at = t - day; at < t + 2 * day; at += 15 * MIN) {
        const got = parseClaudeReset(claudeWrites(at, zone, true), at - day);
        // 往回拨的那一段，同一个钟面出现两次，分不出是哪一次：写法一样就算对。
        assert.equal(claudeWrites(got, zone, true), claudeWrites(at, zone, true), `${zone} ${new Date(at).toISOString()}`);
      }
    }
  }
  assert.ok(changes >= 6, `${changes}`);
});

test('重置时间认不出来的是 null', () => {
  for (const bad of ['soon', '', null, 'Foo 11, 2pm (Asia/Singapore)', 'Dec 11, 2pm (Mars/Base)', 'Dec 11, 2pm']) assert.equal(parseClaudeReset(bad, T0), null);
});

test('Gemini 的真实输出：只认 Gemini 那一组，没有就是查不到、不拿别组凑；别的组另列', () => {
  const group = (name, five, week) => ({ name, buckets: [{ window: 'weekly', remaining_fraction: week, reset_time: '2026-12-15T02:00:00Z' }, { window: '5h', remaining_fraction: five }] });
  const json = (...groups) => ({ command: { data: { groups } } });
  const mine = { fiveHour: { left: 100, resetsAt: null }, week: { left: 84, resetsAt: Date.UTC(2026, 11, 15, 2) } };
  assert.deepEqual(parseAgyUsage(json(group('Claude and GPT models', 0.5, 0), group('Gemini Models', 1, 0.8392))), { ...mine, others: [{ name: 'Claude and GPT models', fiveHour: { left: 50, resetsAt: null }, week: { left: 0, resetsAt: mine.week.resetsAt } }] });
  assert.deepEqual(parseAgyUsage(json({ name: 'Gemini Models', buckets: [{ window: '5h' }] }, group('x', 1, 1))), null);
  for (const bad of [null, {}, json(), json(null, {}, { name: 7 }), json(group('Claude and GPT models', 1, 1)), { command: { data: { groups: 'x' } } }]) assert.equal(parseAgyUsage(bad), null);
});

test('Codex 的运行记录：取最后一条额度；长短窗口按时长认；过了重置时间按满额', () =>
  forAll(400, (r) => {
    const win = (minutes) => r.bool(0.85) && { used_percent: r.int(0, 100), window_minutes: minutes, resets_at: (T0 + r.pick([-1, 1]) * r.int(1, 300) * MIN) / 1000 };
    const [short, long] = [win(300), win(10_080)];
    const swap = r.bool(0.3);
    const rates = { primary: (swap ? long : short) || null, secondary: (swap ? short : long) || null, credits: { has_credits: swap }, plan_type: r.pick(['plus', undefined]) };
    const line = (rate_limits) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits } });
    const text = [line({ primary: { used_percent: 99, window_minutes: 300 } }), line(rates), line(null), '{"rate_limits": 坏的', 'not json', ''].join('\n');
    const left = (w) => (w ? { left: w.resets_at * 1000 <= T0 ? 100 : 100 - w.used_percent, resetsAt: w.resets_at * 1000 } : null);
    const got = parseCodexRollout(text, T0);
    if (!short && !long) return assert.equal(got, null);
    if (short && long) assert.deepEqual(got, { fiveHour: left(short), week: left(long), credits: swap, plan: rates.plan_type ?? null });
    assert.ok([got.fiveHour, got.week].some((w) => w && w.left === left(short || long).left));
  }));

test('没有额度的记录是查不到', () => {
  for (const bad of ['', null, '{"payload":{"rate_limits":{}}}', '{"payload":{"rate_limits":{"primary":{"used_percent":"x"}}}}']) assert.equal(parseCodexRollout(bad, T0), null);
});

test('什么时候查额度：同一家不同时查两次；刚干完活补查 3 分钟内不重复；没登录的只看登录；没跑成留着旧数，查不到才清掉', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['Date'], now: T0 });
  await forAll(200, async (r) => {
    const quota = {};
    const asks = []; // 还没回来的查询
    const calls = [];
    const state = { hidden: false, out: false };
    const vendor = r.pick(['claude', 'codex']);
    let glances = 0;
    const ask = () => (calls.push(Date.now()), new Promise((resolve, reject) => asks.push({ resolve, reject })));
    const refresh = createQuotas(quota, { claude: ask, codex: ask }, { hidden: () => state.hidden, signedOut: () => state.out, glance: () => void (glances += 1), onChange() {}, log() {} });
    let last = -Infinity;
    for (let i = 0; i < 25; i++) {
      ctx.mock.timers.setTime(Date.now() + r.int(0, 5) * MIN);
      state.hidden = r.bool(0.1);
      state.out = r.bool(0.2);
      const [force, before, seen, busy] = [r.bool(), calls.length, glances, asks.length > 0];
      refresh(vendor, force);
      const out = state.out && vendor !== 'codex'; // Codex 读它自己的记录，不用登录
      const should = !busy && !state.hidden && !out && (force || Date.now() - last >= 3 * MIN);
      assert.equal(calls.length - before, should ? 1 : 0);
      if (should) last = Date.now();
      assert.ok(asks.length <= 1);
      assert.equal(glances - seen, out && force && !state.hidden && !busy ? 1 : 0);
      if (asks.length && r.bool(0.6)) {
        const old = quota[vendor];
        const seenBefore = glances;
        const answer = r.pick(['数', 'null', '没跑成', '出错']);
        const { resolve, reject } = asks.pop();
        if (answer === '出错') reject(new Error('x'));
        else resolve({ 数: { week: { left: i } }, null: null, 没跑成: undefined }[answer]);
        await new Promise(setImmediate);
        assert.deepEqual(quota[vendor], { 数: { week: { left: i }, at: Date.now() }, null: undefined, 没跑成: old, 出错: old }[answer]);
        assert.equal(glances - seenBefore, answer === '没跑成' && vendor !== 'codex' ? 1 : 0);
      }
    }
    refresh('grok', true);
    refresh('constructor', true);
  });
});

test('上次存下来的额度写坏了：坏的那几家不要，好的照用', () => {
  const good = { fiveHour: { left: 1 }, at: 5 };
  assert.deepEqual(loadQuotas({ claude: good, gemini: null, codex: { at: 'x' }, grok: 3 }), { claude: good });
  for (const bad of [null, 'x', 7, []]) assert.deepEqual(loadQuotas(bad), {});
});
