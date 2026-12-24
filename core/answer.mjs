// 在岛上直接答：Claude 的 PermissionRequest 钩子（选择题、批准计划、批准操作）和 Codex 的（批准操作），灵动岛先不回，
// 等用户在岛上点了再把决定写进回复。这里是纯函数：什么能在岛上答、卡片上放什么、回复怎么拼。
// 2026-12-12 用 Claude Code 2.1.341 实测：扣着回复时 Claude 自己的卡片照常显示，谁先答算谁的；在 Claude 里答了，钩子的连接不会断。
// 回复照官方文档（code.claude.com/docs/en/hooks、learn.chatgpt.com/docs/hooks）：
//   选择题：allow + updatedInput 原样带回 questions，加 answers（问题原文 → 选的选项名，多选用逗号连起来）
//   批准计划：allow + updatedInput 原样带回（只回 allow，Claude 不认，实测）
//   批准操作：allow；拒绝：deny + message（Claude 再加 interrupt，和在 Claude 里点"不"一样停下来等你）
//   Codex 只认 allow / deny + message，带 updatedInput 或 interrupt 会被当成拒绝。
import { oneLine } from './text.mjs';

export const DETAIL_MAX = 4000; // 批准卡片上看得完的原文长度；更长的回 Claude / Codex 自己的批准框批
export const PLAN_MAX = 20_000;

const list = (x) => (Array.isArray(x) ? x : []);
const str = (x) => (typeof x === 'string' ? x : '');
const repeats = (xs) => new Set(xs).size !== xs.length;

/**
 * 选择题整理成界面要的样子；分不清、答不全的返回 null（不在岛上答）：没有题、选项没名字，
 * 两道题原文一样（回复按问题原文记答案，后一题会盖掉前一题），一题里两个选项同名（Claude 分不出选的是哪个）。
 */
export function askForm(input) {
  const form = list(input?.questions).map((q) => ({
    q: str(q?.question),
    header: oneLine(q?.header, 30),
    multi: Boolean(q?.multiSelect),
    options: list(q?.options).map((o) => ({ label: str(o?.label), desc: oneLine(o?.description, 120) })),
  }));
  const bad = (q) => !q.q || !q.options.length || q.options.some((o) => !o.label) || repeats(q.options.map((o) => o.label));
  return !form.length || form.some(bad) || repeats(form.map((q) => q.q)) ? null : form;
}

/**
 * 用户在岛上的选择 → 钩子的回复。拿不准的（选项对不上、少答了题）返回 null，不替用户做决定。
 * hold 是扣着的那次请求 { vendor, tool, raw }；choice 是 { allow } 或 { picks: 每题选了第几个 }；t 给拒绝时告诉模型的那句。
 */
export function answerOutput({ vendor, tool, raw }, choice, t) {
  const out = (decision) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
  const claude = vendor === 'claude';
  if (claude && tool === 'AskUserQuestion') {
    const form = askForm(raw);
    const picks = list(choice?.picks);
    const fits = (q, p) => Array.isArray(p) && p.length && (q.multi || p.length === 1) && !repeats(p) && p.every((n) => Number.isInteger(n) && n >= 0 && n < q.options.length);
    if (!form || picks.length !== form.length || !form.every((q, i) => fits(q, picks[i]))) return null;
    return out({ behavior: 'allow', updatedInput: { ...raw, answers: Object.fromEntries(form.map((q, i) => [q.q, picks[i].map((n) => q.options[n].label).join(', ')])) } });
  }
  if (typeof choice?.allow !== 'boolean') return null;
  const plan = claude && tool === 'ExitPlanMode';
  if (choice.allow) return out({ behavior: 'allow', ...(plan && { updatedInput: raw }) });
  return out({ behavior: 'deny', message: t(plan ? 'plan_denied' : 'answer_denied'), ...(claude && { interrupt: true }) });
}

// 只放一样原文就看得全的工具：主字段，和不影响"要做什么"的其余参数。多出别的参数（比如 dangerouslyDisableSandbox）就整份参数都显示。
const SHELL = ['command', 'description', 'timeout', 'run_in_background'];
const PLAIN = { Bash: SHELL, PowerShell: SHELL, apply_patch: ['command'], WebFetch: ['url', 'prompt'] };
export const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * 批准卡片上的两样：AI 自己写的这一步要干什么（只当标题），和要批准的完整原文。
 * 原文一定整段显示、不截断：标题是 AI 写的，可能和实际要做的不一样，用户要能对着原文批。
 * 拿不出完整原文的（改文件：看不到改什么；原文太长）detail 是 null，不在岛上批。
 */
export function approveDetail(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  const plain = Object.hasOwn(PLAIN, tool) ? PLAIN[tool] : null;
  let text = '';
  if (plain && typeof i[plain[0]] === 'string' && Object.keys(i).every((k) => plain.includes(k))) text = i[plain[0]].trim();
  else if (!FILE_TOOLS.has(tool) && Object.keys(i).length) text = JSON.stringify(i, null, 2);
  return { why: oneLine(i.description, 120), detail: text && text.length <= DETAIL_MAX ? text : null };
}

/** 这个请求能不能在岛上答。答不了的不扣着（Codex 要等钩子回了才弹自己的批准框）。 */
export function canAnswer(tool, input) {
  if (tool === 'AskUserQuestion') return askForm(input) != null;
  if (tool === 'ExitPlanMode') return str(input?.plan).trim() !== '' && input.plan.trim().length <= PLAN_MAX;
  return approveDetail(tool, input).detail != null;
}
