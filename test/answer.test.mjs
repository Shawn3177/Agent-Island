// 在岛上直接答：什么能答、回复怎么拼（core/answer.mjs）、扣着的请求（core/holds.mjs）、收钩子的服务（core/server.mjs）、Codex 的钩子客户端。
// 扣着的请求"最多回一次、不会一直扣着、只回给看到的那一条"在 test/proofs.test.mjs 里把所有状态走了一遍。
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import { answerOutput, approveDetail, askForm, canAnswer, DETAIL_MAX, PLAN_MAX } from '../core/answer.mjs';
import { NONCE_HEADER, relay, takeReply, validNonce, writeReply } from '../core/codexHookClient.mjs';
import { applyCodexPermission, newThread } from '../core/codex.mjs';
import { CODEX_HOLD_MS, createHolds } from '../core/holds.mjs';
import { makeT } from '../core/i18n.mjs';
import { applyHook, buildView, createState, setFiles } from '../core/model.mjs';
import { startHookServer } from '../core/server.mjs';
import { ASK, CODEX_ID, desktop, forAll, inTemp, T0, until } from './helpers.mjs';

const t = makeT('zh');
const decide = (hold, choice) => answerOutput({ vendor: 'claude', ...hold }, choice, t)?.hookSpecificOutput.decision ?? null;

test('选择题的回复：选对了题、选项名原样交回，多选用逗号连；选的对不上题一律不替用户答', () =>
  forAll(500, (r) => {
    // 题目和选项名都编了号，不会重名；带着引号、表情、换行这些。
    const questions = r.list(1, 4, (i) => ({ question: `${i}${r.text(0, 8)}`, multiSelect: r.bool(), options: r.list(1, 5, (j) => ({ label: `${j}${r.text(0, 6)}`, description: r.text(0, 9) })) }));
    const raw = { questions, metadata: { source: 'x' } };
    const good = questions.map((q) => (q.multiSelect ? r.shuffle(q.options.map((_, j) => j)).slice(0, r.int(1, q.options.length)) : [r.int(0, q.options.length - 1)]));
    const answers = Object.fromEntries(questions.map((q, i) => [q.question, good[i].map((n) => q.options[n].label).join(', ')]));
    assert.deepEqual(decide({ tool: 'AskUserQuestion', raw }, { picks: good }), { behavior: 'allow', updatedInput: { ...raw, answers } });
    const i = r.int(0, questions.length - 1);
    const n = questions[i].options.length;
    const spoil = [[], [n], [-1], [0.5], ['0'], [0, 0], null, ...(questions[i].multiSelect ? [] : [[0, n > 1 ? 1 : 0]])];
    for (const bad of spoil) assert.equal(decide({ tool: 'AskUserQuestion', raw }, { picks: good.with(i, bad) }), null);
    for (const bad of [{ picks: good.slice(1) }, { picks: [...good, [0]] }, { allow: true }, {}, null]) assert.equal(decide({ tool: 'AskUserQuestion', raw }, bad), null);
    // 两道题原文一样（答案按原文记，后一题会盖掉前一题）、一题里两个选项同名（分不出选的哪个）、没有选项、没有题：不在岛上答。
    const q = questions[i];
    for (const qs of [[...questions, q], [{ ...q, options: [...q.options, q.options[0]] }], [{ ...q, options: [] }], [{ ...q, question: '' }], [], undefined, 'x']) assert.equal(askForm({ questions: qs }), null);
    assert.equal(canAnswer('AskUserQuestion', raw), true);
  }));

test('批准、拒绝的回复照官方写法：计划要把原输入带回去；Codex 只许回两样，多带别的会被当成拒绝', () => {
  const plan = { tool: 'ExitPlanMode', raw: { plan: '1. 改登录页' } };
  const bash = { tool: 'Bash', raw: { command: 'git push' } };
  const codex = { ...bash, vendor: 'codex' };
  assert.deepEqual([plan, bash, codex].map((h) => decide(h, { allow: true })), [{ behavior: 'allow', updatedInput: plan.raw }, { behavior: 'allow' }, { behavior: 'allow' }]);
  assert.deepEqual([plan, bash, codex].map((h) => decide(h, { allow: false })), [
    { behavior: 'deny', message: t('plan_denied'), interrupt: true },
    { behavior: 'deny', message: t('answer_denied'), interrupt: true },
    { behavior: 'deny', message: t('answer_denied') },
  ]);
  for (const h of [plan, bash, codex]) for (const bad of [{ picks: [[0]] }, { allow: 'yes' }, {}, undefined]) assert.equal(decide(h, bad), null);
});

test('批准卡片上的原文：要么一个参数不少、一个字不截，要么就不在岛上批；能扣着的，卡片上一定有东西可答', () =>
  forAll(600, (r) => {
    const tool = r.pick(['Bash', 'PowerShell', 'WebFetch', 'apply_patch', 'Edit', 'Write', 'mcp__db__query', 'mcp__requests__fetch', 'constructor', 'AskUserQuestion', 'ExitPlanMode']);
    const keys = { Bash: 'command', PowerShell: 'command', WebFetch: 'url', apply_patch: 'command' };
    const input = Object.fromEntries(r.some(['command', 'description', 'timeout', 'url', 'prompt', 'method', 'dangerouslyDisableSandbox', 'plan'], 0.35).map((k) => [k, r.bool(0.1) ? 'x'.repeat(r.int(DETAIL_MAX - 5, DETAIL_MAX + 5)) : r.text(0, 30)]));
    const { detail } = approveDetail(tool, input);
    if (detail != null) {
      assert.ok(detail.length <= DETAIL_MAX && detail.trim());
      const main = keys[tool];
      const harmless = { Bash: ['command', 'description', 'timeout'], PowerShell: ['command', 'description', 'timeout'], WebFetch: ['url', 'prompt'], apply_patch: ['command'] }[tool];
      if (main && detail === String(input[main]).trim()) assert.ok(Object.keys(input).every((k) => harmless.includes(k)), '多出要紧的参数就整份显示');
      else assert.deepEqual(JSON.parse(detail), input);
    }
    assert.ok(!['Edit', 'Write'].includes(tool) || detail === null, '改文件的只有文件名，看不到改什么，不在岛上批');
    const s = createState();
    setFiles(s, [desktop('a', 'local_a')]);
    const ev = { session_id: 'a', hook_event_name: 'PermissionRequest', tool_name: tool, tool_input: input };
    applyHook(s, ev, T0);
    const kept = createHolds(s, () => {}).keep({ reply: () => true, onClose() {} }, 'claude', ev);
    assert.equal(kept, canAnswer(tool, input));
    const [{ answer }] = buildView(s, T0).waits;
    assert.equal(Boolean(answer), kept);
    if (tool === 'ExitPlanMode' && kept) assert.equal(answer.plan, input.plan.trim());
    else if (kept) assert.equal(answer.detail, detail);
  }));

test('计划太长看不完的、空的不在岛上批', () => {
  assert.deepEqual([PLAN_MAX, PLAN_MAX + 1, 0].map((n) => canAnswer('ExitPlanMode', { plan: 'x'.repeat(n) })), [true, false, false]);
  assert.equal(canAnswer('ExitPlanMode', { plan: ['x'] }), false);
});

test('Codex 最多扣 2 分钟就交回给它自己弹批准框：提醒留着、标上已交回、岛上不能再答；Claude 的不限时', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const s = createState();
  setFiles(s, [desktop('a', 'local_a')]);
  const th = newThread({ id: CODEX_ID });
  s.codex.set(CODEX_ID, th);
  const replies = [];
  let changed = 0;
  const holds = createHolds(s, () => (changed += 1));
  const ev = (sid) => ({ session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } });
  applyCodexPermission(th, ev(CODEX_ID), T0);
  applyHook(s, ev('a'), T0);
  for (const [vendor, sid] of [['codex', CODEX_ID], ['claude', 'a']]) assert.ok(holds.keep({ reply: (out) => (replies.push([vendor, out]), true), onClose() {} }, vendor, ev(sid)));
  const wait = () => buildView(s, T0).waits.find((w) => w.vendor === 'codex');
  const { id } = wait().answer;
  ctx.mock.timers.tick(CODEX_HOLD_MS - 1);
  assert.deepEqual([replies, wait().handedBack], [[], false]);
  ctx.mock.timers.tick(1);
  assert.deepEqual([replies, wait().handedBack, wait().answer, changed], [[['codex', null]], true, null, 1]);
  assert.equal(holds.answer(id, { allow: true }, t), false);
  ctx.mock.timers.tick(100 * CODEX_HOLD_MS);
  assert.equal(replies.length, 1);
  assert.equal(s.holds.size, 1, 'Claude 那条还能答');
});

/** 起一个真的服务，用真的 http 请求。 */
async function withServer(options, fn) {
  const server = await startHookServer({ port: 0, ...options });
  const { port } = server.address();
  const post = (body, { path = '/hook', method = 'POST', headers = {} } = {}) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { 'content-type': 'application/json', ...headers } });
    const done = new Promise((resolve, reject) => {
      req.on('error', reject);
      req.on('response', async (res) => resolve({ status: res.statusCode, text: Buffer.concat(await res.toArray()).toString() }));
    });
    req.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    return Object.assign(done, { req });
  };
  try {
    return await fn(post, port);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test('收钩子的服务：只收本机发来的 JSON，一律回空的 200；写坏的、太大的正文当没收到', async () => {
  const got = [];
  await withServer({ onEvent: (ev, _t, source) => void got.push([source, ev.n]) }, async (post, port) => {
    const ok = { status: 200, text: '' };
    assert.deepEqual(await post({ n: 1 }), ok);
    assert.deepEqual(await post({ n: '中文😀'.repeat(50_000) }), ok, '正文分好几段到，汉字不会被切坏');
    assert.deepEqual(await post({ n: 3 }, { path: '/hook/codex', headers: { host: `localhost:${port}` } }), ok);
    for (const body of ['', '{', 'null', '7', Buffer.alloc(33 * 1024 * 1024, 32)]) assert.deepEqual(await post(body), ok);
    for (const bad of [{ headers: { 'content-type': 'text/plain' } }, { headers: { host: 'evil.example:80' } }, { headers: { host: '127.0.0.1:1' } }, { path: '/other' }, { method: 'PUT' }]) assert.equal((await post({ n: 9 }, bad)).status, 404);
  });
  assert.deepEqual(got, [['claude', 1], ['claude', '中文😀'.repeat(50_000)], ['codex', 3]]);
});

test('收钩子的服务：批准请求可以先扣着，答了再回，只能回一次；别的事件不给扣；对方先断开认得出来', async () => {
  const held = [];
  await withServer({ onEvent: (ev, _t, _s, hold) => hold && ev.keep && Boolean(held.push(hold)) }, async (post) => {
    assert.equal((await post({ hook_event_name: 'Stop', keep: true })).text, '');
    assert.equal((await post({ hook_event_name: 'PermissionRequest' })).text, '', '不扣的马上回空');
    assert.equal((await post({ hook_event_name: 'PermissionRequest', keep: true }, { path: '/hook/codex' })).text, '', 'Codex 没带随机数：不给扣');
    const a = post({ hook_event_name: 'PermissionRequest', keep: true });
    await until(() => held.length === 1);
    assert.equal(held[0].reply({ yes: 1 }), true);
    assert.equal((await a).text, '{"yes":1}');
    assert.equal(held[0].reply(null), false);
    const b = post({ hook_event_name: 'PermissionRequest', keep: true });
    b.catch(() => {});
    await until(() => held.length === 2);
    const closed = new Promise((done) => held[1].onClose(done));
    b.req.destroy();
    await closed;
    assert.equal(held[1].reply({ yes: 1 }), false);
  });
});

test('Codex 的钩子只认灵动岛写进回复目录的决定：端口被人占着冒充"允许"、写在别的随机数名下、灵动岛没开，都什么也不交给 Codex', () =>
  inTemp(async (dir) => {
    const allow = '{"hookSpecificOutput":{"decision":{"behavior":"allow"}}}';
    const ask = (url) => relay({ url, dir, body: '{"hook_event_name":"PermissionRequest"}' });
    for (const [write, want] of [[(nonce) => writeReply(dir, nonce, allow), allow], [() => {}, ''], [() => writeReply(dir, 'b'.repeat(32), allow), '']]) {
      const fake = http.createServer((req, res) => {
        req.resume();
        write(req.headers[NONCE_HEADER]);
        res.end(allow);
      });
      await new Promise((up) => fake.listen(0, '127.0.0.1', up));
      const url = `http://127.0.0.1:${fake.address().port}/hook/codex`;
      assert.equal(await ask(url), want);
      await new Promise((down) => fake.close(down));
      const from = Date.now();
      assert.equal(await ask(url), '', '没人听');
      assert.ok(Date.now() - from < 1500, 'Codex 的批准框不能晚很多才出来');
    }
    assert.equal(takeReply(dir, 'b'.repeat(32)), allow);
    assert.equal(takeReply(dir, 'b'.repeat(32)), '', '取完就没了');
    for (const bad of ['../x', '', undefined, 'A'.repeat(32), `${'a'.repeat(32)}/x`]) assert.deepEqual([validNonce(bad), writeReply(dir, bad, allow)], [false, false]);
    assert.deepEqual(readdirSync(dir), []);
  }));

test('从头走到尾：Codex、Claude 问批准 → 岛上看到 → 在岛上答 → 决定只交给问的那一条', () =>
  inTemp(async (dir) => {
    const s = createState();
    setFiles(s, [desktop('a', 'local_a')]);
    const th = newThread({ id: CODEX_ID });
    s.codex.set(CODEX_ID, th);
    const holds = createHolds(s, () => {});
    const onEvent = (ev, at, source, hold) => {
      if (source === 'codex') applyCodexPermission(th, ev, at);
      else applyHook(s, ev, at);
      return holds.keep(hold, source, ev);
    };
    await withServer({ codexReplyDir: dir, onEvent }, async (post, port) => {
      const claude = post({ session_id: 'a', hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion', tool_input: ASK });
      const codex = relay({ url: `http://127.0.0.1:${port}/hook/codex`, dir, body: JSON.stringify({ session_id: CODEX_ID, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf dist' } }) });
      await until(() => s.holds.size === 2);
      const { waits } = buildView(s, Date.now());
      const id = (vendor) => waits.find((w) => w.vendor === vendor).answer.id;
      assert.ok(holds.answer(id('codex'), { allow: false }, t));
      assert.ok(holds.answer(id('claude'), { picks: [[1], [2, 0]] }, t));
      assert.deepEqual(JSON.parse(await codex).hookSpecificOutput.decision, { behavior: 'deny', message: t('answer_denied') });
      assert.deepEqual(JSON.parse((await claude).text).hookSpecificOutput.decision.updatedInput.answers, { '错误提示放在哪？': '弹出提示框', '顺手一起改哪些？': '记住登录, 报错文案' });
      assert.deepEqual([buildView(s, Date.now()).waits, s.holds.size, readdirSync(dir)], [[], 0, []]);
    });
  }));
