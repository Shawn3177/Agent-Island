# Agent Island Agent Instructions

- 只有 Windows 版。程序是一个 C# 小外壳（`shell/`），界面和逻辑是网页那一套，用系统自带的 Edge 内核（WebView2）跑；没有第三方依赖。用法和数据格式见 `README.md`，踩过的坑见 `MEMORY.md`。
- `npm test` 十几秒，要 Node 24，不用装别的，改完都跑。

## 哪样东西在哪

- `shell/` 外壳：
  - C#：`Program.cs`（命令行、只开一个）、`Shell.cs`（那一扇窗口、键盘、托盘、鼠标在哪）、`Host.cs`（主程序能叫外壳做的事都在这张单子上）、`Files.cs`（文件、给页面的代码文件、内核的进程）、`Run.cs`（跑命令、收钩子的服务、联网）、`CodexHook.cs`（Codex 的钩子跑的就是它）、`Win.cs`（直接叫 Windows 的）。
  - `js/`：`page.js`（页面最先跑的，起主程序的 Worker）、`boot.mjs`（Worker 最先跑的）、`host.mjs`（怎么叫外壳）、`app.mjs`（窗口、托盘、屏幕换算，`main.mjs` 用的就是它）、`node/`（替 `node:fs` 这些的，只做了用到的）。
- `core/` 零依赖，照 Node 的写法引 `node:fs` 这些：测试在 Node 里跑，灵动岛里由外壳换成 `shell/js/node/` 的。要用外面的东西（跑命令、看文件、开窗口）由调用方给，测试换成假的。
  - 状态：`model.mjs`（钩子事件、会话、派活记录 → 界面要的内容，纯函数）、`text.mjs`（文字和时间怎么写）、`i18n.mjs`（中英文）、`settings.mjs`（设置读回来、名单怎么改）。
  - 读：`sources.mjs`（本机文件，接着读、看着目录）、`codex.mjs`（Codex 桌面版的会话，要自己勤着看，不能只等通知）、`quota.mjs`（三家额度的解析和什么时候查）。
  - 答题：`server.mjs`（收钩子）、`holds.mjs`（扣着没回的请求）、`answer.mjs`（什么能在岛上答、回复怎么拼）、`codexReply.mjs`（给 Codex 的决定放在哪）。
  - 钩子：`hooks.mjs`（Claude 的，和改设置文件的公用做法）、`codexHooks.mjs`（Codex 的，和替用户信任）、`latest.mjs`（连点时只认最后一次）。
  - 智能体：`providers.mjs`（一家一条，有什么、怎么装、怎么查、怎么更新）、`agents.mjs`（安装、登录、退出、更新、刷新）、`run.mjs`（跑命令、开窗口）。
  - 位置：`layout.mjs`。
  - 更新：`update.mjs`（查、下、核对、什么时候装）、`release.mjs`（从哪拿更新、公钥）。
  - 给 Codex 用的：`askGemini.mjs`（`bin/ask-gemini.cmd` 跑它，技能在 `skills/ask-gemini/`，为什么这么设计在 `docs/ask-gemini.md`）。
- `scripts/app-exe.mjs` 编程序（`npm run setup`），`scripts/release.mjs` 发版，`scripts/installer.nsi` 是安装包，`CHANGELOG.md` 写每一版的变化（给用的人看），`docs/release-readme.md` 是发布页的首页。
- `main.mjs` 只接线：窗口、拖动、键盘、托盘、设置、额度的命令。
- `ui/` 是原生 JS，不构建：`pages.js` 状态 → HTML（纯函数）、`patch.js` 就地更新、`motion.js` 位置和小环的路线（纯计算）、`island.js` 鼠标、键盘、计时和画。

## 改的时候

- 界面内容一律用 `island.js` 的 `fill`（就地更新），不直接写 `innerHTML`，模板里不写 `style` 和颜色：元素一换，过渡和转圈就从头开始。要一直在的元素带 `data-k`。
- 面板加新页：`pages.js` 的 `PAGE_DEPTH` 登记层级；新动作在 `island.js` 的 `ACTS` 接上。
- 胶囊、小环的曲线和时长同时在 `ui/motion.js` 和 `ui/island.css` 里，改一边要改另一边（`pages.test.mjs`）。
- 加一家智能体：`PROVIDERS` 加一条（官方安装命令写进 `setup`，装到哪写进 `dirs`）、`ui/logos/` 放 logo 并在 `LOGOS` 登记、`ui/island.css` 深浅两段各加一个颜色（`pages.test.mjs` 会报漏了哪样）。
- 用户看得见的文字都进 `core/i18n.mjs`，中英文各一份；日志不翻。存进状态的提示只记代号和参数，显示时才拼。
- 颜色只写在 `ui/island.css` 开头的深浅两段。白色的单色 logo 在 `pages.js` 的 `LOGOS` 里标 `mono`。
- 别家的命令用 `findCommand` 找、`runCli` 跑；点击穿透只在 `passThrough` 里切；退出和重开只走 `exitWhenSettled`（`source.test.mjs`）。
- 鼠标在不在岛上只由 `island.js` 的 `pointerOver` 判断：页面自己的鼠标事件和主程序 `watchCursor` 发来的位置都走它。窗口让点击穿透时页面收不到移动，只有后者。
- 贴边缩着和滑出来用同一个窗口，胶囊自己收成那条进度条：换窗口那一下没法过渡。
- 只在窗口被最小化、藏起来时才重新置顶，不定时置顶。
- 窗口平时不接键盘；借和还都在 `Shell.cs` 的 `Keyboard`。
- `shell/*.cs` 只写 C# 5 的语法（用 Windows 自带的编译器编），有一个警告就编不过。`Host.cs` 加了一件事，`shell/js/` 里要有对应的叫法。
- `core/`、`main.mjs` 用到 Node 里新的一样，要在 `shell/js/node/` 补上，并在 `test/shims.test.mjs` 或 `test/shell-probe.mjs` 里和真 Node 对一遍。
- 每叫一次外壳要 1.5 毫秒左右：反复要问的，想办法一次问完（`sizesOf`）。
- 页面叫不动外壳，只有主程序能（钥匙见 `Files.cs` 的 `Assets`）；页面能请主程序做的只有 `page.js` 那张单子上的。
- `dispatches.jsonl` 由 agent-shawn 仓库的 `src/island-log.mjs` 写，格式改了两边一起改。
- 有两种跑法：从源码跑的（改了代码自己重开，不查更新）和用安装包装的（`main.mjs` 的 `INSTALLED`）。`main.mjs` 里用到程序或目录位置的，两种都要对。
- 装到别人电脑上的文件写在 `scripts/release.mjs` 的 `APP_FILES`，加了新的顶层目录要补进去（`release.test.mjs`）。代码在安装包里看得到：不写只有自己该知道的东西。
- 更新地址、公钥、`signedText` 的写法、安装目录改了，装着旧版的就更新不了、技能就找不到程序：不改。
- 改了 `core/hooks.mjs` 的事件表，重跑一次 `node core/hooks.mjs install`。
- 图标：`assets/icon.svg` 是源文件，和 SL Tools、Skills Manage 同一个系列：天蓝到樱花粉的斜向渐变，只用两种颜色，明暗和鲜艳度对齐它们，圆球居中、三个一样大。改了要重新导出 `icon.ico`（16 到 256，每个尺寸单独渲染）和 `icon.png`，退出灵动岛重跑 `npm run setup`。

## 用户定的

- 只收能用命令行不开界面调用的几家；桌面 App 只当登录的帮手。`providers.mjs` 每样标【实测】还是【文档】，没实测过的退出登录、查版本参数不写进去（grok 会把不认识的参数当成一句话发给模型）。
- 灵动岛不接触密码，凭据文件只看在不在，不往各家的规则或配置里写东西。例外只有 Claude、Codex 的钩子，和 Codex 对这条钩子的信任。只管连接和看，不替主力 agent 调用别家；`ask-gemini` 是 Codex 自己跑的一条命令，灵动岛只看见它的记录，技能也由用户叫 Codex 装。
- 智能体页只列用户加进来的；移出去的在灵动岛里也不显示、不查额度。没加过也没移出过时每次现算，不自动存。
- Codex 的"等你批准"没有单独的开关，跟着 Codex 那一行的会话开关走：登录了 Codex 就直接能用。用户在 Codex 里关掉了这条钩子的，不替用户打开。
- 给 Codex 的决定只写在灵动岛的数据目录里，钩子只认那里的：Codex 的沙箱写不进去，http 回复、密钥都挡不住冒充。灵动岛的程序或数据目录在临时目录里时不装这条钩子（沙箱写得进）。
- 安装只在用户点了"安装"才做，开看得见的窗口，只跑各家官网写着的命令（`setup`，标来源）；没核实过的不写，给"官网教程"。
- 更新照 Uploader：每 30 分钟看一次，发布满 2 小时、手上没有活时自己装；用户点了不等这 2 小时；签名对不上不装。
- 退出登录、移出、会先清掉旧登录的重新登录都要点两下；退出前再查一次登着谁，对不上就不退。
- 只扣人在用的会话的批准请求，派出去的 `claude -p` 马上放行。拿不准的（原文放不全、选项对不上）不在岛上答。
- 答题卡右上角是"进入 Claude / Codex"。详情页不放会话。
- 头像上不挂彩色提醒点（碍眼）：等你、停住了写成小胶囊里的灰字，贴边时条的一头多一小截灰的（`ui.test.mjs`）。

## 测试

- `test/*.test.mjs` 大多是属性测试：随机造输入，成立的是一条规矩而不是一个例子。没通过时报第几组，`ISLAND_CASE=<组号> node --test test/<文件>` 只跑那一组；`ISLAND_RUNS=20` 多跑 20 倍。
- `proofs.test.mjs` 不靠随机：把有限的情况全走一遍（连点、扣着的请求、登录先后、每个像素、每个断点）。改了 `latest`、`holds`、`agents`、`layout` 先看它。
- `ui.test.mjs` 用 `page.mjs` 的假页面真的跑 `ui/island.js`；`main.test.mjs` 用假的外壳真的跑 `main.mjs`；`shell.test.mjs` 真的把外壳编出来跑，同一段脚本和 Node 的结果对。假页面不算布局和动画：那些要在真实屏幕上看。
- 修 bug 先加一条会失败的测试，能写成规矩的不写成例子。

## 在真实屏幕上验收

- 不动用户开着的那个。把代码和编好的 `build/` 抄到临时目录，在副本里把 `core/server.mjs` 的 `HOOK_PORT`、`main.mjs` 的 `HOTKEY` 改掉，`SHAWN_ISLAND_DIR` 指临时目录再开（数据目录不同就不算同一个灵动岛）。环境变量 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334` 打开 DevTools：`page` 是界面，`worker` 是主程序，`Runtime.evaluate` 逐帧读位置。透明、阴影要截真实的屏幕看。
- 试安装包：换个名字、端口、更新地址和钥匙打包，`USERPROFILE`、`APPDATA`、`LOCALAPPDATA` 指临时目录，从上一个发布的版本更新过来走一遍。
- 试智能体页：副本里 `main.mjs` 的 `apps` 换成空的（不然点"登录"会打开用户真装着的 App），`APPDATA`、`LOCALAPPDATA`、`USERPROFILE` 指临时目录；安装命令换成本机起的假脚本、假 npm 仓库，不真装。
- 模拟钩子事件：把 UTF-8 的 JSON 文件 POST 到 `/hook`（Git Bash 里 curl 直接带中文会变乱码）。
- 看窗口用 computer-use 的 `app_screenshot`，不用全屏 `screenshot`（它会把没授权的窗口全部最小化）。灵动岛平时让点击穿透，点它之前先把鼠标移上去等一下；贴边改 `settings.json` 的 `position` 再重开。
- 快捷键只用 SendInput 发 Ctrl+Alt+Q 这一个组合键，页面里的按键用 DevTools 的 `Input.dispatchKeyEvent`，前台是谁用 `GetForegroundWindow` 看。
- 核实 Codex 认不认钩子：跑 `codex app-server`，发 `hooks/list`（只读），看我们这条的 `trustStatus`。
