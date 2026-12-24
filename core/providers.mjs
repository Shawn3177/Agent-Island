// 各家智能体：装没装、登没登录、怎么登录、怎么装。灵动岛只看各家官方给的状态（命令的输出，或它自己写的状态文件、凭据文件在不在），
// 弹官方登录或打开它自己的 App，不碰密码和密钥：凭据文件只看在不在，从不读里面的内容。退出登录、更新也只跑各家官方的命令。
// 只收能被命令行不开界面调用的几家（用户定的：主力 agent 调不动的，只有桌面端也没有意义），每家都有命令行（测试守着）；
// 桌面 App 只当登录的帮手。一家几样东西合成一行：装了任何一样就算装了，任何一样说登录了就算登录了。
// 每样怎么查都标了来源：【实测】本机 2026-12-11 跑过、看过；【文档】只按官方文档写，没在本机装过。
import fs from 'node:fs';
import path from 'node:path';

const home = (env) => env.USERPROFILE || env.HOME || '';
const npm = (env) => path.join(env.APPDATA ?? '', 'npm');

/**
 * 命令行：command 在 dirs 和 PATH 里找；status 怎么查登录；login 是登录用的参数（没有就在它的界面里输 hint 登录）。
 * more 里：npm 是它的 npm 包名（查最新版本；装在 npm 目录里的读它的 package.json 看版本、用 npm 更新）；
 * version、update、logout 是【实测】过的查版本、更新、退出登录参数（没有就不跑、不给按钮）。
 */
const cli = (label, command, dirs, status, login, hint, more = {}) => ({ kind: 'cli', label, command, dirs, status, login, hint, ...more });
/**
 * 桌面 App：在 Windows 的"已安装的应用"记录里按名字找，exe 是它的程序文件名，必须写：记录里的图标可能指着卸载程序，
 * 拿它当程序会在用户点"打开"时启动卸载器。所以只登记在本机见过、程序名核实过的 App。status 读它自己写的状态文件里的一个是非字段。
 */
const app = (label, match, exe, status) => ({ kind: 'app', label, match, exe, status });

/**
 * 每家的 install 是官网教你怎么装的页面（没有 npm 装不了的、没装成的，去那里看）；setup 是点"安装"跑的官方命令（2026-12-24 照各家文档和安装脚本核对过，没在本机装过）：
 *   ps：官方的 PowerShell 脚本，不用先装 Node.js；npm：官方的 npm 包名。国内版、国际版不一样的分 zh / en。
 * 装完落在哪也要写进 dirs：不是每家都会加进 PATH（Claude 就不加）。
 * 官方写法是 irm 网址 | iex：竖线会被外面的 cmd 拿去，换成意思一样的 iex (irm 网址)。
 */
export const PROVIDERS = [
  // 【实测】claude auth status → JSON 的 loggedIn，还有邮箱、套餐（planTier）。原生安装在 ~/.local/bin（claude.exe），npm 装的在 npm 目录（claude.cmd）。
  // 【实测】claude update（npm 装的它自己走 npm 更新）、claude auth logout。
  { vendor: 'claude', name: 'Claude', mark: 'C', install: 'https://code.claude.com/docs/en/setup', setup: { ps: 'iex (irm https://claude.ai/install.ps1)' },
    parts: [cli('Claude Code', 'claude', (env) => [path.join(home(env), '.local', 'bin'), npm(env)], { args: ['auth', 'status'], read: 'claudeJson' }, ['auth', 'login'], undefined, { npm: '@anthropic-ai/claude-code', version: ['--version'], update: ['update'], logout: ['auth', 'logout'] })] },
  // 【实测】codex login status → 退出码 0 已登录；1 且说 "Not logged in" 是没登录。codex update、codex logout。套餐在运行记录的 rate_limits 里（见 core/quota.mjs）。
  // 【源码】codex login 一上来就清掉旧凭据，再开浏览器（codex-rs/cli/src/login.rs，0.175.0）：loginClears，详情页"重新登录"要点两下，窗口标题不说"关掉就是取消"。
  // 【源码】安装脚本装完会问"现在启动 Codex 吗"，答了就占着窗口不往下走：CODEX_NON_INTERACTIVE 让它不问（scripts/install/install.ps1）。
  { vendor: 'codex', name: 'Codex', mark: 'Cx', install: 'https://github.com/openai/codex', setup: { ps: "$env:CODEX_NON_INTERACTIVE='1'; iex (irm https://chatgpt.com/codex/install.ps1)" },
    parts: [cli('Codex', 'codex', (env) => [npm(env), path.join(env.LOCALAPPDATA ?? '', 'Programs', 'OpenAI', 'Codex', 'bin')], { args: ['login', 'status'], read: 'codex' }, ['login'], undefined, { npm: '@openai/codex', version: ['--version'], update: ['update'], logout: ['logout'], loginClears: true })] },
  // 【实测】agy login --status → 退出码 0 已登录（说 "Signed in as <邮箱> (Google OAuth)"）、1 没登录；断网时也是 1，但说 "could not verify saved credentials"（存着凭据、连不上 Google 核对）。
  // 【实测】agy update、agy logout。不是 npm 装的，查不到最新版本号，只给"更新"（跑它自己的更新命令，已是最新它会说）。
  { vendor: 'gemini', name: 'Gemini', mark: 'G', install: 'https://antigravity.google/docs/install', setup: { ps: 'iex (irm https://antigravity.google/cli/install.ps1)' },
    parts: [cli('Antigravity', 'agy', (env) => [path.join(env.LOCALAPPDATA ?? '', 'agy', 'bin')], { args: ['login', '--status'], read: 'exit01' }, ['login'], undefined, { version: ['--version'], update: ['update'], logout: ['logout'] })] },
  // Grok：桌面 App Grok Bot 和命令行 grok（自称 Grok Build，原来的 Cursor 命令行）合成一行。登录优先开 Grok Bot。
  // 【实测】Grok Bot 自己写 %APPDATA%\Grok Bot\desktop-status.json，里面 signedIn 是真假；
  // 【文档】grok 的凭据存在 ~/.grok/auth.json（7 天过期、自动续），`grok login` 弹浏览器登录。没有不开界面就能查登录的子命令（`grok whoami` 会被当成一句话发给模型）。
  // 【源码】安装脚本没装成也不给出错的退出码，窗口会一闪就关：后面接一句找 grok，找不到就算没装成，窗口停着给人看原因。
  { vendor: 'grok', name: 'Grok', mark: 'Gk', install: 'https://docs.grok.com/build/overview', setup: { ps: 'iex (irm https://x.ai/cli/unified/install.ps1); $null = gcm grok' },
    parts: [
      app('Grok Bot', /^Grok Bot\b/, 'Grok Bot.exe', { json: (env) => path.join(env.APPDATA ?? '', 'Grok Bot', 'desktop-status.json'), key: 'signedIn' }),
      cli('grok', 'grok', (env) => [path.join(home(env), '.grok', 'bin')], { file: (env) => path.join(home(env), '.grok', 'auth.json'), missing: false }, ['login']),
    ] },
  // 阿里 Qoder：国内版命令行 qodercn、国际版 qoder，`-p` 不开界面调用，账号登录就能用（docs.qoder.cn / docs.qoder.com 的 cli 文档）。
  // 【文档】只能进界面输 /login（或设个人访问令牌），没有查登录的命令。npm 包：国内版 @qodercn-ai/qoderclicn，国际版 @qoder-ai/qodercli。
  // 官网更推荐它的 PowerShell 脚本，但没写装到哪、装完找不着；npm 的位置是定的。
  { vendor: 'qoder', name: 'Qoder', mark: 'Q', install: { zh: 'https://docs.qoder.cn/cli/installation', en: 'https://docs.qoder.com/cli/installation' }, setup: { zh: { npm: '@qodercn-ai/qoderclicn' }, en: { npm: '@qoder-ai/qodercli' } },
    parts: [
      cli('qodercn', 'qodercn', (env) => [npm(env)], null, null, '/login', { npm: '@qodercn-ai/qoderclicn' }),
      cli('qoder', 'qoder', (env) => [npm(env)], null, null, '/login', { npm: '@qoder-ai/qodercli' }),
    ] },
  // 腾讯 CodeBuddy：命令行 codebuddy，`-p -y` 不开界面调用（codebuddy.ai 的 cli/headless 文档）。
  // 【文档】只能进界面输 /login（凭据在 Windows 凭据管理器里，名字没查到），只看装没装。npm 包 @tencent-ai/codebuddy-code。
  { vendor: 'codebuddy', name: 'CodeBuddy', mark: 'CB', install: { zh: 'https://www.codebuddy.cn/docs/cli/installation', en: 'https://www.codebuddy.ai/docs/cli/installation' }, setup: { npm: '@tencent-ai/codebuddy-code' }, // 它的 PowerShell 脚本还是测试版
    parts: [cli('CodeBuddy Code', 'codebuddy', (env) => [npm(env), path.join(env.LOCALAPPDATA ?? '', 'codebuddy', 'bin')], null, null, '/login', { npm: '@tencent-ai/codebuddy-code' })] },
  // 【文档】月之暗面 Kimi Code：`kimi -p` 不开界面调用；`kimi login` 不弹浏览器，在窗口里给网址和代码（loginCode），凭据存在 ~/.kimi-code/credentials/*.json（设了 KIMI_CODE_HOME 就在那下面）。npm 包 @moonshot-ai/kimi-code。
  { vendor: 'kimi', name: 'Kimi Code', mark: 'K', install: 'https://www.kimi.com/code', setup: { ps: 'iex (irm https://code.kimi.com/kimi-code/install.ps1)' },
    parts: [cli('Kimi Code', 'kimi', (env) => [npm(env), path.join(home(env), '.kimi-code', 'bin')], { dirJson: (env) => path.join(env.KIMI_CODE_HOME || path.join(home(env), '.kimi-code'), 'credentials') }, ['login'], undefined, { npm: '@moonshot-ai/kimi-code', loginCode: true })] },
  // 【文档】阿里 Qwen Code：`qwen -p` 不开界面调用（官方只确认了用 API 密钥的）；进界面输 /auth 登录，用 Qwen 账号登录的凭据在 ~/.qwen/oauth_creds.json。
  // 用 API 密钥的不留这个文件，所以没有它只能说"查不了"，不能说没登录。npm 包 @qwen-code/qwen-code。
  { vendor: 'qwen', name: 'Qwen Code', mark: 'Qw', install: 'https://github.com/QwenLM/qwen-code', setup: { ps: 'iex (irm https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1)' },
    parts: [cli('Qwen Code', 'qwen', (env) => [npm(env), path.join(env.LOCALAPPDATA ?? '', 'qwen-code', 'bin')], { file: (env) => path.join(home(env), '.qwen', 'oauth_creds.json'), missing: null }, null, '/auth', { npm: '@qwen-code/qwen-code' })] },
  // 【文档】MiniMax Code：命令 mcode，`mcode exec` 不开界面调用；`mcode login` 弹浏览器；没有查登录的命令，只看装没装。npm 包 @minimax-ai/code。
  // 字节 TRAE 不收：个人只能用桌面端，命令行 traecli 只给企业旗舰版（docs.trae.cn）。
  { vendor: 'minimax', name: 'MiniMax Code', mark: 'M', install: 'https://github.com/MiniMax-AI/minimax-code', setup: { ps: 'iex (irm https://filecdn.minimax.chat/public/install.ps1)' },
    parts: [cli('MiniMax Code', 'mcode', (env) => [npm(env), path.join(home(env), '.minimax-code')], null, ['login'], undefined, { npm: '@minimax-ai/code' })] },
];

/**
 * 智能体页列哪几家：用户自己加进来的（设置里的 agents，按加进来的先后）。用户还没加过、也没移出过时每次按这个现算（不自动存）：
 * Claude，登录了的几家，灵动岛里已经有它东西的几家（used：查到过额度、今天派过活：查登录偶尔连不上网，不能只看这一次），
 * 还有这台电脑用着 Codex（会话开关开着）时的 Codex。state(vendor) 是查到的登录状态。
 */
export function defaultAgents(state, { codexOn = false, used = [] } = {}) {
  return PROVIDERS.map((p) => p.vendor).filter((v) => v === 'claude' || state(v) === 'in' || used.includes(v) || (v === 'codex' && codexOn));
}

/** 加进来排到最后（已经在就不动位置），移出去就删掉。 */
export function withAgent(list, vendor, on) {
  if (!on) return list.filter((v) => v !== vendor);
  return list.includes(vendor) ? list : [...list, vendor];
}

/** 分中英文的（Qoder、CodeBuddy 有国内版和国际版）按界面语言挑。 */
const byLang = (x, lang) => (x && typeof x === 'object' && 'en' in x ? (x[lang] ?? x.en) : x);

/** 装哪的页面。 */
export const installUrl = (p, lang) => byLang(p.install, lang);

/** 装这一家要跑的命令：{ file, args }。要用 npm 却没有的是 null：那时按钮是"官网教程"。 */
export function installCommand(p, lang, io) {
  const how = byLang(p.setup, lang);
  if (how.ps) return { file: path.win32.join(io.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-Command', how.ps] };
  const file = io.findCommand(NPM);
  return file && safeForCmd(file) ? { file, args: ['install', '-g', how.npm] } : null;
}

/** 在各家常装的目录和 PATH 里找命令；同一个目录里优先 .exe，再 .cmd / .bat（npm 装的是 .cmd 包装）。 */
export function findCommand(part, env = process.env) {
  const pathDirs = String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of [...part.dirs(env), ...pathDirs]) {
    for (const ext of ['.exe', '.cmd', '.bat']) {
      const file = path.join(dir, part.command + ext);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

/**
 * Windows "已安装的应用"记录（reg query 卸载项的输出）→ [{ name, icon, location, version }]。
 * 桌面 App 装在哪各人不一样（本机就装在 D 盘），这份记录是装的时候写的，最靠得住。
 */
export function parseUninstall(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^HKEY_/i.test(line)) {
      cur = {};
      out.push(cur);
      continue;
    }
    const m = /^\s+(DisplayName|DisplayIcon|InstallLocation|DisplayVersion)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/.exec(line);
    if (cur && m) cur[{ DisplayName: 'name', DisplayIcon: 'icon', InstallLocation: 'location', DisplayVersion: 'version' }[m[1]]] = m[2].trim();
  }
  return out.filter((x) => x.name);
}

/** 把 %名字% 换成环境变量的值，没有这个变量就原样留着。 */
const expand = (s, env) => String(s ?? '').replace(/%([^%]+)%/g, (m, k) => env[k] ?? env[Object.keys(env).find((x) => x.toLowerCase() === k.toLowerCase())] ?? m);

/** 注册表里存着的 PATH（reg query 的输出）里有、现在的 PATH 里没有的目录，补到后面。 */
export function mergePath(now, text, env) {
  const key = (dir) => dir.trim().replace(/[\\/]+$/, '').toLowerCase();
  const dirs = String(now ?? '').split(';').filter(Boolean);
  const seen = new Set(dirs.map(key));
  for (const [, saved] of String(text).matchAll(/^[ \t]+Path[ \t]+REG_(?:EXPAND_)?SZ[ \t]+(.*?)[ \t\r]*$/gim)) {
    for (const dir of expand(saved, env).split(';')) if (key(dir) && !seen.has(key(dir))) (seen.add(key(dir)), dirs.push(dir));
  }
  return dirs.join(';');
}

/**
 * 这样 App 的程序在哪、是哪条安装记录（要它的版本号）：先试装的位置加 exe 名，再试图标所在的目录（本机三个 App 都没写位置，只有图标路径）。
 * 只认登记的程序名，不拿图标指着的文件当程序。路径按 Windows 的写法拆（测试在 Linux 上也跑），%变量% 先展开。
 */
export function findApp(part, apps, exists, env) {
  const win = path.win32;
  for (const a of apps) {
    if (!part.match.test(a.name)) continue;
    const icon = expand(a.icon, env).replace(/,-?\d+$/, '').replace(/^"|"$/g, '');
    const tries = [a.location && win.join(expand(a.location, env), part.exe), icon && win.join(win.dirname(icon), part.exe)];
    const file = tries.find((f) => f && exists(f));
    if (file) return { file, app: a };
  }
  return null;
}

/** 按查登录命令的退出码和输出判断：true 登了、false 确定没登、null 说不清（命令出错）。 */
export function readStatus(read, { code, stdout = '', stderr = '' }) {
  if (read === 'claudeJson') {
    try {
      const v = JSON.parse(stdout).loggedIn;
      return typeof v === 'boolean' ? v : null;
    } catch {
      return null;
    }
  }
  if (code === 0) return true;
  // Codex：没登录时退出码 1、输出 "Not logged in"；读凭据出错也是 1，但说的是别的。
  if (read === 'codex') return /not logged in/i.test(stdout + stderr) ? false : null;
  // agy：存着凭据但连不上网核对时也退出 1，这是查不了，不是没登录。
  if (/could not verify saved credentials/i.test(stdout + stderr)) return null;
  return code === 1 ? false : null; // agy：帮助里写明 0 已登录、1 没登录
}

/**
 * 查一家：每样东西装没装、登没登录，合成这一行的状态。
 *   in 登录了；out 确定没登录（给"登录"）；installed 装了但查不了登录（给"打开"，在它里面登录）；
 *   missing 都没装；error 查登录的命令出错（给"重试"）。
 * 说不清的不能当"没登录"：那样会给出"登录"按钮，而 Codex 的登录命令一上来就清掉旧凭据，点了再取消，原来的登录就没了。
 * io 由主进程给（找命令、跑命令、看文件、读状态文件、已装的 App），测试换成假的。
 * 返回 { state, part }：part 是点按钮时用哪样（登录、打开），优先桌面 App，没有再用命令行；
 * 登录了的 part.account 是查登录的命令自己打印的账号（邮箱、套餐、怎么登的），查不到是 null。
 */
export async function checkProvider(p, io) {
  const found = [];
  for (const part of p.parts) {
    const app = part.kind === 'app' ? findApp(part, io.apps, io.exists, io.env) : null;
    const where = part.kind === 'app' ? app?.file : io.findCommand(part);
    if (where) found.push({ part, where, version: app?.app.version ?? null, ...(await partStatus(part, where, io)) });
  }
  if (!found.length) return { state: 'missing', part: null };
  const pick = found[0];
  // 登录了的，part 给登着的那样：一行上写"已登录 · Grok Bot"得是 Grok Bot 真登着。
  const on = found.find((f) => f.on === true);
  if (on) return { state: 'in', part: on };
  if (found.some((f) => f.on === 'error')) return { state: 'error', part: pick };
  if (found.every((f) => f.on === false)) return { state: 'out', part: found.find((f) => f.part.kind === 'app' || f.part.login) ?? pick };
  return { state: 'installed', part: pick };
}

/** 一样东西登没登录：on 是 true / false；null 是这样东西没法查；'error' 是查的命令出错。account 见 readAccount。 */
async function partStatus(part, where, io) {
  const s = part.status;
  if (!s) return { on: null };
  if (s.args) {
    const r = await io.run(where, s.args);
    if (r === null) return { on: 'error' };
    const on = readStatus(s.read, r);
    return on === null ? { on: 'error' } : { on, account: on ? readAccount(s.read, r) : null };
  }
  if (s.json) {
    const v = io.readJson(s.json(io.env))?.[s.key];
    return { on: typeof v === 'boolean' ? v : null };
  }
  // 凭据文件在不在只说明登录过：过期了（Grok 7 天、Qwen 的令牌）照样显示登录了，要等它自己的界面提示重新登录。不读内容是用户定的边界。
  if (s.file) return { on: io.exists(s.file(io.env)) ? true : s.missing };
  try {
    return { on: (io.readdir ?? fs.readdirSync)(s.dirJson(io.env)).some((f) => f.endsWith('.json')) };
  } catch {
    return { on: false };
  }
}

/**
 * 查登录的命令自己打印出来的账号：{ email, plan, method }，没有的项不给。只看官方命令的输出，不碰凭据文件。
 *   【实测】claude auth status 的 JSON 有 email、planTier（max_20x）、subscriptionType（max）、authMethod（claude.ai）；
 *   【实测】codex login status 说 "Logged in using ChatGPT"（用密钥的说 API key，后面跟着半截密钥，不留）；
 *   【实测】agy login --status 说 "Signed in as <邮箱> (Google OAuth)."。
 */
export function readAccount(read, { stdout = '', stderr = '' }) {
  if (read === 'claudeJson') {
    try {
      const j = JSON.parse(stdout);
      const email = typeof j.email === 'string' ? j.email : undefined;
      return { email, plan: planLabel(j.planTier || j.subscriptionType), method: j.authMethod === 'claude.ai' ? 'claude' : undefined };
    } catch {
      return null;
    }
  }
  const text = `${stdout}\n${stderr}`;
  if (read === 'codex') return /using chatgpt/i.test(text) ? { method: 'chatgpt' } : /api key/i.test(text) ? { method: 'apikey' } : null;
  const m = /Signed in as (\S+@\S+?)\s*\(/i.exec(text);
  return m ? { email: m[1], method: 'google' } : null;
}

/** 套餐代号写成给人看的：max_20x → Max 20x，plus → Plus。 */
export function planLabel(code) {
  const words = typeof code === 'string' ? code.split(/[_\s]+/).filter(Boolean) : [];
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || undefined;
}

/** 从一段输出里取版本号（2.1.341、0.177.1-alpha.2），没有就是 null。 */
export const parseVersion = (text) => /\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/.exec(String(text ?? ''))?.[0] ?? null;

/** a 比 b 新：按前三段数字比，预发布的后缀不算。 */
export function isNewer(a, b) {
  const n = (v) => String(v).split(/[-+]/)[0].split('.').map((x) => Number(x) || 0);
  const [x, y] = [n(a), n(b)];
  const i = [0, 1, 2].find((k) => (x[k] ?? 0) !== (y[k] ?? 0));
  return i !== undefined && (x[i] ?? 0) > (y[i] ?? 0);
}

/** 这条命令是不是 npm 全局装的（装在 %APPDATA%\npm 里）。 */
export const viaNpm = (where, env) => path.dirname(String(where)).toLowerCase() === npm(env).toLowerCase();

/**
 * 找到的那样东西是什么版本：桌面 App 用安装记录里写的；npm 装的命令行读 npm 目录里它的 package.json（不用跑它）；
 * 别的命令行有【实测】过的查版本参数（version）才跑。查不到是 null。
 */
export async function partVersion(f, io) {
  if (f.part.kind === 'app') return parseVersion(f.version);
  if (f.part.npm && viaNpm(f.where, io.env)) return parseVersion(io.readJson(path.join(npm(io.env), 'node_modules', ...f.part.npm.split('/'), 'package.json'))?.version);
  if (!f.part.version) return null;
  const r = await io.run(f.where, f.part.version);
  return r?.code === 0 ? parseVersion(r.stdout) : null;
}

/**
 * 怎么更新找到的那样东西：有官方更新命令的跑它（self）；npm 装的用 npm 装最新版；别的（桌面 App 自己更新、别处装的命令行）是 null。
 * text 是给人看的那条命令。
 */
export function updateCommand(f, env) {
  if (f.part.kind !== 'cli') return null;
  if (f.part.update) return { self: true, args: f.part.update, text: `${f.part.command} ${f.part.update.join(' ')}` };
  if (f.part.npm && viaNpm(f.where, env)) return { self: false, args: ['install', '-g', `${f.part.npm}@latest`], text: `npm i -g ${f.part.npm}` };
  return null;
}

/** npm 本身：装和更新 npm 上的命令行用。 */
export const NPM = { command: 'npm', dirs: () => [] };

/**
 * 路径要经过 cmd（npm 装的 .cmd、开登录窗口）时，cmd 会把 & | < > ^ 当成命令分隔、把 %名字% 换成环境变量，
 * 开着延迟展开时还会吞掉 !，引号也挡不住全部情况。带这些字符的路径就不跑，显示"查不了"。
 */
export const safeForCmd = (file) => !/[&|<>^%!"]/.test(file);
