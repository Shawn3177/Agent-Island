// Codex 桌面版的会话 → 和 Claude 会话一样的状态（在跑 / 做完了 / 停住了 / 等你批准）。
// 记录在 ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl，结构是本机实测的（2026-12-11，Codex 桌面版 26.1201）：
//   第一行 session_meta：payload.id 线程编号（跳转用）、payload.originator 谁开的、payload.cwd
//   event_msg 的 task_started 一轮开始、task_complete 一轮做完（last_agent_message 是最后一句）、turn_aborted 被打断
// 只认桌面版开的：shawn 派活用的 codex exec 也写这里（originator "codex_exec"），那些已经按派活记录显示了。
import fs from 'node:fs';
import path from 'node:path';
import { approveWait } from './model.mjs';
import { firstLine, jsonlTail, readJsonLines, ROLLOUT, rolloutsOfDay, rolloutsSince, sizesOf, watchDir } from './sources.mjs';
import { dayStart, inputKey, MIN, oneLine } from './text.mjs';

const DESKTOP = 'Codex Desktop';

export const newThread = (meta) => ({ id: String(meta.id ?? ''), cwd: meta.cwd ?? '', title: '', phase: 'idle', turnStart: null, done: null, stop: null, wait: null, at: 0 });

/** Codex 的"等你批准"钩子（PermissionRequest）。什么时候收掉见 applyCodexLine。 */
export function applyCodexPermission(th, ev, t) {
  Object.assign(th, { phase: 'working', turnStart: th.turnStart ?? t, wait: { ...approveWait(ev.tool_name, ev.tool_input ?? {}), tool: ev.tool_name, input: inputKey(ev.tool_input), since: t } });
}

/** 收一行记录。 */
export function applyCodexLine(th, j) {
  const t = Date.parse(j?.timestamp) || 0;
  const p = j?.payload ?? {};
  const type = j?.type === 'event_msg' ? p.type : j?.type === 'response_item' && /_output$/.test(p.type ?? '') ? 'output' : null;
  if (t > th.at) th.at = t;
  // 等你批准的收掉：之后又有工具结果写进来（批准了跑完了、或者被拒了），或者这一轮结束、开始了新一轮。
  // 只认比这次请求晚的记录：读得慢、迟到的旧记录不能把还开着的批准框当成已经处理了。
  if (['output', 'task_started', 'task_complete', 'turn_aborted'].includes(type) && t >= th.wait?.since) th.wait = null;
  if (type === 'task_started') Object.assign(th, { phase: 'working', turnStart: t, done: null, stop: null });
  if (type !== 'task_complete' && type !== 'turn_aborted') return;
  if (p.error && type === 'task_complete') th.stop = { text: '', key: 'turn_error', params: { msg: oneLine(String(p.error.message ?? p.error)) }, since: t };
  else if (type === 'task_complete') th.done = { text: oneLine(p.last_agent_message, 200), key: 'turn_done', since: t, turnStart: th.turnStart };
  Object.assign(th, { phase: 'idle', turnStart: null });
}

/**
 * 跟着 ~/.codex/sessions 读桌面版的会话，写进 threads（线程编号 → 状态）。目录一有动静就只读改过的那几个文件；
 * 系统漏报的靠每 5 分钟按修改时间全找一遍兜着（几周前开的会话今天接着聊，文件还在它开始那天的目录里），看不了目录变化时每 5 秒找一遍。
 * 新文件先读第一行，不是桌面版开的以后不再读；是的话从后面 2 MB 开始接着读（够找到这一轮的开始），之后只读新增的。
 * 开始看（since）之前就已经做完、出错的不算提醒：和 Claude 一样，灵动岛没开时发生的不补。
 */
export function codexReader(home, threads, { log = () => {}, onChange = () => {} } = {}) {
  const root = path.join(home, 'sessions');
  const index = path.join(home, 'session_index.jsonl'); // 线程名
  const files = new Map(); // 文件 → null（不是桌面版的）| { id, tail }
  const changed = new Set(); // 改过、还没读的文件
  const titles = new Map();
  const pending = new Map(); // 线程编号 → 还没读到那条会话时收到的批准请求 { ev, t }
  let titlesAt = 0;
  let since = 0;
  let scannedAt = -Infinity;
  let fresh = false; // 这一次读到了新东西

  const watch = watchDir(root, (name) => {
    if (!name) scannedAt = -Infinity; // 刚开始看，或者一下子变得太多、系统没说是哪几个：全找一遍
    else if (ROLLOUT.test(path.basename(name))) changed.add(path.join(root, name));
    else return;
    onChange();
  }, { recursive: true });

  /** 读一个文件新增的；第一行还没写完的返回 false，下次再看。 */
  const readFile = (file) => {
    if (files.get(file) === null) return true;
    if (!files.has(file)) {
      const meta = readJsonLines(firstLine(file) ?? '')[0]?.payload;
      if (!meta) return !fs.existsSync(file);
      const ours = meta.originator === DESKTOP && meta.id;
      files.set(file, ours ? { id: String(meta.id), tail: jsonlTail(file, Math.max(0, fs.statSync(file).size - 2 * 1024 * 1024)) } : null);
      if (!ours) return true;
      if (!threads.has(String(meta.id))) threads.set(String(meta.id), newThread(meta));
    }
    const { id, tail } = files.get(file);
    const th = threads.get(id);
    // 存着的批准请求先记上、再读记录：记录里已经有比它晚的结果（用户已经批了、拒了），马上就收掉，不补出过时的提醒。
    const p = pending.get(id);
    if (p) applyCodexPermission(th, p.ev, p.t);
    pending.delete(id);
    const lines = tail();
    for (const line of lines) applyCodexLine(th, line);
    if (lines.length || p) fresh = true;
    if (th.done?.since < since) th.done = null;
    if (th.stop?.since < since) th.stop = null;
    return true;
  };

  const readTitles = () => {
    const at = fs.statSync(index, { throwIfNoEntry: false })?.mtimeMs ?? titlesAt;
    if (at === titlesAt) return;
    for (const j of readJsonLines(fs.readFileSync(index, 'utf8'))) if (j?.id && j.thread_name) titles.set(String(j.id), String(j.thread_name));
    titlesAt = at;
  };

  /** 做一件事，出错只记一笔：读 Codex 出错不能耽误别的刷新。 */
  const attempt = (fn) => {
    try {
      return fn();
    } catch (e) {
      log(`读 Codex 会话出错：${e.message}`);
      return false;
    }
  };

  return {
    seen: () => fs.existsSync(root), // 这台电脑用过 Codex
    /** 从头来，只算 t 之后的提醒（启动时、打开这个开关时）。 */
    restart(t) {
      since = t;
      scannedAt = -Infinity;
      for (const m of [threads, files, changed, pending]) m.clear();
    },
    /** 读新写的，返回有没有读到（没有新写的很省：每条会话看一眼文件大小）。 */
    read(now, scan = false) {
      fresh = false;
      for (const [id, p] of pending) if (now - p.t >= 2 * MIN) pending.delete(id); // 一直没有这条会话：不是桌面版的
      const every = watch.ok() ? 5 * MIN : 5000;
      if (scan || now - scannedAt >= every) {
        scannedAt = now;
        attempt(() => [...rolloutsSince(root, dayStart(dayStart(now) - 1)), ...rolloutsOfDay(root, now)].forEach((f) => changed.add(f)));
      }
      // 认得的会话每次都看一眼有没有新写的：Codex 一直开着文件往后写，这种写法 Windows 常常不报，等通知会晚很久。
      const ours = [...files].filter(([, x]) => x);
      sizesOf(ours.map(([file]) => file)).forEach((size, i) => ours[i][1].tail.behind(size) && changed.add(ours[i][0]));
      for (const file of [...changed]) if (attempt(() => readFile(file))) changed.delete(file);
      attempt(readTitles);
      for (const th of threads.values()) th.title = titles.get(th.id) ?? th.title;
      return fresh;
    },
    /** 收到一条批准请求：认得的会话记上，返回 true；还不认得的先存着（记录可能还没写出来），读到这条会话时补上。 */
    permission(ev, t) {
      const id = String(ev.session_id ?? '');
      // 先把记录读到最新：这一轮的开始等记录先进来，免得之后读到它把提醒收掉；不认识的会话全找一遍。
      this.read(t, !threads.has(id));
      const th = threads.get(id);
      if (th) applyCodexPermission(th, ev, t);
      else pending.set(id, { ev, t });
      return Boolean(th);
    },
    close: watch.close,
  };
}
