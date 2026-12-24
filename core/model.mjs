// 灵动岛的状态：把 Claude Code 的钩子事件、~/.claude/sessions 里的会话记录、Codex 桌面版的会话（core/codex.mjs）、
// shawn 的派活记录合成界面要显示的内容。纯函数，不碰文件、网络和时钟。
import { approveDetail, askForm, FILE_TOOLS, PLAN_MAX } from './answer.mjs';
import { makeT } from './i18n.mjs';
import { ago, baseName, clock, cut, dayStart, duration, HOUR, inputKey, MIN, oneLine, timer, tokenText, waited, whenText } from './text.mjs';

export const VENDORS = {
  claude: { name: 'Claude', mark: 'C' },
  gemini: { name: 'Gemini', mark: 'G' },
  codex: { name: 'Codex', mark: 'Cx' },
  grok: { name: 'Grok', mark: 'Gk' },
};
const vendorName = (v) => VENDORS[v]?.name ?? v;
const DISPATCH_VENDOR = { cursor: 'grok' }; // 派活记录里的 cursor 是经 Cursor 命令行跑 Grok
const OFFER = 'mcp__ccd_session__start_session';
const WAIT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', OFFER]);
// 存进状态的提示只记代号（key、params），用户自己的原文放 text；显示时才按语言拼，切换语言后已经在显示的也跟着换。
const say = (t, m) => m.text || t(m.key ?? 'turn_done', m.params);
const purpose = (t, p) => (p ? t(`purpose_${p}`) : '');
const joined = (...parts) => parts.filter(Boolean).join(' · ');

export const createState = () => ({
  files: new Map(), // Claude 会话编号 → ~/.claude/sessions 里那一份记录
  hooks: new Map(), // Claude 会话编号 → 钩子推出来的状态
  dispatches: new Map(), // 派活记录编号 → 一次 shawn 调用
  turns: [], // 今天 Claude 各轮的起止
  dismissed: new Map(), // `${key}:done|stop` → 收起的时间
  quota: {}, // 厂商 → { fiveHour, week, at }，见 core/quota.mjs
  codex: new Map(), // Codex 线程编号 → 状态（core/codex.mjs）
  holds: new Map(), // 扣着没回的批准请求（core/holds.mjs）：编号 → { owner, vendor, tool, input, raw }
});

/**
 * 只显示人在用的会话：桌面版的（有 host，能跳过去）和终端里的交互会话。`claude -p` 也登记成 interactive，
 * 从桌面会话里起的还继承了 entrypoint=claude-desktop，但没有 host（2026-12-11 实测），靠这一点排除派出去的 Claude。
 */
export function sessionKey(file) {
  if (file?.kind !== 'interactive') return null;
  return file.host || (file.entrypoint === 'cli' ? file.sessionId : null);
}

export function setFiles(state, files) {
  state.files = new Map(files.map((f) => [f.sessionId, f]));
}

/** 这个工具一用就要等你：选择题、批准计划、要不要另开会话。 */
function askWait(tool, input) {
  if (tool === 'AskUserQuestion') return { kind: 'answer', text: oneLine(input.questions?.[0]?.question ?? input.question), key: 'ask_waiting' };
  if (tool === 'ExitPlanMode') return { kind: 'decide', text: oneLine(input.plan), key: 'plan_ready' };
  return tool === OFFER && input.initiation === 'offer' ? { kind: 'decide', text: '', key: 'offer_session', params: { title: oneLine(input.title) } } : null;
}

/** 收一条钩子事件。这一轮结束时返回起止 { key, start, end }（给调用方落盘算今天的用时），别的情况返回 null。 */
export function applyHook(state, ev, t) {
  const sid = ev?.session_id;
  const event = ev?.hook_event_name;
  if (!sid) return null;
  if (event === 'SessionEnd') return state.hooks.delete(sid), null;
  if (!state.hooks.has(sid)) state.hooks.set(sid, { phase: 'idle', wait: null, stop: null, done: null, turnStart: null, partial: false, wrap: null, subagents: new Map(), at: 0 });
  const h = state.hooks.get(sid);
  const tool = ev.tool_name;
  const input = ev.tool_input ?? {};
  h.at = t;
  const begin = () => {
    h.phase = 'working';
    // 没看到这一轮的开头（灵动岛半路才开）：先记成现在，再用会话记录里的 busy 起点校正。
    if (h.turnStart == null) Object.assign(h, { turnStart: t, partial: true });
  };
  const endTurn = () => {
    const file = state.files.get(sid);
    const key = sessionKey(file);
    const start = h.turnStart != null && h.partial && file?.status === 'busy' ? Math.min(h.turnStart, file.statusUpdatedAt ?? Infinity) : h.turnStart;
    Object.assign(h, { phase: 'idle', turnStart: null, partial: false, wrap: null });
    h.subagents.clear();
    return start != null && key ? { key, start, end: t } : null;
  };

  switch (event) {
    case 'UserPromptSubmit':
      Object.assign(h, { phase: 'working', wait: null, stop: null, done: null, wrap: null, turnStart: t, partial: false });
      h.subagents.clear();
      break;
    case 'PreToolUse': {
      begin();
      const wait = askWait(tool, input);
      if (wait) h.wait = { ...wait, tool, since: t };
      else if (tool === 'mcp__ccd_turn__wrap_up') h.wrap = { recap: oneLine(input.recap, 200), ask: oneLine(input.ask) };
      break;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'PermissionDenied':
      begin();
      // 并行的别的工具跑完不算：只有等批准的那一个操作（同一个工具、同样的输入）有了结果才消掉。
      if (h.wait && h.wait.tool === tool && (h.wait.kind === 'approve' ? h.wait.input === inputKey(ev.tool_input) : WAIT_TOOLS.has(tool))) h.wait = null;
      break;
    case 'PermissionRequest': {
      begin();
      const ask = tool === OFFER ? null : askWait(tool, input);
      const extra = !ask ? approveWait(tool, input) : ask.kind === 'answer' ? { form: askForm(input) } : { plan: typeof input.plan === 'string' ? cut(input.plan.trim(), PLAN_MAX) : '' };
      const key = inputKey(ev.tool_input);
      // 还是刚才说要问的那一件（PreToolUse 记的没有 input），或者同一件又来一次：算同一张卡，等了多久接着算。
      const same = ask && h.wait?.tool === tool && (h.wait.input ?? key) === key;
      h.wait = { ...ask, ...extra, tool, input: key, since: same ? h.wait.since : t };
      break;
    }
    case 'Elicitation':
      begin();
      h.wait = { kind: 'input', text: oneLine(ev.message), key: 'elicit', tool: event, since: t };
      break;
    case 'ElicitationResult':
      if (h.wait?.kind === 'input') h.wait = null;
      break;
    case 'Stop':
      h.wait = h.wrap?.ask ? { kind: 'decide', text: h.wrap.ask, tool: 'wrap_up', since: t } : null;
      if (!h.wait) h.done = { text: h.wrap?.recap || oneLine(ev.last_assistant_message, 200), key: 'turn_done', since: t, turnStart: h.turnStart };
      return endTurn();
    case 'StopFailure':
      Object.assign(h, { wait: null, stop: { text: '', ...stopParts(ev), since: t } });
      return endTurn();
    case 'Interrupt':
      h.wait = null;
      return endTurn();
    case 'SubagentStart':
      begin();
      h.subagents.set(ev.agent_id ?? `${t}`, true);
      break;
    case 'SubagentStop':
      if (h.subagents.has(ev.agent_id)) h.subagents.set(ev.agent_id, false);
  }
  return null;
}

/** 等你批准一个操作：那一句话（命令、文件名、网址、工具名本身不翻译）和卡片上的完整原文。Codex 改文件用 apply_patch，取补丁里第一个文件名。 */
export function approveWait(tool, input) {
  const patched = () => [input].concat(Object.values(input ?? {})).map((x) => /\*\*\* (?:Update|Add|Delete) File: ([^\r\n]+)/.exec(typeof x === 'string' ? x : '')?.[1]).find(Boolean);
  const [key, x] =
    tool === 'Bash' || tool === 'PowerShell'
      ? ['approve_run', oneLine(input.command, 60)]
      : FILE_TOOLS.has(tool)
        ? ['approve_edit', baseName(input.file_path ?? input.notebook_path)]
        : tool === 'apply_patch'
          ? ['approve_edit', baseName(patched()?.trim()) || tool]
          : tool === 'WebFetch'
            ? ['approve_open', oneLine(input.url, 60)]
            : ['approve_use', (tool?.startsWith('mcp__') && tool.split('__').slice(2).join('__')) || tool];
  return { kind: 'approve', text: '', key, params: { x }, ...approveDetail(tool, input) };
}

// StopFailure 的 error 是官方定好的几种（code.claude.com/docs/en/hooks）。
const STOP_KEYS = {
  rate_limit: 'stop_rate_limit',
  authentication_failed: 'stop_auth',
  oauth_org_not_allowed: 'stop_auth',
  billing_error: 'stop_billing',
  account_on_hold: 'stop_billing',
  server_error: 'stop_server',
  max_output_tokens: 'stop_too_long',
};

/** 停住了说什么：认得的种类各一句；别的带上 Claude 显示的那句报错，代号本身不给人看（旧版的 error 是一句话，照旧当说明）。 */
function stopParts(ev) {
  const code = typeof ev.error === 'string' ? ev.error : '';
  if (Object.hasOwn(STOP_KEYS, code)) return { key: STOP_KEYS[code] };
  const details = typeof ev.error_details === 'string' ? ev.error_details : ev.error_details?.message;
  const detail = oneLine(ev.last_assistant_message || details || (/^[a-z_]*$/.test(code) ? '' : code) || ev.error?.message || ev.error_message, 40);
  return detail ? { key: 'api_error_detail', params: { detail } } : { key: 'api_error' };
}

/** shawn 每次派活写的开始和结束两行（agent-shawn 仓库的 src/island-log.mjs，格式见 README）。 */
export function applyDispatch(state, rec) {
  const d = state.dispatches.get(rec?.id);
  if (rec?.type === 'start') {
    const { id, purpose: why, cwd, pid } = rec;
    state.dispatches.set(id, { id, agent: DISPATCH_VENDOR[rec.agent] ?? rec.agent, purpose: why, key: rec.host || rec.session || null, cwd, pid, start: rec.t, end: null, ok: null, error: null, tokens: 0 });
  } else if (rec?.type === 'end' && d) {
    Object.assign(d, { end: rec.t, ok: rec.ok, error: rec.ok ? null : { code: rec.code, message: rec.message }, tokens: rec.tokens ?? 0 });
  }
}

/** shawn 的进程被强行结束、没写结束那一行的，按"中途停了"收尾。 */
export function markGone(state, isAlive, t) {
  for (const d of state.dispatches.values()) if (d.end == null && d.pid && !isAlive(d.pid)) Object.assign(d, { end: t, ok: false, error: { code: 'GONE', message: '' } });
}

/** 换天时丢掉昨天的：统计（还在跑的派活留着），和已经不在了的会话留下的状态、收起记录。 */
export function dropBefore(state, since) {
  state.turns = state.turns.filter((x) => x.end >= since);
  for (const [id, d] of state.dispatches) if (d.end != null && d.end < since) state.dispatches.delete(id);
  for (const [sid, h] of state.hooks) if (h.at < since && !state.files.has(sid)) state.hooks.delete(sid);
  const here = new Set([...[...state.files.values()].map(sessionKey), ...[...state.codex.keys()].map((id) => `codex:${id}`)]);
  for (const [k, t] of state.dismissed) if (t < since && !here.has(k.slice(0, k.lastIndexOf(':')))) state.dismissed.delete(k);
}

export function dismiss(state, key, what, t) {
  state.dismissed.set(`${key}:${what}`, t);
}

/** 会话在各家 App 里的地址；跳不了的（终端里的、已经关了的）是 null。 */
export function linkFor(state, key) {
  const id = key.startsWith('codex:') ? key.slice(6) : null;
  if (id != null) return state.codex.has(id) && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? `codex://threads/${id}` : null;
  return /^local_[\w-]+$/.test(key) && [...state.files.values()].some((f) => f.host === key) ? `claude://claude.ai/epitaxy/${key}` : null;
}

// ---------- 扣着的请求和等你的那一条对得上吗 ----------

const holderOf = (state, owner) => (owner.startsWith('codex:') ? state.codex : state.hooks).get(owner.slice(owner.indexOf(':') + 1));
const sameRequest = (hold, wait) => Boolean(wait && wait.tool === hold.tool && wait.input === hold.input);

/** 扣着的请求还有没有用：那个会话现在等的还是它。不是了（在 Claude 里答了、跑完了、这一轮结束了）就该放掉。 */
export const holdValid = (state, hold) => sameRequest(hold, holderOf(state, hold.owner)?.wait);

/**
 * 在岛上答完了：那个会话不再等你，马上收掉，不等工具跑完。
 * Codex 交回给它自己弹批准框时（handedBack）只做标记，提醒留着、只是不能在岛上答了。
 */
export function settleWait(state, owner, { handedBack = false } = {}) {
  const h = holderOf(state, owner);
  if (h?.wait) h.wait = handedBack ? { ...h.wait, handedBack } : null;
}

/** 这一条等你的能不能在岛上答：有扣着的请求才能。给界面要的内容。 */
function answerView(state, owner, wait) {
  const id = [...state.holds].find(([, h]) => h.owner === owner && sameRequest(h, wait))?.[0];
  if (id == null) return null;
  if (wait.kind === 'answer') return wait.form ? { id, form: wait.form } : null;
  if (wait.kind === 'decide') return wait.plan != null ? { id, plan: wait.plan } : null;
  return wait.detail ? { id, why: wait.why, detail: wait.detail } : null;
}

// ---------- 界面要的内容 ----------

const CODEX_STALE = 30 * MIN; // Codex 这么久没写新记录、又没说做完：当它已经不在跑了（被强关）
const CODEX_WAIT_STALE = 8 * HOUR; // 等你批准的同理：被强关时不会写出结果

/** 人在用的会话，Claude 和 Codex 换成同一个形状；同一条桌面会话有好几份记录时用最近有动静的那份。 */
function visibleSessions(state, now, today) {
  const byKey = new Map();
  for (const f of state.files.values()) {
    const key = sessionKey(f);
    const hook = state.hooks.get(f.sessionId);
    if (!key || (byKey.has(key) && (byKey.get(key).hook?.at ?? 0) >= (hook?.at ?? 0))) continue;
    byKey.set(key, { key, jumpable: Boolean(f.host), title: f.name && f.nameSource !== 'derived' ? f.name : baseName(f.cwd), busySince: f.status === 'busy' ? (f.statusUpdatedAt ?? null) : null, busy: f.status === 'busy', vendor: 'claude', owner: `claude:${f.sessionId}`, hook });
  }
  for (const th of state.codex.values()) {
    const wait = th.wait && now - Math.max(th.at, th.wait.since) < CODEX_WAIT_STALE ? th.wait : null;
    const working = th.phase === 'working' && (now - th.at < CODEX_STALE || wait);
    if (!working && !wait && th.at < today) continue;
    const key = `codex:${th.id}`;
    byKey.set(key, { key, jumpable: Boolean(th.id), title: th.title || baseName(th.cwd), busySince: null, busy: false, vendor: 'codex', owner: key, hook: { phase: working ? 'working' : 'idle', wait, stop: th.stop, done: th.done, turnStart: working ? th.turnStart : null, subagents: new Map() } });
  }
  return [...byKey.values()];
}

/** hide：不在灵动岛里显示的几家：它们的会话、"今天"卡片和头像都不出现（移出去的那家收不到让等待消失的事件，留着会一直占着胶囊）。 */
export function buildView(state, now, { muted = false, lang = 'zh', hide = [] } = {}) {
  const t = makeT(lang);
  const today = dayStart(now);
  const sessions = visibleSessions(state, now, today).filter((s) => !hide.includes(s.vendor));
  const dispatches = [...state.dispatches.values()].filter((d) => d.end == null || d.end >= today).sort((a, b) => a.start - b.start);
  const running = dispatches.filter((d) => d.end == null);
  const since = (key, from) => dispatches.filter((d) => d.key === key && d.start >= (from ?? today));
  const chips = (key, from) => since(key, from).map((d) => chip(d, now, t));
  const waits = [];
  const stops = [];
  const working = [];
  const done = [];
  const selfBusy = new Set(); // 哪几家自己在干活（不算只是派出去的别家在跑）
  for (const { key, title, vendor, jumpable, owner, busy, busySince, hook: h } of sessions) {
    const base = { key, title, vendor, jumpable };
    const shows = (what) => h?.[what] && (state.dismissed.get(`${key}:${what}`) ?? -1) < h[what].since;
    if (h?.wait) {
      const { kind, since: at, handedBack } = h.wait;
      waits.push({ ...base, id: `${key}:w${at}`, label: t(`wait_tag_${kind}`), head: t(`wait_head_${kind}`), text: say(t, h.wait), since: at, time: waited(now - at, t), answer: answerView(state, owner, h.wait), handedBack: Boolean(handedBack) });
      continue;
    }
    if (shows('stop')) {
      stops.push({ ...base, id: `${key}:s${h.stop.since}`, text: h.stop.key === 'stop_rate_limit' ? rateLimitText(state, now, t) : say(t, h.stop), since: h.stop.since, time: ago(now - h.stop.since, t) });
      continue;
    }
    // 有钩子状态时以钩子为准（会话记录的 busy/idle 会慢一拍）；灵动岛半路才开、还没收到钩子时才看会话记录。
    const self = h ? h.phase === 'working' : busy;
    if (self) selfBusy.add(vendor);
    if (self || running.some((d) => d.key === key)) {
      const start = h?.turnStart == null ? busySince : h.partial && busySince ? Math.min(h.turnStart, busySince) : h.turnStart;
      const subs = [...(h?.subagents.values() ?? [])];
      const live = subs.filter(Boolean).length;
      const sub = subs.length ? [{ id: 'sub', vendor: 'claude', label: t('subtasks', { n: live || subs.length }), state: live ? 'running' : 'ok', time: '' }] : [];
      working.push({ ...base, start: start ?? now, time: start ? t('running_for', { d: duration(now - start, t) }) : '', chips: [...sub, ...chips(key, h?.turnStart == null ? null : start)] });
    } else if (shows('done')) {
      const { since: at, turnStart } = h.done;
      done.push({ ...base, id: `${key}:d${at}`, text: say(t, h.done), since: at, time: ago(now - at, t), chips: chips(key, turnStart), helped: helped(since(key, turnStart), t) });
    }
  }
  waits.sort((a, b) => a.since - b.since);
  stops.sort((a, b) => a.since - b.since);
  working.sort((a, b) => a.start - b.start);
  done.sort((a, b) => b.since - a.since);

  // 头像：Claude 常驻；别家今天有会话或被派过活才出现。圈在转 = 它自己在干活；角标 = 它有几条会话在跑。
  const of = (list, v) => list.filter((x) => x.vendor === v);
  const avatars = Object.keys(VENDORS)
    .filter((v) => !hide.includes(v) && (v === 'claude' || of(sessions, v).length || dispatches.some((d) => d.agent === v)))
    .map((vendor) => ({
      vendor,
      mark: VENDORS[vendor].mark,
      running: selfBusy.has(vendor) || running.some((d) => d.agent === vendor),
      count: of(working, vendor).length,
      doneDot: of(done, vendor).length > 0,
    }));

  // 小胶囊上写什么：在跑的（time 是跑了多久）、做完几件；note 是后面那句小字，还有几件等你、停住了。只有急事、别的都没有时是 quiet，不变暗。
  const [helper] = running;
  const first = helper ? { text: `${vendorName(helper.agent)} ${purpose(t, helper.purpose)}`, start: helper.start } : working[0] && { text: working[0].title, start: working[0].start };
  const small = first ? { type: 'working', text: first.text, time: timer(now - first.start) } : done.length ? { type: 'doneSummary', text: t('n_done', { n: done.length }) } : { type: waits.length || stops.length ? 'quiet' : 'idle', text: '' };
  small.note = joined(waits.length && t('n_wait', { n: waits.length }), stops.length && t('n_stop', { n: stops.length }));

  return {
    small, avatars, waits, stops, working, done, muted,
    today: todayStats(state, sessions, working, dispatches, today, now, t).filter((x) => !hide.includes(x.vendor)),
    agents: agentViews(sessions, dispatches, now, today, t),
    quota: quotaDetails(state, now, t),
    lang: t.lang,
  };
}

function chip(d, now, t) {
  const st = d.end == null ? 'running' : d.ok ? 'ok' : 'fail';
  const what = st === 'fail' ? (knownFail(d.error, t) ?? t('fail_generic')) : purpose(t, d.purpose);
  return { id: d.id, vendor: d.agent, label: `${vendorName(d.agent)} ${what}`.trim(), state: st, time: st === 'running' ? timer(now - d.start) : st === 'ok' ? duration(d.end - d.start, t) : '' };
}

function helped(dispatches, t) {
  const by = dispatches.filter((d) => d.agent !== 'claude').map((d) => vendorName(d.agent));
  const names = [...new Set(by)];
  if (names.length > 1) return t('helped_many', { names: names.join(t('list_sep')) });
  return names.length ? t('helped_n', { name: names[0], n: by.length }) : '';
}

/** "今天各家"：今天有动静、或者查得到额度的几家，每家两个额度环（5 小时、本周，按剩余算），外加今天出了几次力。 */
function todayStats(state, sessions, working, dispatches, today, now, t) {
  const claude = new Set([...state.turns.filter((x) => x.end >= today), ...working.filter((w) => w.vendor === 'claude')].map((x) => x.key));
  return Object.entries(VENDORS).flatMap(([vendor, { name, mark }]) => {
    const runs = dispatches.filter((d) => d.agent === vendor);
    const open = sessions.filter((s) => s.vendor === vendor).length;
    const own = vendor === 'claude' ? claude.size : open;
    const running = working.some((w) => w.vendor === vendor) || runs.some((d) => d.end == null);
    // Grok 查不到额度：今天最后一次派活是因为额度失败的，就标成用完。
    const quota = vendor === 'grok' && runs.at(-1)?.error?.code === 'QUOTA_EXHAUSTED' ? { fiveHour: { left: 0 } } : state.quota[vendor];
    const bars = [quotaBar(t('quota_5h'), quota?.fiveHour, now), quotaBar(t('quota_week'), quota?.week, now)];
    if (!running && !own && !open && !runs.length && bars.every((b) => b.level === 'none')) return [];
    // 有自己的会话就数会话（再加上被派活的次数）；只被派过活的数次数。
    const count = joined((own || vendor === 'claude') && t('n_sessions', { n: own }), vendor !== 'claude' && (runs.length || !own) && t('n_runs', { n: runs.length }));
    return [{ vendor, name, mark, running, count, bars, old: quotaOld(quota, now, t) }];
  });
}

const QUOTA_LOW = 20;
// 半小时没查到新数（10 分钟查一次，连着三次没查成）就算旧的：环变淡，详情页写是多久前的。
const quotaOld = (q, now, t) => (q?.at && now - q.at > 30 * MIN ? t('quota_old', { ago: ago(now - q.at, t) }) : '');

function quotaBar(label, w, now) {
  if (typeof w?.left !== 'number') return { label, left: 0, level: 'none', text: '—' };
  const left = w.resetsAt && now >= w.resetsAt ? 100 : w.left; // 过了重置时间还没查到新数：按已经恢复满额显示
  return { label, left, level: left === 0 ? 'out' : left <= QUOTA_LOW ? 'low' : 'ok', text: `${left}%` };
}

/** 智能体详情页的额度：每家 5 小时、本周两格（带什么时候重置），Codex 有没有额外点数，Gemini 同一份订阅里别的模型组。 */
function quotaDetails(state, now, t) {
  const bar = (label, w) => ({ ...quotaBar(label, w, now), resets: w?.resetsAt > now ? t('resets_at', { when: whenText(w.resetsAt, now, t) }) : '' });
  const bars = (q) => [bar(t('quota_5h_long'), q.fiveHour), bar(t('quota_week_long'), q.week)];
  // agy 的组名是英文（"Claude and GPT models"），认得的换成当前语言。
  const group = (g) => ({ name: /claude/i.test(g.name) && /gpt/i.test(g.name) ? t('agy_group_3p') : g.name, bars: bars(g) });
  return Object.fromEntries(Object.entries(state.quota).map(([v, q]) => [v, { bars: bars(q), others: (q.others ?? []).map(group), credits: q.credits === true, old: quotaOld(q, now, t) }]));
}

/** 撞到用量上限：额度里有用完的就写几点恢复（两个都用完按晚的那个）。显示时才算，额度补查回来已经显示的跟着改。 */
function rateLimitText(state, now, t) {
  const { fiveHour, week } = state.quota.claude ?? {};
  const until = [fiveHour, week].filter((w) => w?.left === 0 && w.resetsAt > now).map((w) => w.resetsAt);
  return until.length ? t('stop_rate_limit_at', { when: whenText(Math.max(...until), now, t) }) : t('stop_rate_limit');
}

/** 每家今天被派的活（点"今天各家"的卡片进来那一页），新的在前。跨午夜的用时只算零点以后。 */
function agentViews(sessions, dispatches, now, today, t) {
  const row = (d) => {
    const session = sessions.find((s) => s.key === d.key);
    const p = { purpose: purpose(t, d.purpose), clock: clock(d.start) };
    const why = knownFail(d.error, t) ?? oneLine(d.error?.message, 60);
    const text =
      d.end == null
        ? t('disp_running', { ...p, t: timer(now - d.start) })
        : d.ok
          ? joined(p.purpose, p.clock, duration(d.end - d.start, t), d.tokens && `${tokenText(d.tokens, t)} token`)
          : t(why ? 'disp_fail' : 'disp_fail_plain', { ...p, why });
    return { id: d.id, key: d.key, jumpable: Boolean(session?.jumpable), title: session?.title ?? baseName(d.cwd), state: d.end == null ? 'running' : d.ok ? 'ok' : 'fail', text };
  };
  return Object.fromEntries(
    Object.entries(VENDORS).flatMap(([v, { name, mark }]) => {
      const mine = dispatches.filter((d) => d.agent === v).reverse();
      if (!mine.length) return [];
      const rows = mine.map(row);
      const n = (st) => rows.filter((r) => r.state === st).length;
      const ms = mine.reduce((sum, d) => sum + Math.max(0, (d.end ?? now) - Math.max(d.start, today)), 0);
      const tokens = mine.reduce((sum, d) => sum + (d.tokens || 0), 0);
      return [[v, { name, mark, rows, summary: joined(n('ok') && t('n_ok', { n: n('ok') }), n('fail') && t('n_fail', { n: n('fail') }), duration(ms, t), tokens && `${tokenText(tokens, t)} token`) }]];
    }),
  );
}

const FAILS = { QUOTA_EXHAUSTED: 'fail_quota', TIMEOUT: 'fail_timeout', GONE: 'fail_gone' };
/** 派活没跑成的原因里认得的几种；不认得的是 null（小标签写"没跑成"，今天的记录写 shawn 记下的原文）。 */
function knownFail(error, t) {
  const key = Object.hasOwn(FAILS, error?.code) ? FAILS[error.code] : /重新登录/.test(error?.message ?? '') ? 'fail_login' : null;
  return key && t(key);
}
