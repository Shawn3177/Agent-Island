// 灵动岛读写的本机文件：Claude Code 的会话记录、shawn 的派活记录、自己记的 Claude 各轮用时、Codex 的运行记录。
import fs from 'node:fs';
import path from 'node:path';

export function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return e.code === 'EPERM';
  }
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** ~/.claude/sessions/<pid>.json：Claude Code 每个活着的进程一份（没有官方文档，字段以实测为准）。正写到一半的下一轮再读。 */
export function readSessionFiles(dir, alive = isAlive) {
  return namesIn(dir, /^\d+\.json$/)
    .map((name) => readJson(path.join(dir, name)))
    .filter((o) => o?.sessionId && (!o.pid || alive(o.pid)))
    .map(({ sessionId, pid, cwd, name, nameSource, status, statusUpdatedAt, entrypoint, hostSessionId, kind }) => ({ sessionId, pid, cwd, name, nameSource, status, statusUpdatedAt, entrypoint, host: hostSessionId ?? null, kind }));
}

/**
 * 看着一个目录，有动静就叫 onChange（改的是哪个文件，系统没说就是 null）。目录还没有、看不了的，每次问 ok() 时再试一次；
 * 返回 false 就是现在看不了，要自己勤着点读。刚开始看的那一下也叫一次 onChange(null)：在那之前写好的文件，系统不会补报。
 */
export function watchDir(dir, onChange, options = {}) {
  let watcher = null;
  const close = () => {
    watcher?.close();
    watcher = null;
  };
  return {
    ok() {
      if (!watcher && fs.existsSync(dir)) {
        try {
          watcher = fs.watch(dir, options, (_e, name) => onChange(name));
          watcher.on('error', close);
          onChange(null);
        } catch {
          close();
        }
      }
      return watcher != null;
    },
    close,
  };
}

/** 会话记录：目录没动静就不重读文件，只看进程还在不在；怕系统漏报，每 30 秒重读一遍。 */
export function sessionReader(dir, onChange = () => {}, alive = isAlive) {
  let files = null;
  let at = 0;
  const watch = watchDir(dir, () => {
    files = null;
    onChange();
  });
  const read = (now) => {
    if (!watch.ok() || !files || now - at >= 30_000) [files, at] = [readSessionFiles(dir, () => true), now];
    return files.filter((f) => !f.pid || alive(f.pid));
  };
  return Object.assign(read, { close: watch.close });
}

export function appendJsonl(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(obj)}\n`);
}

/** 几行 JSON 解析成对象，空行、坏行跳过。 */
export const readJsonLines = (text) =>
  text.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

/** 从 from 读到 to；中间读少了就按实际读到的给。 */
function readBytes(file, from, to) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.max(0, to - from));
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from));
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 接着读一个只追加的 .jsonl 文件：每次返回新写完整的那些行。只记着"下一行从哪个字节开始"，
 * 没写完的半行（包括一个汉字只写了一半）留在文件里，下次连着后面的一起读。文件变短了（被重写）就从头读。
 * from 大于 0 时从那里开始（大文件只要后面一段）：落在一行中间的，那半行丢掉。
 */
export function jsonlTail(file, from = 0) {
  let next = Math.max(0, from - 1); // 往前退一个字节：from 正好在行首时，丢掉的"半行"就是前一行的换行符
  let skip = from > 0;
  let seen = -1; // 上次读到时文件多大；-1 是还没读全
  const read = () => {
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? seen;
    if (size === seen) return [];
    if (size < next) [next, skip] = [0, false];
    seen = size;
    const buf = readBytes(file, next, size);
    if (buf.length < size - next) seen = -1; // 没读全：下次接着读
    const start = skip ? buf.indexOf(10) + 1 : 0;
    const end = buf.lastIndexOf(10) + 1;
    if (!end) return [];
    skip = false;
    next += end;
    return readJsonLines(buf.toString('utf8', start, end));
  };
  /** 文件现在这么大的话，还有没有没读过的。 */
  return Object.assign(read, { behind: (size) => size !== seen && !(size < 0 && seen >= 0) });
}

/** 几个文件现在多大（没有的是 -1）。灵动岛里一次就能问完（shell/js/node/fs.mjs），Node 里一个个问。 */
export const sizesOf = (files) => fs.sizesSync?.(files) ?? files.map((f) => fs.statSync(f, { throwIfNoEntry: false })?.size ?? -1);

/** 文件第一行（Codex 记录的第一行是 session_meta，几十 KB）；还没写完、读不了是 null。 */
export function firstLine(file) {
  try {
    const { size } = fs.statSync(file);
    for (let n = 64 * 1024; ; n *= 4) {
      const buf = readBytes(file, 0, Math.min(n, size));
      const i = buf.indexOf(10);
      if (i >= 0) return buf.toString('utf8', 0, i);
      if (n >= size) return null;
    }
  } catch {
    return null;
  }
}

/** 文件最后 max 个字节的文字。 */
export function lastText(file, max) {
  const { size } = fs.statSync(file);
  return readBytes(file, Math.max(0, size - max), size).toString('utf8');
}

function namesIn(dir, re) {
  try {
    return fs.readdirSync(dir).filter((n) => re.test(n));
  } catch {
    return [];
  }
}

export const ROLLOUT = /^rollout-.*\.jsonl$/;
const rolloutsIn = (dir) => namesIn(dir, ROLLOUT).map((n) => path.join(dir, n));

/** Codex 某一天的会话记录（~/.codex/sessions/YYYY/MM/DD，按会话开始那天的本地日期分目录）。 */
export function rolloutsOfDay(root, t) {
  const d = new Date(t);
  return rolloutsIn(path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')));
}

/** 所有在 since 之后改过的 Codex 会话记录。 */
export function rolloutsSince(root, since) {
  const under = (dir) => namesIn(dir, /^\d+$/).map((n) => path.join(dir, n));
  return under(root).flatMap(under).flatMap(under).flatMap(rolloutsIn).filter((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs >= since);
}
