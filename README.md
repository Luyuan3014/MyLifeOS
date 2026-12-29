# MyLifeOS

**本地个人档案 · Pulse 界面**　｜　Windows · Blood 0.0.26 · WebView2

MyLifeOS 是面向个人的长期私人档案与决策助手。让今天记下的一段经历，多年后仍能为一次选择提供依据。

## 开发方向

**记录过去 → 理解现在 → 选择下一步 → 回看结果。**

当前优先验证一段工作经历如何帮助下一次求职。之后将同样的方法用于目标、决策与人际关系回顾。AI 用于辅助整理，使用者保留对档案和人生选择的决定权。

开发前先读[开发方向与需求取舍](VISION.md)，了解阶段目标、验收条件和暂缓事项。

## 最高架构原则

> **个人数据与管理个人数据的软件必须相互独立。软件可以被替换，个人数据必须能够永久独立存在。**

**MyLifeOS** 管理档案。**MyLifeData** 由使用者自行选址、保管和备份。两个根目录不能相同或互相包含。即使移除 MyLifeOS、断开网络、换掉 AI 工具，也应能用普通文本编辑器阅读原文、追溯历史并找到附件。

所有功能都要遵守这条原则。详见[项目架构与验收标准](ARCHITECTURE.md)和[随档案保存的格式说明](档案格式.md)。

**项目来源**　MyLifeOS 是独立项目，部分界面组件移植自 Daniel Miessler 的 [LifeOS Pulse](https://github.com/danielmiessler/LifeOS/tree/b0f3e2457e94c15e747c1f5bc0167ee46e916c66/LifeOS/install/LIFEOS/PULSE/Observability/src)。中文档案工作流与 Markdown 存储由本项目实现。详见[来源、改动和上游 MIT 许可全文](THIRD_PARTY_NOTICES.md)。本项目与 LifeOS 官方无隶属关系。

## 构建与运行

### 前置条件

- Windows 10/11 x86-64。
- PowerShell 7（`pwsh`）。
- Node.js 与 npm（仅用于构建前端）。
- LLVM Clang 16+ 工具链：`clang`、`lld-link`、`llvm-ar`、`llvm-dlltool`、`llvm-readobj`，可在 `PATH` 中，也可通过 `LLVM_BIN` 指向工具目录。
- Visual Studio C++ Build Tools（MSVC 工具链）与 Windows SDK（Blood 链接 UCRT 与 Windows 库需要）。
- Blood `0.0.26` 并排安装于 `%LOCALAPPDATA%\Blood\toolchains\v0.0.26\bin\blood.exe`；构建脚本会精确核对版本。
- 系统已安装 Microsoft Edge WebView2 Evergreen Runtime。缺失时程序会显示中文错误与微软官方安装链接：<https://developer.microsoft.com/microsoft-edge/webview2/>。
- WebView2 编译 SDK 固定为 `1.0.4443.33`。缓存为空时，`scripts/build.ps1` 会从指定的 NuGet 地址下载并核对固定 SHA-256，哈希不符立即停止；无需手工准备 SDK。

### 构建

在仓库根目录运行：

```powershell
pwsh -File scripts/build.ps1
```

脚本会构建前端、执行 `blood check --offline` 与 `blood test --offline`、生成发布目录，并写入 `dist/manifest.json`：

```text
dist/
├── MyLifeOS.exe
├── webview_core.dll
├── 档案格式.md
├── manifest.json
└── ui/dist/{index.html,style.css,app.js}
```

`MyLifeOS.exe` 从自身所在目录加载 `webview_core.dll`、`ui/dist` 与 `档案格式.md`。**移动、备份或分发程序时请复制整个 `dist` 目录**，不要只复制单个 exe。构建后 `vendor/`、`dll/vendor/`、`native/vendor/` 会保留为 Git 忽略的本地链接库，便于直接运行 `blood test`；不要提交这些中间库。

### 启动与离线运行

双击 `dist\MyLifeOS.exe`，或在 PowerShell 中运行 `.\dist\MyLifeOS.exe`。应用通过本地虚拟域名加载随包界面资源，不启动 Node 服务，不调用 AI，也不访问网络，可离线打开与修订档案。

### 测试

```powershell
$env:Path = "$env:LOCALAPPDATA\Blood\toolchains\v0.0.26\bin;$env:LOCALAPPDATA\Programs\LLVM\23.1.7\bin;$env:Path"
$env:BLOOD_TOOLCHAIN_AUTO = '0'
$env:BLOOD_OFFLINE = '1'
blood test
pwsh -File scripts/verify-bridge.ps1
```

`blood test` 在仓库根目录运行（构建完成后可运行；覆盖档案核心、会话编排、并发发布、junction 与属性测试）。Blood 按并排方式安装且安装器未修改 `PATH`，直接执行 `blood test` 前需在当前 PowerShell 会话中把 Blood 与 LLVM 的 `bin` 目录加入 `PATH`（否则直接执行会找不到 `blood`；上面的 LLVM 路径是默认示例；实际安装位置不同时改成对应目录，或使用绝对路径调用 `& "$env:LOCALAPPDATA\Blood\toolchains\v0.0.26\bin\blood.exe" test --offline`，但链接仍需要会话内可找到 `clang`/`lld-link`）。`scripts/build.ps1` 会自动探测 LLVM 与 Blood，不修改全局设置。`scripts/verify-bridge.ps1` 是基于 PowerShell 7、Node 与 LLVM 的桥回归：以生产 EXE 配合临时模拟核心 DLL 检查 WebView2 桥与恶意消息、验证 `ui/bridge.ts` 的选档不确定态、并用真实核心 DLL 检查回包失败回滚与大快照响应；不修改 `dist`。测试只使用临时目录和虚构材料。

## 开始使用

1. 启动 `dist\MyLifeOS.exe`。
2. 点「选择档案文件夹」，选择独立的空文件夹或已有档案。空目录会询问是否写入[档案格式说明](档案格式.md)。取消选择会保留当前页面。打开后点右上角目录名可切换档案。
3. 从「今日」点「新记录」，直接填写正文即可保存一段经历。可选填大致发生时间。也可以记录人物、项目、求职进度、目标和决策。
4. 再建一条「判断」，例如“我擅长梳理流程”。点选作为证据的经历，选择确认状态，保存后可在右侧查阅引用。
5. 搜索最新记录，点「修订」追加新版。通过右侧下拉框阅读旧版。判断显示「待复核」时，核对证据，修订判断并取消旧版关联、选中新版，或将判断撤回。

**隐私提醒**　文件在本地明文保存。请选用本人可控的目录，另做独立备份。若选择网盘同步目录，网盘可能上传内容。当前应用不调用 AI、不联网、不自动分享，也不自动备份。

**迁移**　关闭程序，复制整个档案目录到新位置。重新打开并选择副本，核对历史、原文和附件后再处置原件。应用不会移动或删除旧档案。

## 实际限制

- 档案格式固定为[第 1 版](档案格式.md)，迁移与升级不改变文件格式。
- 单次请求 JSON 上限 16 MiB；单条正文上限 8 MiB；关联最多 256 条；发生时间仅允许一行（上限 4096 字节）。超限请求不进入写盘流程。
- 记录版本总数（含历史版本）上限 10000；达到上限后拒绝写入并提示先整理或新建档案。
- 响应不设人为的 64 MiB 上限，仅受 Windows UTF-16 转换 API 有符号 int 范围与可用内存限制；转换、分配或投递失败时返回明确失败或“无法确认保存结果”提示，选档不会提交新会话。
- 选档请求超时 300 秒，保存请求超时 30 秒。选档超时、响应不确定或迟到时，旧页面保存会被阻止，直到重新成功选档；正常取消保留当前会话。
- 档案目录不能与软件目录相同或互相包含，也不能位于 Git 仓库内；指向软件目录的 junction/符号链接同样被拒绝。
- 应用只展示附件引用，不主动打开附件；不加密、不自动备份。

## 使用场景与设计来源

以下包含后续设想。当前已支持手动记录、关联、检索、修订、查看历史和复核提示。自动分析、简历生成与导出仍待开发。

### 一次记录，多个用途

**虚构案例**　“上个月我和同事甲整理了反复出现的交付问题。我写了检查清单，后来两个小组都采用了。下周答应把修订版发给甲。”

| 用途 | 从同一条经历得到什么 |
| --- | --- |
| 人生时间线 | 保留原话、记录时间和大致发生月份，不编造具体日期 |
| 工作成果 | 本人编写清单，两个小组采用。记录出处为本人自述 |
| 能力分析 | “善于把经验整理成流程”列为待确认判断，点开能看到原始经历 |
| 求职 | 可生成一条带出处的简历素材。没有耗时数据就不写“效率提升 30%” |
| 社交关系 | 关联同事甲和待兑现的承诺，导出简历时省略对方身份 |
| 人生规划 | 若当前目标是探索流程改进类岗位，可将这条经历关联到目标，由本人决定 |

**只维护一份原始经历。** 各视角通过编号和版本引用它。已有判断直接引用的记录出现新版时，系统会提示复核。未来生成简历时也要核对这些依据。普通生活片段可以单独保存，不强求关联目标或提炼成果。

### 最小记录约定

| 记录 | 最少需要什么 | 什么时候补充 |
| --- | --- | --- |
| 经历 | 唯一编号、记录时间、原文 | 发生时间可模糊或未知，按需关联人物、项目、附件 |
| 判断 | 一句话判断、证据编号、确认状态 | 新证据出现时可修订或撤回，保留当时的看法 |
| 目标与决策 | 想改变什么、当时的理由 | 之后补充计划、取舍、实际结果和复盘日期 |

日常记录只要求输入原文，编号和记录时间由工具补齐。原文与 AI 解读分开保存。补录历史时区分“事情发生的时间”和“今天回忆它的时间”。

### 从 LifeOS 取什么

| 来源 | 拟保留 | 本项目的取舍 |
| --- | --- | --- |
| [TELOS](https://github.com/danielmiessler/LifeOS/blob/b0f3e2457e94c15e747c1f5bc0167ee46e916c66/LifeOS/install/USER/TELOS/TELOS.md) | 现状、理想、阻碍、策略和目标 | 中文短访谈，允许留空。目标变化保留历史 |
| [Interview](https://github.com/danielmiessler/LifeOS/blob/b0f3e2457e94c15e747c1f5bc0167ee46e916c66/LifeOS/install/skills/Interview/SKILL.md) | 用证据核对自我判断，修改由本人确认 | 每次围绕一段经历追问，允许跳过和暂停 |
| [People](https://github.com/danielmiessler/LifeOS/blob/b0f3e2457e94c15e747c1f5bc0167ee46e916c66/LifeOS/install/LIFEOS/PEOPLE/types.ts) | 人物与互动分开记录 | 先用代称和事件引用，暂缓自动采集 |
| [Cortex 与 Pulse](https://github.com/danielmiessler/LifeOS#core-components) | 经验整理与按需回看 | 已移植部分 Pulse 组件，长期记忆功能仍在规划中 |

已提取 Pulse 的页面框架、Today 卡片、HaloDial 仪表和三个深色主题。未引入原版安装器、后台服务、Hooks、AI 账户配置和演示数据。分发包含上游代码的版本时保留对应的版权及许可声明。
