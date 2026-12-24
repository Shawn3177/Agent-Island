// 各家额度：把各自的原始输出解析成一个样子 { fiveHour, week }，每个窗口是 { left: 剩余百分比, resetsAt? }，查不到是 null。
// Codex 另有 credits（有没有额外点数）、plan（套餐）；Gemini 另有 others（同一份订阅里别的模型组）。解析是纯函数，样本都来自真实输出（2026-12-11）。
import { MIN } from './text.mjs';

/** 剩余往上取整：只有真的一点不剩才是 0，还剩 0.4% 不算用完。 */
const remaining = (n) => (n > 0 ? Math.min(100, Math.max(1, Math.ceil(n - 1e-9))) : 0);

/** Claude：`claude -p "/usage"` 的文字，例如 "Current session: 19% used · resets Dec 11, 2pm (Asia/Singapore)"。now 用来推重置时间是哪一年。 */
export function parseClaudeUsage(text, now = Date.now()) {
  const pick = (name) => {
    const m = new RegExp(`${name}:\\s*(\\d+(?:\\.\\d+)?)%\\s*used([^\\n]*)`, 'i').exec(text);
    const resetsAt = m && parseClaudeReset(/resets\s+(.+)/i.exec(m[2])?.[1], now);
    return m && { left: remaining(100 - Number(m[1])), ...(resetsAt && { resetsAt }) };
  };
  const [fiveHour, week] = [pick('Current session'), pick('Current week \\(all models\\)')];
  return fiveHour || week ? { fiveHour, week } : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const HALF_YEAR = 180 * 24 * 3600 * 1000;

/**
 * Claude 写的重置时间 "Dec 11, 2pm (Asia/Singapore)"、"2:30pm (Asia/Singapore)"：按括号里的时区换成时间戳，认不出是 null。
 * 不写年份：比现在早半年以上的是明年的（12 月看到 "Jan 2"）；只写钟点、已经过了的是明天的。
 */
export function parseClaudeReset(text, now = Date.now()) {
  const m = /^(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i.exec(String(text ?? '').trim());
  if (!m) return null;
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: m[6].trim(), hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  } catch {
    return null; // 不认识的时区
  }
  /** 时间戳 → 那个时区里的钟面（当成 UTC 的时间戳）。 */
  const wall = (t) => {
    const w = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  };
  const today = new Date(wall(now));
  const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : today.getUTCMonth();
  if (month < 0) return null;
  // 钟面 → 时间戳：减去那个时区比 UTC 快多少。快多少要按结果那一刻的算，夏令时切换前后不一样，所以拿第一次的结果再算一遍。
  const at = (year, day) => {
    const clock = Date.UTC(year, month, day, (Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0), Number(m[4] ?? 0));
    const first = clock - (wall(clock) - clock);
    return clock - (wall(first) - first);
  };
  const [year, day] = [today.getUTCFullYear(), m[1] ? Number(m[2]) : today.getUTCDate()];
  const t = at(year, day);
  if (m[1]) return t < now - HALF_YEAR ? at(year + 1, day) : t;
  return t <= now ? at(year, day + 1) : t;
}

/** Gemini：`agy usage --json` 里 command.data.groups 的 "Gemini Models" 那一组；没有那一组就当查不到，不拿别组的数凑。 */
export function parseAgyUsage(json) {
  const groups = [json?.command?.data?.groups].flat().filter((g) => typeof g?.name === 'string');
  const windows = (g) => {
    const win = (name) => {
      const b = g.buckets?.find((x) => x.window === name);
      return typeof b?.remaining_fraction === 'number' ? { left: remaining(b.remaining_fraction * 100), resetsAt: Date.parse(b.reset_time) || null } : null;
    };
    return { fiveHour: win('5h'), week: win('weekly') };
  };
  const any = (w) => w.fiveHour || w.week;
  const mine = groups.find((g) => /gemini/i.test(g.name));
  if (!mine || !any(windows(mine))) return null;
  return { ...windows(mine), others: groups.filter((g) => g !== mine).map((g) => ({ name: g.name, ...windows(g) })).filter(any) };
}

/** Codex：每次运行写进 rollout-*.jsonl 的 payload.rate_limits，取文件里最后一条。只有 Codex 跑过才会更新：过了重置时间的窗口按已经恢复满额算。 */
export function parseCodexRollout(text, now) {
  for (const line of String(text ?? '').split('\n').reverse()) {
    if (!line.includes('"rate_limits"')) continue;
    let rate;
    try {
      rate = JSON.parse(line).payload.rate_limits;
    } catch {}
    if (!rate) continue;
    const by = (long) => [rate.primary, rate.secondary].find((w) => w && (w.window_minutes ?? 0) > 600 === long);
    const win = (w) => {
      if (typeof w?.used_percent !== 'number') return null;
      const resetsAt = w.resets_at ? w.resets_at * 1000 : null;
      return { left: resetsAt && now >= resetsAt ? 100 : remaining(100 - w.used_percent), resetsAt };
    };
    const [fiveHour, week] = [win(by(false) ?? rate.primary), win(by(true) ?? rate.secondary)];
    return fiveHour || week ? { fiveHour, week, credits: Boolean(rate.credits?.has_credits), plan: typeof rate.plan_type === 'string' ? rate.plan_type : null } : null;
  }
  return null;
}

const AGAIN = 3 * MIN;

/**
 * 什么时候查额度。ask 是 { 哪家: () => 额度 }：给了数就记下；null 是跑成了但里面没有这家的额度，清掉旧数显示"—"；
 * undefined 是没跑成，留着上次的数（过半小时界面标成旧的），顺手看一眼是不是掉了登录。
 * io：hidden(哪家) 不显示的不查；signedOut(哪家)、glance(哪家) 查登录；onChange() 数变了；log。
 */
export function createQuotas(quota, ask, io) {
  const last = {};
  const busy = new Set();
  /** force：到点了、用户点了刷新。不给就是"刚干完活补查"，同一家 3 分钟内不重复。 */
  return async function refresh(vendor, force = false) {
    if (!Object.hasOwn(ask, vendor) || busy.has(vendor) || io.hidden(vendor)) return;
    // 查到没登录就先不查额度（查也是白查、只会记一行错），到点只看登没登录；登录了再接着查。
    const local = vendor === 'codex'; // 读它自己的运行记录，不用登录
    if (!local && io.signedOut(vendor)) return force ? io.glance(vendor) : undefined;
    if (!force && Date.now() - (last[vendor] ?? -Infinity) < AGAIN) return;
    last[vendor] = Date.now();
    busy.add(vendor);
    try {
      const q = await ask[vendor]();
      if (q === undefined) return local ? undefined : void io.glance(vendor);
      if (q === null) delete quota[vendor];
      else quota[vendor] = { ...q, at: Date.now() };
      io.onChange();
    } catch (e) {
      io.log(`查 ${vendor} 额度失败：${e.message}`);
    } finally {
      busy.delete(vendor);
    }
  };
}

/** 上次存下来的额度：写坏了的那几家不要。 */
export const loadQuotas = (raw) => Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([, q]) => q && typeof q === 'object' && Number.isFinite(q.at)));
