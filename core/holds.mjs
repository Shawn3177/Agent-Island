// 扣着没回的批准请求：用户在岛上点了再把决定回给 Claude / Codex（能不能答、怎么拼回复见 core/answer.mjs）。
// 守着这几条（test/proofs.test.mjs 把所有能走到的状态走了一遍）：一个会话最多扣一条；每一条最多回一次，不会一直扣着；
// 决定只回给用户在卡片上看到的那一条；那个会话等的已经不是它了（在 Claude 里答了、跑完了、这一轮结束了）就回空放掉。
import { answerOutput, canAnswer } from './answer.mjs';
import { holdValid, settleWait } from './model.mjs';
import { inputKey } from './text.mjs';

// Codex 要等钩子跑完才弹自己的批准框，不能一直扣着：最多 2 分钟，要比 core/codexHookClient.mjs 等的 125 秒短。
export const CODEX_HOLD_MS = 120_000;

/** onChange：扣着的变了、不是由调用方引起的（对方断开、扣满时间），界面要跟着更新。 */
export function createHolds(state, onChange) {
  const holds = state.holds; // 编号 → { owner, vendor, tool, input, raw, reply, timer }
  let seq = 0;

  const forget = (id) => {
    const h = holds.get(id);
    clearTimeout(h?.timer);
    holds.delete(id);
    return h;
  };
  /** 回复并放掉：out 是决定，null 是没意见。送到了没有。 */
  const release = (id, out = null) => forget(id)?.reply(out) ?? false;
  const releaseWhere = (pred) => {
    for (const [id, h] of [...holds]) if (pred(h)) release(id);
  };
  /** Codex 那条交回给它自己弹批准框：提醒留着，标上"已交回"，岛上不能再答。 */
  const handBack = (id) => {
    const h = holds.get(id);
    if (h?.vendor !== 'codex') return;
    release(id);
    settleWait(state, h.owner, { handedBack: true });
    onChange();
  };

  return {
    /** 扣着这一条，返回扣没扣。同一个会话又来一条时，提醒只跟着最新的，之前扣着的放掉（内容一样的两条分不清，不能答错）。 */
    keep(hold, vendor, ev) {
      if (!hold || !canAnswer(ev.tool_name, ev.tool_input)) return false;
      const owner = `${vendor}:${ev.session_id}`;
      releaseWhere((h) => h.owner === owner);
      const id = ++seq;
      const timer = vendor === 'codex' ? setTimeout(handBack, CODEX_HOLD_MS, id) : null;
      holds.set(id, { owner, vendor, tool: ev.tool_name, input: inputKey(ev.tool_input), raw: ev.tool_input ?? {}, reply: hold.reply, timer });
      hold.onClose(() => forget(id) && onChange());
      return true;
    },
    /** 每次更新界面前对一遍：会话等的已经不是它了，放掉。 */
    sweep: () => releaseWhere((h) => !holdValid(state, h)),
    /** 断开一家：钩子没了，之后的工具结果、这一轮结束都收不到，不放会一直扣到超时。 */
    drop: (vendor) => releaseWhere((h) => h.vendor === vendor),
    handBack,
    /** 用户在岛上答了。送到了返回 true；已经在别处答了、选的对不上题返回 false。 */
    answer(id, choice, t) {
      const h = holds.get(id);
      const out = h && holdValid(state, h) && answerOutput(h, choice, t);
      if (!out || !release(id, out)) return false;
      settleWait(state, h.owner);
      return true;
    },
  };
}
