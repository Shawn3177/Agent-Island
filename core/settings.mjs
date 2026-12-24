// 设置（~/.agent-shawn/island/settings.json）：读进来、改名单、现在接着哪几家。纯函数。
import { validPosition } from './layout.mjs';
import { VENDORS } from './model.mjs';
import { PROVIDERS, withAgent } from './providers.mjs';

export const LANG_CHOICES = ['system', 'zh', 'en'];
export const THEME_CHOICES = ['system', 'dark', 'light'];
/** 有"在灵动岛里显示"开关的几家：灵动岛里有它们的"今天"卡片和头像，开关不像 Claude、Codex 那样管会话。 */
export const SHOW_SWITCH = Object.keys(VENDORS).filter((v) => v !== 'claude' && v !== 'codex');

/** 存下来的设置读回来：没有的、写坏了的那几项按默认的来，不能因为它打不开。 */
export function loadSettings(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bool = (k, d) => (typeof s[k] === 'boolean' ? s[k] : d);
  const known = (list) => [...new Set(list)].filter((v) => PROVIDERS.some((p) => p.vendor === v));
  return {
    muted: bool('muted', false),
    dock: bool('dock', true),
    codexSessions: bool('codexSessions', true),
    lang: LANG_CHOICES.includes(s.lang) ? s.lang : 'system',
    theme: THEME_CHOICES.includes(s.theme) ? s.theme : 'system',
    position: validPosition(s.position),
    ...(Array.isArray(s.agents) && { agents: known(s.agents) }), // 用户加过、移出过才有
    hidden: Array.isArray(s.hidden) ? known(s.hidden) : [], // Gemini、Grok 里开关关着的
  };
}

/** Codex 接没接：开关开着，并且在智能体页的名单里（名单是用户定的：移出去了就不接，哪怕开关的值没存上）。 */
export const codexOn = (s) => s.codexSessions && (!s.agents || s.agents.includes('codex'));

/** 不在灵动岛里显示的几家：没加进智能体页的，和开关关着的。还没定过名单时照旧都显示（没查过登录，不知道用哪几家）。 */
export const hiddenVendors = (s) => [...new Set([...(s.agents ? Object.keys(VENDORS).filter((v) => !s.agents.includes(v)) : []), ...s.hidden])];

/** 加进来 / 移出去：开关跟着。Codex 的名单和接入开关一起改、一起存（分两次存、第二次没存上，重启后就成了"移出了却还接着"）。 */
export const setListed = (s, list, vendor, on) => ({ ...s, agents: withAgent(list, vendor, on), hidden: s.hidden.filter((v) => v !== vendor), ...(vendor === 'codex' && { codexSessions: on }) });
