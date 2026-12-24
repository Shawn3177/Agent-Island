// 往 Claude Code 的用户设置里加 / 删灵动岛的 http 钩子，别的钩子（比如 Orca 的）原样保留。
//   node core/hooks.mjs install | uninstall | status [--settings <路径>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { HOOK_PORT } from './server.mjs';

export const HOOK_URL = `http://127.0.0.1:${HOOK_PORT}/hook`;
const ASK_TOOLS = 'AskUserQuestion|ExitPlanMode|mcp__ccd_turn__wrap_up|mcp__ccd_session__start_session';
// 批准请求可以在岛上直接答（core/answer.mjs）：灵动岛扣着回复等你点，Claude 自己的卡片照常显示，谁先答算谁的。
// 等多久由这个超时定（秒）：过了 Claude 放弃这个钩子、断开连接，岛上那条就只能跳过去答。别的事件灵动岛马上回，1 秒够了。
const ANSWER_WAIT_S = 3600;
// 事件 → matcher（不写的不按工具分）。PostToolUse 要全部工具：批准过的操作跑完，"等你批准"才能消掉。
const MATCHERS = { PreToolUse: ASK_TOOLS, PostToolUse: '*', PostToolUseFailure: '*', PermissionRequest: '*', PermissionDenied: '*', Elicitation: '*', ElicitationResult: '*' };
const EVENTS = ['SessionStart', 'UserPromptSubmit', ...Object.keys(MATCHERS), 'Stop', 'StopFailure', 'Interrupt', 'SubagentStart', 'SubagentStop', 'SessionEnd'];

const isOurs = (hook) => hook?.type === 'http' && hook.url === HOOK_URL;
const oursOf = (settings, event) => (settings?.hooks?.[event] ?? []).flatMap((e) => (e.hooks ?? []).filter(isOurs));

export function withoutIslandHooks(settings) {
  const next = structuredClone(settings ?? {});
  for (const [event, entries] of Object.entries(next.hooks ?? {})) {
    if (!Array.isArray(entries)) continue;
    // 只去掉我们的；去完空了的那组不留，别人原有的空组不碰。
    const kept = entries.map((e) => ((e.hooks ?? []).some(isOurs) ? { ...e, hooks: e.hooks.filter((h) => !isOurs(h)) } : e)).filter((e, i) => e === entries[i] || e.hooks.length);
    if (kept.length) next.hooks[event] = kept;
    else delete next.hooks[event];
  }
  return next;
}

export function withIslandHooks(settings) {
  const next = withoutIslandHooks(settings);
  next.hooks ??= {};
  for (const event of EVENTS) {
    const hook = { type: 'http', url: HOOK_URL, timeout: event === 'PermissionRequest' ? ANSWER_WAIT_S : 1 };
    next.hooks[event] = [...(next.hooks[event] ?? []), { ...(MATCHERS[event] && { matcher: MATCHERS[event] }), hooks: [hook] }];
  }
  return next;
}

export const hasIslandHooks = (settings) => EVENTS.every((event) => oursOf(settings, event).length > 0);

/** 装着的灵动岛钩子能在岛上答：批准请求那一条等得够久。旧版装的（超时 1 秒）要重装一次；别的地方（matcher 之类）不管。 */
export const islandHooksCurrent = (settings) => hasIslandHooks(settings) && oursOf(settings, 'PermissionRequest').every((h) => h.timeout === ANSWER_WAIT_S);

// 别人刚存过、存到一半读到半截 JSON，或 Windows 上文件正被短暂打开：等一下从头重读重算。
const RETRY = ['CHANGED', 'EPERM', 'EBUSY', 'EACCES'];

/**
 * 改设置文件，不留半截、尽量不盖掉别人刚存的：先写到旁边的临时文件再整体换过去（写到一半出事，原文件还是完整的）；
 * 替换前的最后一刻再读一遍，和算的时候读到的不一样就按新内容重算。剩下的只有"最后一次读"到"替换"之间的一瞬间：
 * Claude Code、Codex 都不给设置文件加锁，这一瞬间没法再小了。文件是链接的，改它指着的那一份，不把链接换成普通文件。
 * transform 收到文件原文（没有这个文件是 null），返回新的全文；返回 null 表示不用改。
 * @returns {{changed: boolean, backup?: string}}
 */
export function updateTextFile(link, transform) {
  const file = fs.existsSync(link) ? fs.realpathSync(link) : link;
  const read = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  const tmp = `${file}.island-${process.pid}.tmp`;
  for (let attempt = 1; ; attempt++) {
    let backup;
    try {
      const raw = read();
      const next = transform(raw);
      if (next == null || next === raw) return { changed: false };
      fs.writeFileSync(tmp, next);
      if (raw != null) {
        // 名字带上毫秒和进程号：同一秒里两个安装同时跑，各写各的，失败那个只删自己的。
        backup = `${file}.island-backup-${new Date().toISOString().replace(/[-:.]/g, '')}-${process.pid}`;
        fs.writeFileSync(backup, raw);
      }
      if (read() !== raw) throw Object.assign(new Error('设置文件一直在被别的程序改，这次没动它；过一会儿再试'), { code: 'CHANGED' });
      fs.renameSync(tmp, file);
      return { changed: true, backup };
    } catch (e) {
      if (backup) fs.rmSync(backup, { force: true });
      if (attempt === 6 || !(RETRY.includes(e.code) || e instanceof SyntaxError)) throw e;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    pause(100);
  }
}

/** JSON 的设置文件：transform 收到解析好的内容、返回改好的内容，其余同 updateTextFile。 */
export function updateSettingsFile(file, transform) {
  return updateTextFile(file, (raw) => {
    const current = raw == null ? {} : JSON.parse(raw);
    const next = transform(current);
    return isDeepStrictEqual(next, current) ? null : `${JSON.stringify(next, null, 2)}\n`;
  });
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function main([command, flag, custom]) {
  const file = flag === '--settings' ? custom : path.join(os.homedir(), '.claude', 'settings.json');
  if (command === 'status') return console.log(hasIslandHooks(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}) ? '已装' : '没装');
  const transform = { install: withIslandHooks, uninstall: withoutIslandHooks }[command];
  if (!transform) {
    console.error('用法：node core/hooks.mjs install | uninstall | status [--settings <路径>]');
    process.exitCode = 2;
    return;
  }
  const { changed, backup } = updateSettingsFile(file, transform);
  if (backup) console.log(`备份：${backup}`);
  // 已经开着的会话也会读到新设置，不用重开（2026-12-11 实测）。
  console.log(!changed ? '没有变化' : command === 'install' ? '钩子已装上' : '钩子已删掉');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
