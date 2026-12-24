// 跑各家的命令：不开窗口拿输出，或者开一个看得见的窗口；和读 Windows "已安装的应用"记录。
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { mergePath, parseUninstall, safeForCmd } from './providers.mjs';

/** 去掉 Claude Code 会话自己的环境变量：从会话里起的灵动岛不能把它们漏给别的命令，免得被当成某条会话的一部分。 */
export const cleanEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_|CLAUDE_AGENT_SDK_)/.test(k)));

/**
 * 跑一条命令，要退出码和输出；没跑成（开不了、超时）是 null。npm 装的 .cmd 包装要经过 cmd 才能跑；参数都是写死的词，没有外来内容。
 * 查登录有的要联网，几家同时查时实测偶尔超过 20 秒，等到 60 秒。
 */
export function runCli(file, args, { cwd, timeout = 60_000, log = () => {} } = {}) {
  const exe = file.toLowerCase().endsWith('.exe');
  if (!exe && !safeForCmd(file)) {
    log(`${file} 的路径里有 cmd 会误解的字符，不跑`);
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    execFile(...(exe ? [file, args] : [`"${file}" ${args.join(' ')}`, []]), { cwd, env: cleanEnv(), windowsHide: true, timeout, shell: !exe, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const ran = !err || typeof err.code === 'number';
      if (!ran) log(`${path.basename(file)} ${args.join(' ')} 没跑成：${err.killed ? `超过 ${timeout / 1000} 秒没结束` : err.message.split('\n')[0]}`);
      resolve(ran ? { code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) } : null);
    });
  });
}

/**
 * 开一个看得见的命令行窗口跑这个程序，返回外面那层 cmd 的进程：窗口关了它才结束。
 * cmd 的 start 开新窗口，/wait 等它结束；外面这层 cmd 不显示。
 * 新窗口里显式用 cmd /c 跑：start 直接开 .cmd 会用 cmd /K，跑完窗口不关，这里就一直等下去（本机实测）。
 * 两层 /s 加外面多包的一对引号，路径里有空格、括号也照样能跑（本机实测）。路径要先过 safeForCmd。
 * stay：没跑成时窗口停着给人看报错，标题换成这句，按一下键才关（安装用）。
 */
export function openCliWindow(where, title, args, { stay = '', log = () => {} } = {}) {
  const line = `"start "${title}" /wait cmd.exe /d /v:off /s /c ""${where}"${args.length ? ` ${args.join(' ')}` : ''}${stay && ` || (title ${stay} & pause)`}""`;
  const child = spawn('cmd.exe', ['/d', '/v:off', '/s', '/c', line], { env: cleanEnv(), windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore' });
  child.on('error', (e) => log(`开不了 ${title}：${e.message}`));
  return child;
}

/** 开灵动岛的安装包，静默装，不等它：它自己等灵动岛退出、换好文件再打开。开不了（被安全软件拦了）就报错。 */
export const launchInstaller = (file) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, ['/S'], { env: cleanEnv(), detached: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('spawn', () => (child.unref(), resolve()));
  });

/**
 * 装东西时加进 PATH 的目录，开着的程序看不到（Windows 只给新开的）：从注册表读现在的，补进自己的 PATH。
 * 在外面装好了命令行或 Node.js，回来刷新就认得，不用重开灵动岛。
 */
export async function refreshPath(env, log) {
  const roots = ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment'];
  const texts = await Promise.all(roots.map(async (root) => (await runCli('reg.exe', ['query', root, '/v', 'Path'], { timeout: 15_000, log }))?.stdout ?? ''));
  env.PATH = mergePath(env.PATH, texts.join('\n'), env);
}

/** Windows "已安装的应用"记录：当前用户的、全机的、32 位的三处。 */
export async function installedApps(log) {
  const u = 'Microsoft\\Windows\\CurrentVersion\\Uninstall';
  const texts = await Promise.all([`HKCU\\Software\\${u}`, `HKLM\\Software\\${u}`, `HKLM\\Software\\WOW6432Node\\${u}`].map(async (root) => (await runCli('reg.exe', ['query', root, '/s'], { timeout: 15_000, log }))?.stdout ?? ''));
  return parseUninstall(texts.join('\n'));
}
