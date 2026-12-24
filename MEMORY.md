# MEMORY

只记会改变以后决定的事实：踩过的坑和解法、确认过的约束。

- `~/.claude/sessions/<pid>.json` 是 Claude Code 的内部文件（2026-12-11 实测，Claude Code 2.1.341）：`claude -p` 也登记成 `kind: interactive`；从桌面会话里起的还继承 `entrypoint: claude-desktop`，但没有 `hostSessionId`。所以只把有 `hostSessionId` 的当桌面会话，`entrypoint: cli` 的当终端会话，别的都不显示。`status` 只见过 `busy`/`idle`，等用户回答或批准时是哪个没实测，别拿它推断"等你"有没有结束。
- http 钩子：Claude 桌面版能 POST 到 127.0.0.1；已经开着的会话改了 settings.json 不用重开就生效；连不上或超时是非阻塞错误；2xx 空正文等于没意见，不进模型上下文。
- 批准请求（PermissionRequest）没有 tool_use_id，也没有"已批准"事件：只能等同一工具、同样输入的 PostToolUse 来消"等你批准"，批准后跑很久的命令会一直显示到跑完。
- 在岛上直接答（2026-12-12 实测，Claude Code 2.1.341，命令行和桌面版走的 stream-json 都试过）：AskUserQuestion、ExitPlanMode 也会触发 PermissionRequest；钩子扣着不回时 Claude 自己的卡片照样弹出来，谁先答算谁的（桌面版那边会收到 `control_cancel_request`）。Claude 那边先答了，扣着的 http 连接要等进程退出才断，得自己放掉。选择题回 allow + `updatedInput`（原样的 questions 加 answers：问题原文 → 选项名，多选用", "连起来）；ExitPlanMode 只回 allow 不带 `updatedInput` 不生效，要把原输入放回去。
- `claude://claude.ai/epitaxy/<hostSessionId>` 用 `shell.openExternal` 从不抢焦点的窗口打开，能把 Claude 拉到前台、切到那条会话。
- 窗口会被"显示桌面"或 computer-use 全屏截图最小化：外壳收到最小化就报，主程序每 5 秒也检查一次，自己恢复。只在恢复时置顶：每次置顶都会把窗口排到所有"总在最前"窗口的最上面，定时置顶会盖住截图工具（Win+Shift+S）的遮罩。
- 转圈"瞬移"的根因是元素被换掉：每秒整块重画时转圈元素被扔掉重建，新元素在屏幕上会顿一下。用 CSS 动画加负 `animation-delay` 对齐也不行（角度算着连续，肉眼仍会跳）。现在内容就地更新、元素不换（`ui/patch.js`），转到几度只看现在几点（`ui/island.js` 的 `motionOf`：浏览器自己跑的动画，把 `startTime` 定在页面打开那一刻），看不见的就暂停。动画按每秒 60 步走：不跟着 120 赫兹的屏幕多画，两步之间也匀；用定时器或逐帧脚本画，要么忽快忽慢，要么页面多占一倍 CPU。
- 转圈顿一下的另一个原因是页面卡住：第一次响提示音时才建 `AudioContext`，要卡 100 毫秒左右（实测掉 9 帧、角度偏 25°）。声音引擎在页面一开始就建好，不响的时候 `suspend()`：开着它，没声音也一直在算。
- 改源码时灵动岛会自己重开：一次改好几个文件，它可能在改到一半时重开，新旧文件对不上、启动失败，进程还在但没有窗口，也不再看源码变化（2026-12-11 踩过）。改完看一眼窗口在不在，不在就结束这个目录下的 `Agent Island.exe` 进程，用"启动"文件夹里的 `Agent Island.lnk` 重开。 它开始看源码之前（要先等端口）改的也会漏掉、停在旧代码上（2026-12-14 合并后切分支踩过），现在启动后会再扫一遍、有更新的源码就再重开；切分支、拉代码后仍要核对进程启动时间晚于最后一次改动。
- 有些软件（比如游戏客户端）以管理员权限运行。前台是它们时，普通权限的全局鼠标钩子收不到移动；`GetCursorPos` 和点击本身不受影响。所以鼠标在哪一律直接问系统（`shell/Shell.cs` 的 `WatchCursor`）。复现要用管理员权限起一个普通窗口垫在测试实例下面，挪鼠标的程序也得是管理员权限（不然 SendInput 被挡）。
- Windows 不让窗口矮过约 39 像素（2026-12-11 实测：要 120×18 给了 120×39，`resizable: false` 也一样）。贴边因此不单独缩窗口：缩着和滑出来用同一个大窗口，进度条就是胶囊变的，换窗口那一下没法过渡。
- 阴影要在窗口里自己淡完：窗口每边只比面板宽 30 像素时，48 像素的模糊在窗口边上被切出一条直线。
- 浏览器内核会在窗口被挡住时停掉动画帧：开它时带 `--disable-features=CalculateNativeWinOcclusion`。
- 用 `cmd /c start "标题" /wait <文件>` 开 `.cmd`（npm 装的 codex、cursor-agent 都是）会走 `cmd /K`，跑完窗口不关，/wait 一直等（2026-12-11 实测）。要写成 `start "标题" /wait cmd.exe /d /s /c ""<文件>" 参数"`，路径带空格、括号也能跑。
- Grok 命令行 `grok`（1.0.104，自称 Grok Build，原 Cursor 命令行）没有不开界面就能查登录的子命令：`grok whoami` 这种不认识的词会被当成一句话发给模型、开一次真的对话（2026-12-11 踩过）。只读 `~/.grok/auth.json` 在不在；本机裸的 `agent` 也是它的程序。Grok Bot 桌面版自己写 `%APPDATA%\Grok Bot\desktop-status.json`（`signedIn`）。桌面 App 装在哪各人不同，按卸载项的 DisplayIcon / InstallLocation 找。
- Codex 的会话记录（2026-12-11 实测）：`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`，第一行 session_meta 的 originator 区分来源——"Codex Desktop"（桌面版）、"codex_exec"（`codex exec`，本机绝大多数是 shawn 派活）、"orca_desktop"、"T3 Code"。一轮的起止是 event_msg 的 task_started / task_complete / turn_aborted；批准请求不写进记录；`request_user_input` 本机只出现在工具清单里，没有真实调用样本。Codex 的 `notify` 已经被 Codex 桌面版占用，别去改。
- Codex 跑钩子（2026-12-12 读 codex-rs/hooks/src/engine/command_runner.rs）：Windows 上是 `%COMSPEC% /C` 加 `raw_arg("\"<命令>\"")`，命令原样不转义；直接以用户身份跑、不进沙箱；环境先清空再换成会话的环境；stdin 写完就关。
- Codex 的 Windows 沙箱（2026-12-13 用 `codex sandbox [-c sandbox_mode="workspace-write"] -- <命令>` 实测）：以用户自己的身份跑、只限制写（read-only 哪都写不了，workspace-write 只能写工作目录和 %TEMP%）；读得到用户读得到的一切（连 `~/.codex/auth.json` 和只给用户本人权限的文件都读得到），也能在 127.0.0.1 上开端口收请求。所以挡沙箱不能靠"它读不到"，只能靠"它写不进"（`~/.agent-shawn/island` 写不进）。CodexSandboxOnline / CodexSandboxOffline 账户是旧版沙箱留下的（`codex sandbox uninstall` 能删）。
- Codex 钩子（2026-12-11 读文档和源码、本机实测）：Windows 上用 %COMSPEC% /C 跑；退出码 2 且有错误输出算"拒绝"，别的非 0 和超时只算钩子失败、照常弹批准框；PermissionRequest 的 stdin 没有调用编号；新钩子 Codex 要信任过才跑，信任记在 config.toml 的 `[hooks.state.'<hooks.json>:<事件>:<组号>:<序号>']` 的 `trusted_hash`，Codex 按键一字不差地查，它自己点"信任"也只是往这里写（codex-rs 的 tui/src/hooks_rpc.rs）；新开的对话会从磁盘重读配置（读源码推断，没在桌面版里实测）。`codex app-server` 的 `hooks/list` 能直接问 Codex 认不认（2026-12-11 Codex 0.175.0 实测：它算出的指纹和 `codexHookHash` 一样）。灵动岛没开时 curl 连本机没人听的端口，Windows 会重试近 1 秒，要加 `--connect-timeout`。多数 Codex 线程是不要批准的模式，这个钩子在它们里不会触发。
- 重启后灵动岛没自己出来，先查安全软件的启动项管理：有的会拦 `Agent Island.lnk`，拦着时手动打开这个快捷方式也没反应，而快捷方式还在、Windows 自己的启动项开关也没关（2026-12-23 踩过）。放行要用户自己在那个安全软件的窗口里点（这类管理器常有自我保护，computer-use 截不到也点不了）。
- Codex 桌面版一直开着运行记录文件往后写，Windows 的目录变化通知（`fs.watch`）对这种写法大半不报（本机实测 8 次写入只报 3 次，关文件时才补一次）；`fs.statSync` 看得到真实大小。所以跟着的 Codex 会话每 0.25 秒看一眼文件大小，不能只等通知。Claude Code 的会话文件每次整份重写、写完就关，通知靠得住。
- 量灵动岛的占用用 `QueryProcessCycleTime`（CPU 周期），一次只开一个测试实例。`Win32_Process` 的 `KernelModeTime` / `UserModeTime` 按时钟节拍抽样，动画这种每帧不到 1 毫秒的活会多算或漏算好几倍，同一份代码前后能差十倍。
- 安装包装完是它打开灵动岛、随后自己才退出：灵动岛刚起来时，下好的安装包和它所在的文件夹都删不掉（2026-12-24 实测，同步删会报错，把后面的启动步骤全断掉）。要晚一点再删（`core/update.mjs`）。
- 试安装包：NSIS 3.12 的 `$LOCALAPPDATA`、`$APPDATA` 跟着环境变量 `USERPROFILE` 走（2026-12-24 实测），指到临时目录就装在那里，不碰真的；卸载项写在 HKCU，所以试用包要换名字。
- Codex 的"总是允许"（2026-12-24 读 codex-rs/core/src/exec_policy.rs 和 shell-command 的 PowerShell 解析，没有真点过）：记的是拆开后的命令开头。PowerShell 里用了 `&` 或变量就拆不开，会把整条命令连同参数记下来，换个任务文件就不认。所以 `ask-gemini.cmd` 装在没有空格的路径里，技能里写不加引号的完整路径。
- Gemini 的命令行 `agy`（2026-12-24 实测 1.6.4）：`--settings` 里 `permissions.deny` 写上 `write_file(*)`、`command(*)` 才真的只读；它没有列目录的工具，要把文件清单写进任务里。它不问信不信任，就执行所在目录 `.agents/hooks.json` 里写的命令，没有关掉的开关：要在空目录里起它，项目文件用完整路径读。
- WebView2 自己收尾要 6 到 14 秒（2026-12-24 看它的日志量的：卸载用户数据、停组件更新），这期间用同一个缓存目录再开，新的要干等到它退完。退出时直接结束它那一串进程（`shell/Files.cs` 的 `Edge.Kill`），重开就只要半秒；它那里不存任何要紧的东西。同时开着的几个共用一份缓存时，先退出的会把别人的也结束掉，所以跑脚本的各用各的。
- WebView2 里：用文件夹映射（`SetVirtualHostNameToFolderMapping`）的网址收不到 `WebResourceRequested`；Worker 不能用 import map，也叫不到 `hostObjects`。所以代码文件和叫外壳都走 `WebResourceRequested`，`node:` 的引用由外壳给出文件时改写。Worker 发来的请求在 1.0.2903 里分不出不是页面发的，靠钥匙分。
- .NET Framework 开的网络端口默认会被它开的子进程继承：灵动岛退出后那些程序还占着，重开就起不来。`shell/Run.cs` 的 `Private` 关掉了继承。
- 用 Windows 自带的 csc 编的程序不写 `TargetFramework` 会按 .NET 4.0 的习惯跑（长路径、TLS 都不对）：写在 `shell/Program.cs` 开头。
- 1.0.0 是 Electron 版，设置里的 `position.display` 是 Electron 算的屏幕编号；1.1.0 起是显示器自己的设备路径，对不上的回到主屏。
