# Agent Island

屏幕上方的一颗小胶囊，看着你的 AI 编程助手：Codex、Claude 在干什么、哪件事在等你点头、哪件做完了、额度还剩多少。Codex 要你批准操作时，直接在胶囊上点，不用切窗口；还能让 Codex 请 Gemini 当顾问。

**[下载最新版](https://github.com/Shawn3177/Agent-Island/releases/latest)**（只有 Windows 版：10 / 11，64 位；不到 1 MB）

## 装

1. 下载 `Agent-Island-版本号.exe`，双击就装好，不要管理员权限。Windows 可能会弹"已保护你的电脑"，因为这个安装包没有买代码签名证书：点"更多信息 → 仍要运行"。界面用的是 Windows 自带的 Edge；少数 Windows 10 上没有，安装时会从微软下载补上，要等一会儿。
2. 装完屏幕上方会出现小胶囊。右键它，打开"智能体"：在用的 Codex 一般已经在里面，没有的点右上角加号加进来。
3. 用同样的办法加上 Gemini。没装的点"安装"，会打开一个窗口跑官方的安装命令，装好接着弹登录。Gemini 装的是 Google 的 Antigravity 命令行（`agy`），名字对不上是正常的。

以后有新版本，灵动岛会自己在空闲时更新，也可以在设置最下面点"检查更新"。

## 让 Codex 请 Gemini 帮忙

先在灵动岛的"智能体"里把 Gemini 装好、登录好，再对 Codex 说这一句：

> 安装这个技能：https://github.com/Shawn3177/Agent-Island/tree/main/skills/ask-gemini

装好以后，新开一个对话，直接说就行：

- "这个方案问问 Gemini 怎么看"
- "让 Gemini 审一下刚才的改动"
- "页面文案和 Gemini 一起过一遍"

Codex 去问 Gemini 之前会请你批准，在灵动岛上点"允许"就行。Gemini 只出主意：它能读你的项目，不能改文件，也不能跑命令；动手的始终是 Codex。一般等 1 到 3 分钟，它在干活时灵动岛上看得到。

用的是你自己的 Gemini 账号和额度。

## 它会动什么

- 装在你自己的用户目录（`%LOCALAPPDATA%\Programs\AgentIsland`），不动系统目录。开机自己打开默认是关的。
- 在岛上批准 Codex 的操作，要往 `~/.codex/hooks.json` 加一条钩子，并在 `~/.codex/config.toml` 里记下信任这一条。看 Claude 的会话同理，改的是 `~/.claude/settings.json`。改之前都先存备份，你自己的设置不动；在"智能体"里关掉开关，钩子就删掉。
- 不碰任何密码。登录都在各家自己的页面里完成。
- 灵动岛自己联网只做两件事：来这个页面看有没有新版本，去 npm 看各家的命令行有没有新版本。登录状态和额度是叫各家自己的命令行去查的。
- 卸载：Windows 设置 → 应用 → Agent Island。加过的钩子会一起删掉；你的设置留在用户目录的 `.agent-shawn\island` 文件夹里，不要了可以直接删。
