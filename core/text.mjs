// 文字和时间怎么写给人看。纯函数，t 是 makeT 给的当前语言。

/** 截到 max 个字，截掉了加省略号；不从表情这类占两个编码单位的字中间切开。 */
export const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : s);

/** 一段 Markdown 的第一行有字的，去掉开头的标题、列表、引用记号和加粗。 */
export function oneLine(text, max = 80) {
  if (typeof text !== 'string') return '';
  const line = text.split(/\r?\n/).map((l) => l.replace(/^[\s#>*\-]+/, '').replaceAll('**', '').trim()).find(Boolean);
  return line ? cut(line, max) : '';
}

export const baseName = (p) => (p ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';
/** 同一个请求认不认得出：工具的输入原样压成一行。 */
export const inputKey = (input) => JSON.stringify(input ?? {});

export const MIN = 60_000;
export const HOUR = 60 * MIN;
const pad = (n) => String(n).padStart(2, '0');

export const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);

/** 正在跑的计时：3:12、1:05:12。 */
export function timer(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** 已经结束的时长：40 秒、4 分、1 小时 12 分。 */
export function duration(ms, t) {
  const s = Math.max(0, Math.round(ms / 1000));
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  if (s < 60) return t('dur_sec', { n: s });
  if (!h) return t('dur_min', { n: m });
  return m ? t('dur_hm', { h, m }) : t('dur_h', { h });
}

export const waited = (ms, t) => (ms < MIN ? t('just_now') : t('waited', { d: duration(ms, t) }));

export function ago(ms, t) {
  if (ms < MIN) return t('just_now');
  if (ms < HOUR) return t('min_ago', { n: Math.floor(ms / MIN) });
  return ms < 24 * HOUR ? t('hour_ago', { n: Math.floor(ms / HOUR) }) : t('day_ago', { n: Math.floor(ms / (24 * HOUR)) });
}

export function clock(at) {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 什么时候（额度重置、恢复）：今天的写几点，明天的写明天几点，一周内写星期几、几点，再远写几月几号。 */
export function whenText(at, now, t) {
  const d = new Date(at);
  if (dayStart(at) === dayStart(now)) return clock(at);
  if (dayStart(at) === dayStart(new Date(now).setDate(new Date(now).getDate() + 1))) return `${t('tomorrow')} ${clock(at)}`;
  return `${at - now < 7 * 24 * HOUR ? t('weekdays').split(' ')[d.getDay()] : `${d.getMonth() + 1}/${d.getDate()}`} ${clock(at)}`;
}

/** token 数：中文按万（1.2 万），英文按 k / M（12k、1.2M）。 */
export function tokenText(n, t) {
  const short = (x) => x.toFixed(1).replace(/\.0$/, '');
  if (t.lang === 'zh') return n >= 10_000 ? `${short(n / 10_000)} 万` : String(n);
  return n >= 1e6 ? `${short(n / 1e6)}M` : n >= 1000 ? `${short(n / 1000)}k` : String(n);
}
