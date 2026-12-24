// 往 Codex 的钩子配置（~/.codex/hooks.json）里加 / 删灵动岛的"等你批准"钩子，别的钩子（比如 Orca 的）原样保留。
//   node core/codexHooks.mjs install | uninstall | status
// 只挂 PermissionRequest（Codex 要你批准一个操作时才触发）。钩子是 Codex 同步跑的命令：它跑完 Codex 才弹自己的批准框，
// 退出码不对还可能被当成"拒绝"（退出码 2 + 错误输出 = 拒绝）。所以这条命令：跑 core/codexHookClient.mjs 把收到的 JSON 转给灵动岛，
// 等灵动岛答完，把它写进回复目录的决定原样打出来（在岛上直接答：用户在岛上点了允许 / 拒绝；没答的什么都不打，Codex 照常弹自己的批准框），
// 永远退出 0。灵动岛没开、有人占着端口冒充，回复目录里都没有这一次的决定，什么都不打，照常走 Codex 的批准。
// 加在已有的组后面：Codex 按"事件:组号:序号"记信任，插在前面会让别人的钩子（Orca）变成"改过了"、要重新信任。
// 新加的钩子 Codex 要信任过才跑。用户定的：登录了 Codex 就默认打开、默认信任，所以装的时候顺手替用户信任
// （往 config.toml 写和在 Codex 里点"信任"一样的记录，见 withCodexTrust）；写不了的才提示去 Codex 里信任一次。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { updateSettingsFile, updateTextFile } from './hooks.mjs';
import { HOOK_PORT } from './server.mjs';

export const CODEX_HOOK_URL = `http://127.0.0.1:${HOOK_PORT}/hook/codex`;
// 专属标记（命令里的一个参数；以前 curl 版是 -A）：认"哪条是灵动岛装的"只看它和地址。别的程序的钩子就算也往这个地址发，没有这个标记就不是我们的，不改也不删。
export const CODEX_HOOK_MARK = 'agent-island-codex-hook';
// 和 main.mjs 的 DATA_DIR 一样。回复目录：灵动岛把在岛上答的决定写在这里，钩子只认这里的（见 core/codexHookClient.mjs）。
// Codex 的沙箱写不了它的工作目录以外的地方（本机实测），所以写得进这里的只有用户自己没进沙箱的程序。
const DATA_DIR = process.env.SHAWN_ISLAND_DIR || path.join(os.homedir(), '.agent-shawn', 'island');
export const CODEX_HOOK_REPLY_DIR = path.join(DATA_DIR, 'codex-replies');
const CLIENT = fileURLToPath(new URL('./codexHookClient.mjs', import.meta.url));

const inside = (p, dir) => {
  const real = (x) => {
    try {
      return fs.realpathSync.native(x);
    } catch {
      return path.resolve(x);
    }
  };
  const r = path.relative(real(dir), real(p));
  return !r.startsWith('..') && !path.isAbsolute(r);
};

/**
 * 钩子这一条：用跑灵动岛的这个 Electron（当 Node 用）跑 core/codexHookClient.mjs，永远退出 0。
 * 路径里有命令行会另作解释的字符（引号、%、换行；别处还有 $ ` \）就不装（null），免得命令被拆开。
 * 程序、脚本或回复目录在临时目录里也不装：Codex 的沙箱（workspace-write）写得进临时目录（本机实测），
 * 在那里它就能改钩子跑的脚本、往回复目录里写假的"允许"。从临时目录开的测试实例、工作树都碰不到用户的 Codex 配置。
 * 这条命令变了指纹就跟着变：装着的旧命令（包括以前的 curl 版）由 withCodexHook 就地换成新的（位置不变，键不变），再由 withCodexTrust 换掉旧指纹。
 */
export function codexHook({ exe = process.execPath, client = CLIENT, replyDir = CODEX_HOOK_REPLY_DIR, platform = process.platform, tmp = os.tmpdir() } = {}) {
  const bad = platform === 'win32' ? /["%\r\n]/ : /["%\r\n$`\\]/;
  if ([exe, client, replyDir].some((p) => typeof p !== 'string' || !p || bad.test(p))) return null;
  if (tmp && [exe, client, replyDir].some((p) => inside(p, tmp))) return null;
  const args = `"${client}" ${CODEX_HOOK_MARK} ${CODEX_HOOK_URL} "${replyDir}"`;
  return {
    type: 'command',
    command: `ELECTRON_RUN_AS_NODE=1 "${exe}" ${args} 2>/dev/null; exit 0`,
    commandWindows: `set "ELECTRON_RUN_AS_NODE=1"&& "${exe}" ${args} 2>NUL & exit /b 0`,
    timeout: 130,
  };
}
export const CODEX_HOOK = codexHook();

const has = (cmd) => typeof cmd === 'string' && cmd.includes(CODEX_HOOK_MARK) && cmd.includes(CODEX_HOOK_URL);
const isOurs = (h) => has(h?.command) && has(h?.commandWindows);

/** 我们这一条在 PermissionRequest 里的位置"组号:序号"（都从 0 数），没有就是 null。 */
export function codexHookAt(cfg) {
  const at = (cfg?.hooks?.PermissionRequest ?? []).flatMap((g, i) => (g.hooks ?? []).flatMap((h, j) => (isOurs(h) ? [`${i}:${j}`] : [])));
  return at[0] ?? null;
}

export function withCodexHook(cfg, hook = CODEX_HOOK) {
  if (!hook) throw new Error('灵动岛的程序或数据目录在临时目录里（Codex 的沙箱写得进去），或者路径里有引号、% 这类字符：Codex 的钩子没装');
  const next = structuredClone(cfg ?? {});
  next.hooks ??= {};
  const groups = (next.hooks.PermissionRequest ??= []);
  // 已经装着（可能是旧版的命令）：就地换成这一版，位置不动，Codex 记信任的键不变。
  const mine = groups.filter((g) => (g.hooks ?? []).some(isOurs));
  for (const g of mine) g.hooks = g.hooks.map((h) => (isOurs(h) ? { ...hook } : h));
  if (!mine.length) groups.push({ hooks: [{ ...hook }] });
  return next;
}

/**
 * 卸掉只动我们自己那组：别人的组号不能变（Codex 按组号记信任，变了就要重新信任）。
 * 我们那组排在最后就整组删掉；后面还有别人的组，就留一个空组占着位置。别人原有的空组也不碰。
 * 组里我们后面还有别人的钩子（有人加进了我们这组）：删掉会让它的序号前移、失去信任，这种情况不删，报错让用户知道。
 */
export function withoutCodexHook(cfg) {
  const next = structuredClone(cfg ?? {});
  const groups = next.hooks?.PermissionRequest;
  if (!groups) return next;
  const mine = groups.map((g) => (g.hooks ?? []).some(isOurs));
  groups.forEach((g, i) => {
    if (!mine[i]) return;
    if (g.hooks.slice(g.hooks.findIndex(isOurs)).some((h) => !isOurs(h))) throw new Error('Codex 的钩子配置里，灵动岛那一组后面还有别的钩子：删掉会让它要重新信任，这次没删');
    g.hooks = g.hooks.filter((h) => !isOurs(h));
  });
  while (groups.length && mine[groups.length - 1] && !groups.at(-1).hooks.length) groups.pop();
  if (!groups.length) delete next.hooks.PermissionRequest;
  return next;
}

/**
 * Codex 记信任用的指纹，照它的算法原样算（codex-rs 的 hooks/src/engine/discovery.rs 的 hook_hash 和
 * config/src/fingerprint.rs 的 version_for_toml）：{ event_name: "permission_request", hooks: [整理过的这一条] }
 * 键按字母排、压成一行 JSON 再 sha256。整理过的这一条：Windows 上命令取 commandWindows、不再带 commandWindows，
 * 超时一定写上，async 一定写上，没设置的不写。2026-12-11 拿本机 Orca 9 个事件的信任记录核对过，全对得上。
 */
export function codexHookHash(handler = CODEX_HOOK, platform = process.platform) {
  if (!handler) return '';
  const sortDeep = (v) => (Array.isArray(v) ? v.map(sortDeep) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])])) : v);
  const h = { type: 'command', command: platform === 'win32' ? (handler.commandWindows ?? handler.command) : handler.command, timeout: handler.timeout ?? 600, async: Boolean(handler.async) };
  const identity = { event_name: 'permission_request', hooks: [h] };
  return `sha256:${crypto.createHash('sha256').update(JSON.stringify(sortDeep(identity))).digest('hex')}`;
}

/**
 * Codex 记信任用的键：<用户级 hooks.json 的路径>:permission_request:<组号>:<序号>（codex-rs 的 hook_key）。
 * Codex 按这串字一字不差地查（hook_states.get(&key)），路径就是它自己显示的样子（2026-12-11 用 codex app-server 的 hooks/list 对过）。
 */
export const codexHookKey = (at, hooksFile = CODEX_HOOKS_FILE) => `${hooksFile}:permission_request:${at}`;

const isKey = (m, key) => (m[1] ?? m[2].replace(/\\(.)/g, '$1')) === key;
/** config.toml 里键正好是 key 的 [hooks.state.<键>] 表（单引号或双引号写法）：表头后面从哪到哪、内容（到下一个以 [ 开头的行为止）。 */
function stateTables(text, key) {
  const header = /^[ \t]*\[[ \t]*hooks[ \t]*\.[ \t]*state[ \t]*\.[ \t]*(?:'([^']*)'|"((?:[^"\\]|\\.)*)")[ \t]*\][ \t]*(?:#.*)?$/gm;
  return [...text.matchAll(header)].filter((m) => isKey(m, key)).map((m) => tableAt(text, m.index + m[0].length));
}

/** 从 start 到下一个表头（没有就到文件末尾）这一段。 */
function tableAt(text, start) {
  const next = text.slice(start).search(/^[ \t]*\[/m);
  const end = next < 0 ? text.length : start + next;
  return { start, end, body: text.slice(start, end) };
}

const DISABLED = /^[ \t]*enabled[ \t]*=[ \t]*false\b/m;
const HASH_LINE = /^([ \t]*)trusted_hash[ \t]*=[ \t]*"([^"]*)"[ \t]*(?:#.*)?$/m;
const ourTables = (toml, at, hooksFile) => (at == null ? [] : stateTables(String(toml ?? ''), codexHookKey(at, hooksFile)).map((t) => t.body));

/**
 * Codex 有没有信任我们这一条：键一字不差的那张表里 trusted_hash 等于我们这条的指纹，并且没被关掉。
 * 那个位置以前别的钩子留下的信任记录、别的项目的同组号记录，键或指纹对不上，不算。
 */
export const codexHookTrusted = (toml, at, hooksFile = CODEX_HOOKS_FILE, hash = codexHookHash()) => ourTables(toml, at, hooksFile).some((body) => !DISABLED.test(body) && HASH_LINE.exec(body)?.[2] === hash);

/** 用户在 Codex 里关掉了这一条（enabled = false）：尊重它，不再替他装和信任，也不提示去信任。 */
export const codexHookDisabled = (toml, at, hooksFile = CODEX_HOOKS_FILE) => ourTables(toml, at, hooksFile).some((body) => DISABLED.test(body));

/**
 * 替用户信任我们这一条：往 config.toml 写 [hooks.state.'<键>'] 和 trusted_hash = "<指纹>"，
 * 和在 Codex 里点"信任"写进去的一样（Codex 的 /hooks 也是往 hooks.state 里写 trusted_hash）。返回新的全文，不用改或不能改返回 null。
 * 只动我们这一个键：没有这张表就在文件末尾加一张；已经有了（这个位置以前的旧指纹）就只换它那一行 trusted_hash，
 * 别的行和整个文件的其余部分原样不动。表在、却没有那样一行 trusted_hash 的，不往里插（表里可能有看不全的写法，插进去会重复）。
 * 这些情况不动，界面照旧提示去 Codex 里信任一次：
 *   用户在 Codex 里关掉了这条（enabled = false），尊重它；
 *   键里有单引号（写不成字面字符串）；
 *   这个键还以别的写法出现（行内表、点号键、\u 转义），或者根上有 hooks = / hooks.xxx =、[hooks] 里有 state = / state.xxx =
 *   这种行内写法：再加一张表会和它重复，整份配置就坏了，Codex 都起不来。
 */
export function withCodexTrust(toml, at, hooksFile = CODEX_HOOKS_FILE, hash = codexHookHash()) {
  const text = toml ?? '';
  if (at == null || codexHookTrusted(text, at, hooksFile, hash)) return null;
  const key = codexHookKey(at, hooksFile);
  if (key.includes("'")) return null;
  if (/^[ \t]*hooks[ \t]*[=.]/m.test(tableAt(text, 0).body)) return null; // 第一个表头之前
  const hooksTables = [...text.matchAll(/^[ \t]*\[[ \t]*hooks[ \t]*\][ \t]*(?:#.*)?$/gm)];
  if (hooksTables.some((m) => /^[ \t]*state[ \t]*[=.]/m.test(tableAt(text, m.index + m[0].length).body))) return null;
  // 双引号写法的表头里有 \u / \U 转义（逐个跳过别的转义对，\\ 不算）。
  if (/^[ \t]*\[[ \t]*hooks[ \t]*\.[ \t]*state[ \t]*\.[ \t]*"(?:[^"\\\n]|\\[^uU\n])*\\[uU]/m.test(text)) return null;
  const tables = stateTables(text, key);
  const escaped = key.replace(/\\/g, '\\\\'); // 双引号写法里反斜杠成对
  const mentions = text.split(key).length - 1 + (escaped !== key ? text.split(escaped).length - 1 : 0);
  if (tables.length > 1 || mentions !== tables.length) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const line = `trusted_hash = "${hash}"`;
  if (!tables.length) return `${text}${text && !text.endsWith('\n') ? nl : ''}${text ? nl : ''}[hooks.state.'${key}']${nl}${line}${nl}`;
  const { start, end, body } = tables[0];
  if (DISABLED.test(body) || !HASH_LINE.test(body)) return null;
  return text.slice(0, start) + body.replace(HASH_LINE, `$1${line}`) + text.slice(end);
}

export const CODEX_HOOKS_FILE = path.join(os.homedir(), '.codex', 'hooks.json');
export const CODEX_CONFIG_FILE = path.join(os.homedir(), '.codex', 'config.toml');

const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

const installedAt = () => codexHookAt(JSON.parse(readText(CODEX_HOOKS_FILE) || '{}'));

/** 现在什么情况，每次读真实文件：装没装、Codex 那边信任没信任、用户在 Codex 里关没关掉它。读不了的当没有。 */
export function codexHookState() {
  let [at, toml] = [null, ''];
  try {
    at = installedAt();
    toml = readText(CODEX_CONFIG_FILE);
  } catch {}
  return { installed: at != null, trusted: codexHookTrusted(toml, at), disabled: codexHookDisabled(toml, at) };
}

function main([command]) {
  const say = () => {
    const h = codexHookState();
    return !h.installed ? '没装' : h.trusted ? '已装、已信任' : '已装，还没在 Codex 里信任';
  };
  if (command === 'status') return console.log(say());
  const transform = { install: (cfg) => withCodexHook(cfg), uninstall: withoutCodexHook }[command];
  if (!transform) {
    console.error('用法：node core/codexHooks.mjs install | uninstall | status');
    process.exitCode = 2;
    return;
  }
  const done = [updateSettingsFile(CODEX_HOOKS_FILE, transform)];
  // 卸掉时信任记录留着：它只认我们这条命令的指纹，别的钩子以后排到这个位置也用不上；再打开时不用重新信任。
  if (command === 'install') {
    const at = installedAt();
    done.push(updateTextFile(CODEX_CONFIG_FILE, (toml) => withCodexTrust(toml, at)));
  }
  for (const { backup } of done) if (backup) console.log(`备份：${backup}`);
  console.log(say());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
