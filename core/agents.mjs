// 智能体页和详情页背后的事：查登没登录和版本、安装、登录、重新登录、退出登录、更新。只跑各家官方的命令（core/providers.mjs），不接触任何密码。
// 外面的东西（找命令、跑命令、开窗口、问 npm）都由 io 给，测试换成假的。守着两条（test/proofs.test.mjs）：
//   同一家一次只做一件事（安装、登录、退出、更新不会叠在一起）：只有一个 busy，begin 时空着才开始；
//   先问的结果不盖掉后问的：查登录有快有慢，慢的那次回来得晚也不能把已经退出的显示成登着。
import { checkProvider, installCommand, isNewer, NPM, partVersion, planLabel, PROVIDERS, safeForCmd, updateCommand } from './providers.mjs';
import { MIN } from './text.mjs';

const LATEST_FRESH = 60 * MIN;
const LOGIN_WAIT = 3 * MIN;

/** 查登录的命令给的是哪个账号：邮箱，没有邮箱的（Codex）是登录方式。界面上显示的、确认时带回来的都是这个。 */
const accountOf = (status) => status?.part?.account?.email ?? status?.part?.account?.method ?? '';

/**
 * io：env、findCommand、run、exists、readJson（给 checkProvider 用）、apps() 已安装的 App、openPath(文件) 打开（返回出错的话）、
 * openWindow(程序, 标题, 参数, { stay }) 开一个看得见的窗口跑它（返回进程；stay：没跑成时先停着给人看，标题换成这句）、
 * lang() 界面语言、latest(包名) 问 npm、listed() 智能体页列着哪几家、codexPlan() 运行记录里的套餐、t(键, 参数)、log、onChange() 界面要更新、onStatus(哪家, 之前的状态, 现在的)、onSignedAgain(哪家) 登录窗口关了。
 */
export function createAgents(io) {
  const recs = new Map(PROVIDERS.map((p) => [p.vendor, { p, vendor: p.vendor, status: null, busy: null, checking: false, checkedAt: null, version: null, canInstall: false, failed: undefined, asked: 0, shown: 0, looking: 0 }]));
  const latest = new Map(); // npm 包名 → { version, at }
  const all = { running: null, at: 0 };

  function setStatus(rec, status) {
    const was = rec.status?.state;
    rec.status = status;
    io.onStatus(rec.vendor, was, status.state);
  }

  const oops = (rec, e) => io.log(`查 ${rec.vendor} 出了意外：${e.stack}`);

  /** 查一次这家装没装、登没登录，记下来（有更晚问的已经回来了就不记）。出了意外算"检查出错"，不往外抛：外面都在等它的结果收尾。 */
  async function look(rec, apps) {
    const n = ++rec.asked;
    rec.looking++;
    try {
      const status = await (async () => checkProvider(rec.p, { ...io, apps: await (apps ?? io.apps()) }))().catch((e) => (oops(rec, e), { state: 'error' }));
      if (n > rec.shown) {
        rec.shown = n;
        rec.canInstall = status.state === 'missing' && Boolean(installCommand(rec.p, io.lang(), io));
        setStatus(rec, status);
      }
      return status;
    } finally {
      rec.looking--;
    }
  }

  /** npm 上这个包的最新版本：一小时问一次，问不到（断网、超时）就沿用上次的。 */
  async function askLatest(pkg, fresh) {
    const hit = latest.get(pkg);
    if (!fresh && hit && Date.now() - hit.at < LATEST_FRESH) return;
    const version = await io.latest(pkg);
    if (version) latest.set(pkg, { version, at: Date.now() });
  }

  async function readVersion(rec, fresh) {
    const f = rec.status.part;
    const [version] = await Promise.all([partVersion(f, io), f.part.npm && askLatest(f.part.npm, fresh)]);
    rec.version = version;
    io.onChange();
  }

  /** 查一家：登录、装着的版本、最新版本。alone（只查这一家）时等版本也查完才算完，最新版本不用上次问的。 */
  async function check(rec, { apps, alone = true } = {}) {
    if (alone) rec.checking = true;
    io.onChange();
    await look(rec, apps);
    io.onChange();
    if (!rec.status.part) rec.version = null;
    // 版本只给智能体页里列着的查（最新版本要联网问 npm）；全部检查时不等它。
    const versions = rec.status.part && io.listed().includes(rec.vendor) ? readVersion(rec, alone).catch((e) => oops(rec, e)) : null;
    if (alone) await versions;
    rec.checkedAt = Date.now();
    if (alone) rec.checking = false;
    io.onChange();
  }

  /** 开始做一件事：这家正忙着、或者现在做不了（can 不成立）就返回 null。做完调 end。 */
  function begin(vendor, busy, can = () => true) {
    const rec = recs.get(vendor);
    if (!rec || rec.busy || !can(rec.status)) return null;
    Object.assign(rec, { busy, failed: undefined });
    io.onChange();
    return rec;
  }
  function end(rec, failed) {
    rec.busy = null;
    if (failed) rec.failed = failed;
    io.onChange();
  }

  async function openApp({ part, where }) {
    const err = await io.openPath(where);
    if (err) io.log(`开不了 ${part.label}：${err}`);
    return !err;
  }
  /** 路径里有 cmd 会误解的字符：不跑，这一行显示"检查出错"，不能点了没反应。 */
  function unsafe(rec, f) {
    if (safeForCmd(f.where)) return false;
    io.log(`${f.where} 的路径里有 cmd 会误解的字符，不跑`);
    rec.status = { state: 'error', part: f };
    return true;
  }

  /**
   * 跟着一次登录，到窗口关了、查到登好了、或者等满 3 分钟（开 App 的，没有窗口）为止，然后再查一次这家。
   * poll 为 false（重新登录：旧登录还在，查了一直是"登录了"）时只跟着窗口。
   */
  function watchLogin(rec, child, poll) {
    rec.busy = 'login';
    io.onChange();
    let open = true;
    const finish = () => {
      if (!open) return;
      open = false;
      end(rec);
      check(rec);
      io.onSignedAgain(rec.vendor);
    };
    child?.on('exit', finish);
    child?.on('error', finish);
    const started = Date.now();
    const again = async () => {
      if (!open) return;
      if ((!child && Date.now() - started > LOGIN_WAIT) || (await look(rec)).state === 'in') return finish();
      setTimeout(again, 3000);
    };
    if (poll) setTimeout(again, 3000);
  }

  /**
   * 退出登录、重新登录之前当场再查一次登着谁：和用户确认时界面上的账号（shown）对不上——没登着了、换了命令、换了账号或登录方式——
   * 就不做，把新查到的显示出来让人重新决定；对得上返回登着的那样东西。
   * Codex 只给登录方式、不给是哪个账号：同是 ChatGPT 账号分不出来，界面上的确认因此写"退出命令行当前的登录"。
   */
  async function recheck(rec, shown) {
    const { where } = rec.status.part;
    const now = await look(rec);
    if (now.state === 'in' && now.part.where === where && accountOf(now) === shown) return now.part;
    rec.checkedAt = Date.now();
    return null;
  }

  /**
   * 去登录（busy 已经占上了）。先当场再查一次：只有确定没登录才跑登录命令（Codex 的登录命令一上来就清掉旧凭据，已经登着的不能再开）。
   *   桌面 App：打开它，在 App 里登录；能查登录的，每 3 秒看一次，登好了这一行自己变绿。
   *   有登录命令的命令行：开一个窗口跑它，它自己弹浏览器去官方登录页。
   *   只能进界面登录的命令行（qwen、qoder、codebuddy）：开一个窗口跑它本身，窗口标题写着要输的登录命令。
   * 没有"取消"按钮：关进程会连带关掉它开的浏览器；放开等待又会让人在旧窗口还开着时再开一个登录，
   * 后开的会清掉先开的刚写好的凭据。所以"登录中"一直跟着那个窗口，用户关掉窗口就是取消。
   * fresh：刚装完。还是没有就是没装成；有登录命令、查不了登录的（MiniMax Code）刚装好也算没登录，直接跑登录命令。
   */
  async function signIn(rec, fresh) {
    const { state, part: f } = await look(rec);
    if (state !== 'out' && state !== 'installed') return end(rec, fresh && state === 'missing' && 'install_failed');
    if (fresh) {
      rec.busy = 'opening'; // 确定装上了才换：没装成的不闪一下"正在打开"
      io.onChange();
    }
    const { part, where } = f;
    if (part.kind === 'app') return (await openApp(f)) && part.status ? watchLogin(rec, null, true) : end(rec);
    if (unsafe(rec, f)) return end(rec);
    const official = (fresh || state === 'out') && part.login;
    const title = official ? io.t('login_title', { name: rec.p.name }) : part.hint ? io.t('login_title_cmd', { name: part.label, cmd: part.hint }) : part.label;
    const child = io.openWindow(where, title, official || []);
    // 查不了登录、又不是登录命令的（打开 CodeBuddy 这种）：开了就完，不跟着。
    if (official || part.status) watchLogin(rec, child, Boolean(part.status));
    else end(rec);
  }

  return {
    /** 全部查一遍；已经在查就等同一次。查完一家就更新一家：慢的那家（要联网的）不拖着别的。 */
    checkAll() {
      all.running ??= (async () => {
        const apps = io.apps();
        await Promise.all([...recs.values()].map((rec) => check(rec, { apps, alone: false })));
        Object.assign(all, { running: null, at: Date.now() });
        io.onChange();
      })();
      io.onChange();
      return all.running;
    },
    checkedAt: () => all.at,
    /** 详情页点了刷新、某一行点了重试。 */
    refresh(vendor) {
      const rec = recs.get(vendor);
      rec.failed = undefined;
      return check(rec);
    },
    /** 只看这一家登没登录（额度停着时到点看一眼、额度命令没跑成时看是不是掉了登录）：正在查的不重复查。 */
    async glance(vendor) {
      const rec = recs.get(vendor);
      if (rec.looking || rec.busy || all.running) return;
      await look(rec);
      io.onChange();
    },
    /** 刚加进智能体页：补查版本，第一次进详情页就有。 */
    added: (vendor) => recs.get(vendor).status?.part && readVersion(recs.get(vendor), false),
    state: (vendor) => recs.get(vendor)?.status?.state,

    /**
     * 没装的：开一个看得见的窗口跑这家官方的安装命令，窗口关了再查一次，装上了就接着去登录。
     * 跑之前先查一次：用户可能刚在别处装好，那就直接去登录。
     */
    async install(vendor) {
      const rec = begin(vendor, 'installing', (s) => s?.state === 'missing');
      if (!rec) return;
      const next = async () => {
        await signIn(rec, true);
        if (!rec.busy) check(rec); // 不用等登录的：版本现在就查
      };
      const how = installCommand(rec.p, io.lang(), io);
      if (!how) return end(rec, 'install_failed'); // 刚才还有 npm，现在没了
      if ((await look(rec)).state !== 'missing') return next();
      const child = io.openWindow(how.file, io.t('install_title', { name: rec.p.name }), how.args, { stay: io.t('install_stopped') });
      child.on('exit', () => rec.busy === 'installing' && next());
      child.on('error', () => rec.busy === 'installing' && end(rec, 'install_failed')); // 窗口没开起来
    },

    /** 没登录的去登录，查不了登录的打开它（在它里面登录）。 */
    async login(vendor) {
      const rec = begin(vendor, 'opening');
      if (rec) await signIn(rec);
    },

    /** 登录了的那一行点"打开"：打开登着的那样，不查也不跟着。 */
    async open(vendor) {
      const rec = recs.get(vendor);
      const f = rec?.status?.state === 'in' && rec.status.part;
      if (!f) return;
      if (f.part.kind === 'app') await openApp(f);
      else if (unsafe(rec, f)) io.onChange();
      else io.openWindow(f.where, f.part.label, []);
    },

    /** 开一个看得见的窗口跑官方的更新命令（没有的跑 npm install -g），窗口关了再查一次版本。 */
    update(vendor) {
      const cmd = (status) => status?.part && updateCommand(status.part, io.env);
      const rec = begin(vendor, 'updating', cmd);
      if (!rec) return;
      const { self, args } = cmd(rec.status);
      const file = self ? rec.status.part.where : io.findCommand(NPM);
      if (!file || !safeForCmd(file)) {
        io.log(`更新不了 ${rec.p.name}：${file ? '路径里有 cmd 会误解的字符' : '找不到 npm'}`);
        return end(rec, file ? 'update_failed' : 'npm_missing');
      }
      const child = io.openWindow(file, io.t('update_title', { name: rec.p.name }), args);
      const done = (failed) => {
        if (rec.busy !== 'updating') return;
        end(rec, failed);
        check(rec);
      };
      child.on('exit', () => done());
      child.on('error', () => done('update_failed')); // 窗口没开起来
    },

    /** 退出登录（界面上已经点过一次确认）：不开窗口跑官方的退出命令，查清结果之前一直算"正在退出"。 */
    async logout(vendor, shown) {
      const rec = begin(vendor, 'loggingOut', (s) => s?.state === 'in' && s.part.part.logout);
      if (!rec) return;
      const f = await recheck(rec, shown);
      if (!f?.part.logout) return end(rec);
      const res = await io.run(f.where, f.part.logout);
      if (res?.code) io.log(`${f.where} ${f.part.logout.join(' ')} 没跑成：退出码 ${res.code}`);
      await check(rec);
      // 查完还是登着：没退出成，界面上写出来（不然看着像没点上）。
      end(rec, rec.status.state === 'in' && 'logout_failed');
    },

    /** 重新登录：已经登着也直接开官方登录窗口（换账号、登录过期了都靠它）。 */
    async relogin(vendor, shown) {
      const rec = begin(vendor, 'opening', (s) => s?.state === 'in' && s.part.part.kind === 'cli' && s.part.part.login);
      if (!rec) return;
      if (!safeForCmd(rec.status.part.where)) return end(rec, 'login_failed');
      const f = await recheck(rec, shown);
      if (!f) return end(rec);
      // 会先清掉旧登录的（Codex）：窗口标题不能说"关掉就是取消"，关掉了原来的登录也没了。
      const child = io.openWindow(f.where, io.t(f.part.loginClears ? 'relogin_title_clears' : 'login_title', { name: rec.p.name }), f.part.login);
      child.on('error', () => (rec.failed = 'login_failed')); // 窗口没开起来
      watchLogin(rec, child, false);
    },

    /** 给界面的：每家一行的状态，和详情页的账号、套餐、版本、能做什么。 */
    view: () => ({
      providersCheckedAt: all.at,
      providersChecking: Boolean(all.running),
      providers: [...recs.values()].map((rec) => {
        const f = rec.status?.part;
        const part = f?.part;
        const signedIn = rec.status?.state === 'in';
        const account = signedIn ? f.account : null;
        const newest = latest.get(part?.npm)?.version ?? null;
        return {
          vendor: rec.vendor,
          name: rec.p.name,
          mark: rec.p.mark,
          state: ['installing', 'opening', 'login'].includes(rec.busy) ? rec.busy : (rec.status?.state ?? 'unknown'),
          busy: rec.busy,
          canInstall: rec.canInstall, // 没装的：安装命令跑得了（要 npm 却没有的跑不了，给"官网教程"）
          product: part?.label, // 在哪样东西里登录（Grok Bot、Qwen Code…）
          kind: part?.kind,
          hint: part && !part.login ? part.hint : undefined, // 命令行里要输的登录命令
          email: account?.email,
          method: account?.method,
          // Codex 的套餐在运行记录里，是 ChatGPT 账号的；用密钥登的不写（不然换成密钥后还挂着原来的 Plus）。
          plan: account?.plan ?? (rec.vendor === 'codex' && account?.method === 'chatgpt' ? planLabel(io.codexPlan()) : undefined),
          version: rec.version,
          latest: newest,
          newer: Boolean(rec.version && newest && isNewer(newest, rec.version)),
          update: f && updateCommand(f, io.env)?.text,
          latestCheck: Boolean(part?.npm), // 能问 npm 要最新版本：没问到时给"检查更新"（只查，不装）
          loginCode: Boolean(part?.loginCode), // 登录命令不弹浏览器，窗口里给网址和代码
          loginClears: Boolean(part?.loginClears), // 登录命令会先清掉旧登录：重新登录要点两下
          relogin: signedIn && part.kind === 'cli' && Boolean(part.login),
          logout: signedIn && Boolean(part.logout),
          checking: rec.checking,
          checkedAt: rec.checkedAt,
          failed: rec.failed, // 刚才没做成的那件事（文案的键），下次点这家的动作或刷新时清掉
        };
      }),
    }),
  };
}
