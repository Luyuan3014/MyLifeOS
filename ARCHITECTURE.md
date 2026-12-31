# MyLifeOS 项目架构

## 最高架构原则

> **个人数据与管理个人数据的软件必须相互独立。软件可以被替换，个人数据必须能够永久独立存在。**

检验这条原则的办法是移走整个软件目录。持有完整加密副本和密码或恢复密钥的人，应能用公开格式和独立工具离线还原原文、附件、修订和引用关系。旧版明文副本仍可直接阅读。重新安装软件后，选择副本并按需解锁即可继续使用。

这条原则约束界面、存储、AI、分析、导出和升级。方案与它冲突时，优先保留档案的独立性。长期保存还需要使用者单独备份并验证恢复。

## 1. 两个独立的根目录

```mermaid
flowchart TB
    subgraph OS["MyLifeOS · 可替换的软件"]
        UI["Pulse 界面 · 记录与检索"] --> Desktop["会话编排 · 选择档案与保存"]
        Desktop --> Archive["档案核心 · 校验、版本、关联"]
        Tools["规划中 · AI Skills、通用模板、分析与导出"] -.->|提交建议，由本人确认| Desktop
    end
    Archive <-->|本人选定目录后，在授权范围内读写| Files
    subgraph Data["MyLifeData · 使用者独立保管"]
        Files["MLV1 加密库或旧版 Markdown 目录，含历史版本与附件"]
        Files -->|相对路径| Assets["原始资料与附件"]
    end
```

`MyLifeData` 是私人档案根目录的约定名称。使用者可以自行命名和选址。同级存放只是一个例子，两个目录可以位于不同磁盘。程序不得根据软件所在路径猜测、创建或自动打开旁边的私人档案。

```text
MyLifeOS/                       软件仓库，可单独克隆与替换
├── README.md                   构建、运行、测试与使用说明
├── ARCHITECTURE.md             架构决策和验收标准
├── BLOOD_MIGRATION.md          迁移方案历史与完成状态
├── VISION.md                   产品方向与需求取舍
├── THIRD_PARTY_NOTICES.md      上游来源、改动与许可
├── 档案格式.md                  初始化时复制的通用说明（第 1 版不变）
├── workspace.blood / package.blood / package.lock / main.blood
├── core/
│   ├── archive.blood           档案核心：记录、版本、关联、复核、检索、无覆盖发布
│   ├── evidence.blood          精确版本键解析与证据状态判定（缺失/旧版/撤回/待复核/可用性）
│   ├── achievement.blood       成果正文格式校验、数字与工时核对、缺口追问与成果快照模型
│   ├── jobmatch.blood          岗位 JD 正文格式、严格解析与写入侧关联校验（复用求职记录与精确版本链接）
│   ├── resume.blood            简历草稿格式与校验、条目证据/数字复核、隐私扫描、导出文本与路径边界
│   ├── plan.blood                规划目标/项目/里程碑/行动首行标记正文格式、上级类型与循环校验、幂等 uid 校验
│   ├── archive_tests.blood     档案核心测试（真文件系统 + MemFs + 属性）
│   ├── achievement_tests.blood 证据与成果引擎测试（生命周期、隐私隔离、撤回/缺失、属性往返）
│   ├── jobmatch_tests.blood    岗位 JD 格式、保存重开、非法拒写与旧库兼容测试
│   ├── resume_tests.blood      简历格式、数字/工时复核、内外分离隐私与导出目标路径测试
│   └── plan_tests.blood        规划正文往返、保存侧拒写、旧普通目标项目与成果/行动隔离测试（MemFs）
├── app/
│   ├── session.blood           选档/保存会话编排与快照 JSON、规划批次幂等保存（`Session.save_plan`）与只读刷新（`Session.refresh`）
│   ├── session_tests.blood     会话与界面桥接口测试
│   ├── resume_session_tests.blood 简历会话保存重开、预览一致性与真实导出落盘测试
│   └── plan_session_tests.blood 规划批量保存/只读刷新、真实落盘重开、部分失败/I/O 失败与幂等重试测试
├── dll/
│   ├── main.blood              核心 DLL 入口与 C 宿主适配
│   └── package.blood           核心 DLL 包与 FFI 符号声明
├── native/
│   ├── main.blood              桌面 EXE 入口
│   ├── package.blood           宿主包、Windows 元数据与链接配置
│   ├── webview_host.c          极薄 C WebView2 宿主与无覆盖改名原语
│   ├── webview_host.h          C ABI 与请求/正文上限
│   ├── ai_bridge.c             AI 配置凭据、URL 校验、WinHTTP 工作线程与流式回传
│   └── ai_bridge.h             AI 桥视图、上限与宿主入口
├── ui/
│   ├── main.tsx                会话状态、编辑对话框、11 个顶层中文 tab 切换与档案库列表/详情（挂载各仪表盘带与规划页）
│   ├── planFormat.ts / planModel.ts / planReview.ts  规划正文纯格式（与 Blood 同构）、层级/状态/关联纯模型与 AI 审阅/批次重试状态机（纯函数）
│   ├── planView.tsx / planViewModel.ts / planReviewPanel.tsx  规划管理离线视图、单条规划编辑器、视图门禁纯函数与 AI 规划审阅/确认/结果面板
│   ├── AppHeader.tsx / shellNav.tsx  三分组本地导航（键盘支持）与模糊匹配、版本列表工具
│   ├── CommandPalette.tsx      Ctrl+K 本地命令面板（页面/操作/全版本记录）
│   ├── ThemePicker.tsx         26 套深浅主题色板、预览与 localStorage 选择
│   ├── today*.tsx / todayModel.ts  今日行动中心（重点与下一步、一句话记经历、近期推进、长期提醒）、24h 版本活动环、周视图、重点与缘由、待处理等及纯模型
│   ├── achievements.tsx        经历成果仪表盘、证据核对卡片与成果编辑（复用 choose/save）
│   ├── jobMatchModel.ts / jobMatchViews.tsx  岗位 JD 纯模型（格式/本地拆解/透明命中词匹配与三态派生）与求职页岗位匹配工作台
│   ├── resumeModel.ts / resumeWorkbench.tsx / resumePreviewPanel.tsx  简历草稿纯模型、定制草稿工作台与对外预览确认导出面板
│   ├── archiveViews.tsx / archive*.tsx / archiveModel.ts  全部/经历/人物/判断仪表盘带及模糊时间/关系模型
│   ├── workViews.tsx / workView*.tsx / workViewModel.ts   项目/求职/目标/决策仪表盘带及纯派生模型
│   ├── bridge.ts               强类型桥协议（choose/save/plan_save/refresh 与 AI 方法）与选档不确定态保护
│   ├── index.html / build.mjs  收紧 CSP 的本地页面入口与仅操作 ui/dist 的前端构建脚本
│   ├── pulse/                  上游迁移的 chrome、marks、HaloDial、ArchiveMarks 展示组件及基础样式
│   └── style.css               本地样式与 26 套主题 × 深/浅共 52 组色板变量
├── scripts/
│   ├── build.ps1               PowerShell 7 构建与发布脚本（需 Node、LLVM、Blood）
│   ├── verify-bridge.ps1       长期桥回归入口（不修改 dist）
│   └── bridge-harness/         桥回归夹具与模拟核心源（不进入发布）
└── dist/                       生成的可运行发布目录，需整体复制
    ├── MyLifeOS.exe
    ├── webview_core.dll
    ├── 档案格式.md
    ├── manifest.json
    └── ui/dist/{index.html,style.css,app.js}

MyLifeData/                     新建加密库示例，不在软件仓库内
├── vault.mlv                   密钥封装及初始对象清单
└── <64 位小写十六进制 ID>.enc   每份说明、记录版本或附件各一个对象

MyLifeDataPlain/                旧版明文或独立恢复后的目录示例
├── 档案格式.md                  可脱离软件阅读的说明
├── 0123456789abcdef.1.md       一段经历的原始版本
├── 0123456789abcdef.2.md       同一经历的修订版本
├── fedcba9876543210.1.md       引用了第一版经历的判断
└── 附件/                       可选，由使用者管理，以相对路径引用
```

软件仓库只保留程序、文档、通用模板和虚构样例。依赖和构建结果可以重建。真实路径、原文、私人配置、简历、访谈稿、附件和备份不得进入软件仓库、构建包、开发日志、测试报告或 Git 历史。不得通过链接把私人目录挂到项目中。

## 2. 当前实现与调用边界

采用单机桌面应用：**纯 Blood 业务核心 + 极薄 C WebView2 桌面宿主 + 保留现有 React/Pulse 界面**。运行时由 WebView2 通过本地虚拟域名加载构建后的界面资源。基础读写和检索无需 Node 服务、云账户、AI 或外部数据库。迁移方案与验收记录见 [Blood 迁移实施方案](BLOOD_MIGRATION.md)；当前发布形态为 `MyLifeOS.exe` 与同目录的 `webview_core.dll` 一起分发。

| 层次 | 负责什么 | 边界 |
| --- | --- | --- |
| 界面 [ui/main.tsx](ui/main.tsx)、[ui/bridge.ts](ui/bridge.ts) 及 ui/ 下视图组件 | 11 个顶层中文视图（10 个迁移仪表盘带所在视图 + 本地规划视图）、列表详情、编辑与历史查看、Ctrl+K 本地查找、26 套深浅主题；桥请求类型、超时与选档不确定态保护 | 只读当前快照做展示与纯函数派生，不联网、不拼接文件路径或写盘；主题等界面偏好仅存 localStorage；选档不确定时阻止旧页面保存 |
| 桌面宿主 [native/webview_host.c](native/webview_host.c)、[native/main.blood](native/main.blood) | WebView2 初始化与本地资源映射、系统目录/确认/另存文件对话框（`mylifeos_host_save_file`）、请求边界校验（含 `resume_preview`、`export_resume`、`plan_save`、`refresh` 参数）、响应 UTF-16 转换与投递、失败兜底；从 EXE 同目录加载核心 DLL | 不写业务规则；不信任页面传入路径；`plan_save` 在 C 侧校验 `batch_id`/`item_id`/`uid` 字符集、固定字段集合与类型、1–64 条与关联数量/字符串上限、正文上限 64 KiB；`plan_save` trap 或无响应回包返回「无法确认规划批次保存结果」不确定错误而非普通失败；另存对话框只在本人确认导出后弹出，宿主不自行写导出文件；禁用 DevTools、外部导航、新窗口、通用自动填充与密码保存；缺失 Runtime 显示中文错误与微软官方链接 |
| AI 原生桥 [native/ai_bridge.c](native/ai_bridge.c)、[native/ai_bridge.h](native/ai_bridge.h) | 仅由 C 宿主拦截 `ai_config`、`ai_configure`、`ai_chat`、`ai_cancel`；单条 Windows 通用凭据原子保存地址、模型与密钥；WinHTTP 工作线程执行 OpenAI 兼容请求，分块回传原始响应体 Base64，支持取消、超时、并发与关窗清理 | 不经过 Blood 核心、不改档案格式；网页仍不能直接联网；只允许 https 或 http 回环地址，拒绝重定向、URL 凭据、查询/片段、头注入与非法参数；密钥不回传、不记录、不进入错误文本；未确认、配置不匹配或切换地址未重填密钥时不发起请求 |
| 会话编排 [app/session.blood](app/session.blood)、[dll/main.blood](dll/main.blood) | 选档/保存编排、快照 JSON、会话提交与失败恢复、`Session.save_plan` 规划批次预检与幂等逐项写入、`Session.refresh` 只读重读、`Session.resume_preview` / `Session.export_resume` 复核与导出编排（`ExportDialog` 服务）、C 宿主适配 | 仅成功投递快照后提交选档会话；取消、失败或 trap 保留原会话；写前记录数量上限 10000；规划批次预检失败零文件写入，执行期部分失败逐项如实返回且已写文件不删除；`refresh` 不改盘；简历导出只在重新复核通过且与预览一致、路径校验通过后用无覆盖发布写出，不写档案记录文件 |
| 档案核心 [core/archive.blood](core/archive.blood)、[plan.blood](core/plan.blood)、[main.blood](main.blood) | `Archive` 载入/保存/检索、`Archive.save_new_uid`（规划批次显式 16 位十六进制 `uid` 版本 1 写入）、`Record` 解析校验、规划正文与上级关系写入侧校验、路径隔离、版本/关联/复核与无覆盖原子发布 | 持有格式与写入不变量；不依赖界面、WebView2 或 AI；规划格式校验只在 `save`/`save_new_uid` 写入路径执行，不阻塞 `open`/`reload` 读取旧文件；Blood 包仅声明 `.Fs/.Clock/.Random` |
| 私人档案 [MLV1](加密档案格式.md) 与[第 1 版记录](档案格式.md) | 说明、Markdown 各版本及附件以独立密文对象保存，保留明文旧库兼容性 | 界面快照、统计结果及未来的索引都应能从解锁后的档案重建 |

**密钥与迁移。** 每库随机生成主密钥，分别用 Argon2id 派生的口令密钥和独立随机恢复密钥封装。AES-256-GCM 保护对象内容及原始路径。解密后复算对象标识并核对初始清单，认证失败拒绝打开。迁移在独立空目录写入对象，最后发布库头，重新解锁核验。后续修订追加新对象，初始清单不更新，无法检测整库回滚或追加对象被删除。长期保存须另做多时间点备份。

**打开与切换。** 先校验用户选择的路径和实际解析路径，拒绝相同目录、双向嵌套、指回软件目录的联接点或符号链接，以及 Git 仓库内的档案目录。新建加密库须选择空目录并设置密码。非空目录需通过格式和引用校验。选档先构造候选会话与快照，仅在快照成功投递到页面后才提交；取消或打开失败保留原会话，不回退到软件目录。若页面侧选档超时、响应不确定或收到迟到响应，保存会被阻止，直到重新成功选档。

**读取与检索。** 当前会话把选中档案的全部记录版本送到本机界面内存。常规列表按每条记录的最新版展示，历史查看和证据链接可以定位旧版。应用只展示附件引用，不自动打开附件。将来如需按需加载，只改变读取方式，保留文件语义。响应大小不设人为 64 MiB 上限，仅受 Windows UTF-16 转换 API 有符号 int 范围与可用内存限制。

**写入与修订。** 保存前重新校验目录、重读档案，检查修订依据仍为同类型的最新版本，并在写盘前拒绝超过 10000 个记录版本的档案。写完同目录唯一临时文件并落盘后，通过无覆盖 Win32 原子改名发布，目标已存在时拒绝覆盖。遇到路径失效、格式异常、引用缺失或版本冲突时停止写入并提示用户。修订只追加新版本。请求 JSON 上限 16 MiB、单条正文上限 8 MiB、关联最多 256 条；投递失败或 trap 时保存返回结果不确定提示。

**规划批次保存与只读刷新（会话层）。** `Session.save_plan(batch_id, items, confirmed)` 先要求 `confirmed == true` 并对整批做静态预检（批次号、`item_id`/`uid` 合法且不重复、1–64 条、`state` 为空、规划目标/规划项目/里程碑/行动正文格式、`when` 单行长度、`links` 精确键格式且不重复非自身、`- 上级` 已列入 `links`、批次内引用顺序为父先于子）；任一预检失败返回 `Err`，`s.book` 与磁盘完全不变。通过后先 `reload` 一次保证内存快照反映当前磁盘，再按顺序逐项调用 `Archive.save_new_uid` 写 `<uid>.1.md`：已存在同 `uid` 第 1 版且类型/时间/状态/LF 正文与 `links` 顺序逐一一致（`plan_links_same` 按下标比较，前端核对同样比较顺序）时直接复用并返回 `reused: true` 和真实 `key`，内容不一致则该项 `ok: false` 不覆盖；单项失败捕获为 `PlanItemOutcome` 而不中断循环，后续 `links` 引用本批失败 `uid` 的条目跳过并记依赖未写入，独立项继续保存。所有返回路径都把 `book` 放回 `s.book`（循环内只用 `try ... Result` 捕获、不用提前返回的 `?`），最后返回含完整快照与各条真实精确键的 `PlanSaveOutcome`。`Session.refresh` 只做 `book.reload()`（复核路径与目录 `root_id`）并返回 `Snapshot`，不写任何文件。规划条目不使用 `Record.state`（保持非判断 `state == ""`），状态、进度、条件与结果全部在带固定首行标记的正文里；第 1 版档案说明首行不变，无标记的普通目标/项目正文照旧读写。
**规划批次前端核对、统一行动草稿与只读刷新防迟到（界面层）。** `main.tsx` `planBatchSave` 在 `applySnapshot(result.snapshot)` 前调用 `validatePlanBatchOutcomeMatch` 核对 `batch_id`、逐项 `item_id` 数量/唯一性/提交集合、失败项空 `key`、成功 `key` 在 `snapshot.records` 且满足 `key === uid.version` 与 `uid/kind/when/state`/LF `body`/`links` 顺序逐项匹配；不符直接返回 `{error, uncertain:true}`，不加载不一致快照。`executePlanBatchAttempt` 做同样核对，任何异常响应一律经 `applyBatchUncertain` 标 `unknown`（既有 `saved` 项不降级），绝不误报 `saved` 或返回新 `savedKeys`。只读刷新 `refreshArchive` 用 `refreshingRef` 防重入、`savingRef`/`choosingRef` 前置拦截，返回时经 `shouldApplyRefreshSnapshot` 比对 `archiveToken` 与 `dataVersionRef`（所有界面快照统一经 `applySnapshot` 递增）及当前写入/选档状态，不满足则丢弃快照返回 `{error}`。快捷路径与审阅草稿统一：`focus/next` 与 action 行经 `syncReviewActionDraft` 和 `changePlanReviewItem` 双向同步，`isQuickPlanPathLocked` 在保存中、确认页或已提交批次后锁定快捷写入（含 `adopt` 守卫与顶部「返回修改」守卫）；首次提交用 `batchOriginRef` 冻结来源精确键，只有行动确认 `saved`（响应核对通过或只读核对确认）才由 `maybeClearComposerForSavedAction` 调一次 `onSaved` 按原规则清空今日 composer，失败草稿与冻结来源保留。`retryPlanEdited` 先用 `syncProgressWithReviewModes` 移除非 `saved` 且非 `mode="new"` 的进度项，零待写（`hasPendingNewReviewItems` 为 false）直接收尾不写盘，否则用 `buildRetryReviewBatchItems` 生成仅含未保存新建项的载荷并回到 `confirm` 页重新勾选确认；`PlanReviewPanel`（`batchAttempted` 属性）在视图层同样过滤跟踪项并补齐改回新建的待写计数，`closeDialog` 只在非保存/非 unknown 且未写草稿已确认放弃（或无未写草稿）时关闭并返回布尔值供跳转前判断。

**桥与信任边界。** 页面运行在 `https://app.mylifeos.local` 的本地虚拟主机映射下（`DENY_CORS`），CSP 禁止外部连接、内联脚本与表单提交。宿主仅接受该 origin 的消息，校验 UTF-8、NUL、字段类型与长度上限，拒绝重入和重复响应；档案校验与写盘由 Blood 核心负责。档案与简历操作使用 `choose`、`save`、`plan_save`、`refresh`、`resume_preview`、`export_resume`，页面不能指定任意文件路径。`plan_save` 参数固定为 `{batch_id, confirmed, items}`（与 C/Blood 双重字段数与类型校验），成功处理（含部分条目失败）返回 `{ok:true, data:{batch_id, snapshot, items:[{item_id, ok, reused, key, error}]}}`；`confirmed` 非真或预检失败返回 `{ok:false}` 且确定未写任何文件；C 宿主无响应兜底或 TS 桥 120 秒超时、返回格式异常返回 `uncertain` 不确定错误，前端不得盲目改写重发，只能用原条目 `uid` 与原内容重试未完成项或先 `refresh`（只读 `{}` 参数）核对快照。`chooseUncertain` 未解除时 `planSave` 与 `refresh` 同样在本地拒绝、不发宿主消息。AI 配置和对话由下述原生 AI 桥单独处理。

**v0.2 经历成果首个迭代的桥边界。** 前端仍只调用 `choose` 与 `save`，`SaveValues` 五字段与 C 宿主消息校验完全不变。成果复用 `kind = "项目"` 保存：仅当正文首行完整等于 `【MyLifeOS 成果整理 v1】` 时识别为成果候选；`Archive.save` 写入侧严格校验四个固定字段行并拒写非法格式，`Archive.open`/`reload` 不因旧库中碰巧同名首行但格式不符的项目而阻塞（原文作为普通项目可读，成果视图标 `格式无效` 且 `ready=false`），首行带额外文字的旧项目仍按普通 `项目` 处理。数字与量化依据以当前有效原文为准，按数值与单位类别核对，量化依据中的原文外数字同样阻断已核对，但原文明确记载的比例结果（如效率提升 30%）不因缺少小时数据被误拦。`Snapshot.achievements` 由 Blood `build_achievements` 在生成快照时计算（含 `links` 原样保留、`evidence` 精确版本状态、`draft`、`status`、`ready`、`questions`）；仅成果记录的 `SnapshotRecord.review` 使用成果证据待复核判定，`Archive.needs_review` 与普通判断语义保持不变。

**v0.2 今日行动中心的桥边界（含规划归档兼容更新）。** 今日页行动中心仍只通过 `save` 读写单条行动，`SaveValues` 五字段不变，不新增后台或 `localStorage` 私人数据。行动复用 `kind = "项目"` 保存：当前端严格解析到正文首行完整等于 `【MyLifeOS 今日行动 v1】`、其后恰好 `- 重点：`、`- 下一步：`、`- 状态：`、`- 回看：` 四行且状态为「进行中」「已完成」或「已归档」时识别为行动；`Archive.save` 写入侧同样校验这 5 行格式、非空重点/下一步与三种状态值（各字段上限 4096 字节），非法返回 `ArchiveError.Invalid` 拒写，但不触发成果格式校验，也不进入 `build_achievements` 或今日待处理列表。今日 `buildActionItems` 只把「进行中」「已完成」放入今日进行中/已完成列表，`ACTION_STATUSES` 下拉仍为两项；「已归档」行动保留在档案与规划页中可恢复。其他类型、标记不在首行、缺行/多行或状态不明确的原文不识别为行动；打开与重载旧档不因该标记格式不符而阻塞。状态只由本人明确选择、不按日期或正文猜完成；未完成行动由快照最新版中所有有效的「进行中」记录跨日保留（规划页「已归档」除外）。修订以当前精确 key 作为 `save` 的 `previous` 追加新版本并保留原记录已有的 `when`，旧版仍保留在全部记录中；继续下一步创建新记录时不让 `when` 继承旧日期。依据写入原有 `links` 精确版本，依据有新版时不自动替换。首页「一句话记经历」直接以 `kind = "经历"`、仅正文调用同一 `save`。`main.tsx` 的 `saveToday` 维护保存中计数与档案令牌：保存中禁用切换档案、选档中拒绝保存，迟到响应不写回新档案；提交失败保留输入，成功后用返回快照更新界面。近期推进与长期提醒只在 `todayModel.ts` 中按 `created` 的本地保存日期派生并明确标注口径，不把保存时间当业务结论。
**规划条目非污染与纯模型边界。** `ui/planFormat.ts`（与 Blood `core/plan.blood` 同构的固定首行正文格式/解析，无 UI 运行时依赖）与 `ui/planModel.ts`（分类、上下级树、精确旧版提示、表单校验、生命周期转换与筛选搜索）均为纯函数；`ui/planReview.ts` 负责 AI 审阅草稿、批次载荷与部分失败/不确定/重试状态机，不直接写盘。隔离口径：① 规划目标（`目标` + `【MyLifeOS 规划目标 v1】`）、规划项目与里程碑（`项目` + 各自标记）、行动（`项目` + `今日行动` 标记，含已归档）及成果整理严格区分，经历/人物/求职/判断/决策与成果整理不进入规划条目列表；② `isStructuredContinuationRecord` 排除规划目标/项目/里程碑标记与全部合法行动，不进入今日「最近记录续做」或 AI 输入；③ `buildRecentProgress` 排除行动、规划项目与里程碑，保留普通项目与求职；④ `buildStaleReminders` 仅对无规划标记的普通目标与「进行中」行动提醒，结构化规划目标与已归档行动不触发；⑤ `headingOf`/`recordTitle`/`titleOf` 展示规划 `- 标题` 而非格式头，搜索（`matchesQuery`/`recordMatchScore`/`planMatchesFilter`）只匹配标题、状态、说明、达成条件、结果与时间安排等语义字段（格式损坏时回退原文便于修复）；⑥ `searchLatest`/`isInLibraryFilter` 在「项目」分类及 `ProjectsView` 看板/计数/版本轨迹中排除里程碑（里程碑在规划页与「全部档案」按真实标题出现），旧普通目标与旧普通项目在规划页状态分桶标「普通」（`progress` 为 `null`，不虚构百分比）。规划条目的上下级除行动按关联规则外取正文 `- 上级` 精确键，祖先与下级统计按最新版 uid 聚合但保留并标注精确旧链接与 `stale`，遍历带 `visited` 环保护；重开仅由快照 `records`/`latest` 重建 `PlanIndex` 即可恢复管理与追溯。链接顺序保护：行动结构上级取 `links` 中父类型链接顺序规则，因此通用 `Editor` 与今日 `ActionDialog` 提交勾选链接统一经 `mergeSelectedLinksPreserveOrder`（保留原有已选相对顺序、新勾选追加在后），不再用 DOM/排序后顺序覆盖原链接；TS `reconcileBatchWithSnapshot` 的 `sameLinkOrder` 与 Blood `plan_links_same` 均逐位比较 `links` 顺序。确认页通过 `effectiveParentKeyForBatchItem`（档案已有 + 批内 `<uid>.1` 合成视图）按重开同一 `structuralParentKeyOf` 规则计算行动实际结构上级并与 `chainParentKeyForReviewSlot` 对比，识别并提示手工参考被推断为上级；`PlanEditorDialog` 同样实时预览重开后上级并提示参考推断。规划模型与 UI/门禁/审阅面板自测 `ui/planSelfTest.mjs`、`ui/planUiSelfTest.mjs` 已接入 `scripts/ci.ps1` 的 `self-tests` 阶段。

**v0.2.3 岗位 JD 匹配边界。** 岗位 JD 复用 `kind = "求职"` 与既有 `choose`/`save` 桥（不新增后台、依赖或 `localStorage` 私人数据，也不迁移第 1 版档案格式）：仅当正文首行完整等于 `【MyLifeOS 岗位JD v1】` 时识别为岗位 JD 候选；`Archive.save` 写入侧调用 `validate_job_jd_body` 校验岗位名称、1–64 条要求与可选「- 核对：序号|已确认或待核实|精确版本编号列表」行，并要求核对编号属于 `links` 且指向经历原文或成果整理记录（非法时返回 `ArchiveError.Invalid` 拒写、不写文件）。`Archive.open`/`reload` 不因旧库中碰巧同首行但格式不符的求职记录阻塞打开。本地拆解（`decomposeJdText`）与候选匹配（`matchJobRequirements`）只在前端纯模型中基于当前快照做确定性规则派生：拆解剥离栏目标题与列表编号、可人工增删改；匹配按中文二元词与英文词重叠给出可解释「命中词」并优先排列当前可用依据，不生成总分或匹配百分比，也不按关键词猜测结果。要求状态由持久化的「核对」行与 `resolveLinkedEvidence` 实时计算：只有本人确认且所有关联依据均为当前有效的经历原文或「已核对」成果时才是「已支持」；有不可用依据或未确认时为「待核实」；无关联依据为「缺少证据」（界面明示不代表不具备能力）。旧链接保留并支持回看新旧原文后手工改引，改引或修改要求后重置本人确认，必须经 `saveToday` 显式保存为新版本才写入档案。

**v0.2.3 简历工作台、内外分离与导出授权边界。** 简历草稿复用 `kind = "求职"` 与既有 `choose`/`save`（首行 `【MyLifeOS 简历草稿 v1】`，格式与拒写约束见[档案格式](档案格式.md)），可保存/重开/修订追加版本；初稿仅从「已核对」成果的本人填写行动与结果生成并保留经历链接，未获支持的要求留空待本人填写，不把岗位要求冒充为既有成果。前端桥在原有 `choose`/`save` 之外新增两个本地方法（方法名均不超过 15 字节，C 宿主 `validate_request` 与 DLL `parse_request` 双层严格校验字段数、类型、布尔值与长度上限）：`resume_preview`（params 仅含 `draft` 四字段对象，每个 item 含 `requirement/text/note/confirmed/links` 五字段且 `confirmed` 必须为布尔值）与 `export_resume`（另含 `expected_text` 与布尔 `confirmed`）；选档不确定时前端桥阻止二者发送。核心复核 `preview_resume(records, draft, extra_paths)` 是导出与预览的唯一来源：条目只有在 `confirmed=true`、所引依据全部为当前有效经历原文（`resolve_evidence` 可用）或当前最新「已核对」成果（`analyze_achievement` `ready` 且非旧版）时具备有效依据；条目中数字与效率/工时表述经 `check_claim_numbers`（复用成果引擎的 `extract_numbers`、单位类别与工时口径）对照当前有效原文核验；`scan_resume_privacy` 拦截档案「人物」名称（首行去括号/冒号前缀）、常见私人备注字样、`【MyLifeOS` 标记、精确版本编号或关联 uid、反斜杠/盘符/相对/附件路径及档案/软件目录字符串。导出文本 `export_text` 只由标题和通过的条目以 `- ` 列表拼接并以换行结尾（UTF-8 无 BOM），其他条目连同原因仅在前端内部核对区展示。`Session.export_resume` 依次校验：`confirmed == true` → 当前会话重算 `preview_resume` 满足 `ready` → `preview.export_text == expected_text`（防预览后修改 TOCTOU）→ 调 `ExportDialog.choose_save_path("简历.md")`（固定中性默认名，不取未经预览隐私核对的内部 `target_title`；由原生 `mylifeos_host_save_file` 弹出 `IFileSaveDialog`，取消返回 `cancelled` 且零落盘）→ `validate_export_target`（绝对路径、`.md`/`.txt`、拒绝 `档案格式.md`/记录编号文件名/系统保留设备名、父目录存在且解析后与 `app_root` 不重叠）→ `core.publish`（`PublishNoReplace` 临时文件写盘后无覆盖改名，清理失败临时文件）。冲突、路径越界或写失败返回明确错误，不覆盖已有文件、不修改会话档案。隐私自动识别基于规则而非语义理解，不保证识别人工未登记的自然人姓名或电话，故 UI 强制展示实际预览并要求本人单独勾选隐私确认后才能点击导出（确认状态在草稿变动、重新预览或导出后自动失效）。`host.lib` 导出清单在 `scripts/build.ps1` 与 `scripts/verify-bridge.ps1` 同步加入 `mylifeos_host_save_file`；桥回归在 `core_rollback_test.c` 中以桩模拟另存对话框并用真实核心 DLL 验证预览、隐私隔离、确认/不一致/取消/重复导出拒绝与字节一致落盘。

**v0.3.0 原生 AI 桥边界。** 新增的 `ai_config`、`ai_configure`、`ai_chat`、`ai_cancel` 只由 C 宿主拦截并复用现有 `JsonCursor` 严格校验顶层与参数字段（拒绝缺字段、重复字段、额外字段、错误类型与越界长度），不进入 Blood 核心，既有档案桥契约、WebView2 本地虚拟域名映射与 CSP 均保持不变，页面仍不能直接联网。配置以一条 Windows 通用凭据（`MyLifeOS.AI`）保存规范化后的 `baseUrl`、`model` 与密钥，单次 `CredReadW` 得到完整快照、单次 `CredWriteW` 整体替换并校验总大小不超过 `CRED_MAX_CREDENTIAL_BLOB_SIZE`；`ai_config` 与 `ai_configure` 只返回 `{baseUrl,model,hasKey}`，密钥永不回传、不写日志、不拼入错误文本，读出的快照损坏时按未配置处理。`apiKey: null` 仅在同一规范化地址下保留已有密钥，地址变化必须重填非空密钥或显式传空串清除；清空地址与模型时同时删除凭据；请求在启动时从同一次读到的快照核对地址与模型并取密钥，切换地址与密钥在同一凭据中原子替换，不会把旧密钥带给新端点。服务地址仅接受 https 或 http 回环地址（`127.0.0.1`、`localhost`、`[::1]`），规范化时小写 scheme/host、去尾斜线，拒绝 URL 凭据、查询、片段、控制字符、空白、反斜杠、点段与非法百分号编码；`ai_chat` 还要求 `confirmed` 为 `true`、当前配置精确匹配、UTF-8 提示词不超过 16 KiB，POST 到 `baseUrl + /chat/completions`，请求体仅含 `model`、`stream:true`、`messages:[{role:"user",content:prompt}]`。网络请求在 WinHTTP 工作线程执行，主线程只做参数校验、快照读取与线程启动；禁用重定向，只接受 2xx 状态，不把服务端错误正文返回页面；成功响应体按读取到的原始字节块独立做标准 Base64，经 `{id,chunk}` 非终态消息投递，结束后发 `{id,ok:true,data:true}`，单请求原始响应累计不超过 1 MiB，最多同时进行 4 个请求，并设置请求总时限与 WinHTTP 超时。`ai_cancel {requestId}` 立即返回 `data:true`，移除活动请求并关闭对应 WinHTTP 请求句柄以中断阻塞中的发送/接收/读取，后续排队或迟到消息全部丢弃；关窗时取消全部活动请求、等待工作线程退出并清理已排队事件后再销毁窗口。`scripts/verify-ai-bridge.ps1` 以隔离的测试凭据名、本地模拟服务与真实构建产物验证 URL 与参数校验、单凭据原子替换、流式字节与 SSE/JSON 参考解析、重定向/HTTP 错误/超限/超时/取消/并发/关窗，以及跨进程配置与密钥持久化；测试不读取或改写真实用户凭据。

**Pulse 视图与上游 UI 映射。** 下表为当前落地的展示层对应关系（来源相对上游 `Observability/src`）。迁移仪表盘仍是同一快照的不同读法；本地规划管理视图只在本人明确确认后通过 `save`/`plan_save` 向档案服务追加不可变版本，不产生后台状态。

| 本地视图 | 实现文件 | 上游 UI 来源 | 本地数据口径 |
| --- | --- | --- | --- |
| 今日 | `ui/today.tsx`、`todayActions.tsx`、`todayModel.ts`、`todayCharts.tsx` | `app/today`（page/sections/ontask/call/week）、`app/work/WeekRing.tsx`、`app/atlas` 标记 | 今日行动读取严格标记的最新版行动，状态只取本人填写的「进行中/已完成」；一句话记经历直接写入一条 `经历`；时间轴按 `created` 本地时刻统计全版本；`pickedDay=null` 时跟随本地今天（跨午夜自动切日清小时），手动选历史日固定，可回今天；重点/缘由取目标与决策正文和精确 `links`；待处理取判断 `review`/`待确认` 与未通过核对的成果；近期推进按本地保存日取近 14 天的普通项目与求职（排除行动、规划项目与里程碑）；长期提醒按本地保存日提示满 14 天的普通目标与满 7 天的进行中行动/承诺（规划目标在规划页管理），仅解释保存间隔 |
| 成果 | `ui/achievements.tsx`（聚合函数在 `todayModel.ts`） | `app/hillclimb`、`app/atlas/atlasMarks.tsx`、`app/skills` 标记 | 只读 `Snapshot.achievements` 与 `EvidenceItem`；能力按原文合并空白归组，矩阵为「能力表述 × status」，核对/缺口直接用 Blood 的 `ready/status/questions` |
| 全部 | `ArchiveViews`（`ui/archiveAll.tsx` 面板） | `app/corpus`、`app/review`、`app/atlas` 标记 | 构成按最新版 `rows` 计；模糊 `when` 不强压到单月 |
| 经历 | `ArchiveViews`（`ui/archiveLife.tsx` 面板） | `app/life`、`app/synapse`、`app/corpus`、`app/review` 标记 | 时间轴按 `when` 解析精度分 5 类（精确日月/年份约算/区间/时期原话/未填），相对年份按本版 `created` 折算并标约；成果引用区分精确当前版与其他版本 |
| 人物 | `ArchiveViews`（`ui/archivePeople.tsx` 面板） | `app/memory/graph`、`components/wiki/KnowledgeGraph.tsx` | 只用双向显式 `links` 建图，不从正文猜人物；标签碰撞避让、焦点邻域与共同经历均指向精确版本 |
| 判断 | `ArchiveViews`（模型在 `ui/archiveModel.ts` 的 `JUDGMENT_LANES`/`judgmentProfile`） | `app/review`（`ReviewViews.tsx` 的 `ageParts` 及复核队列思路） | 已撤回单列；未撤回时 `review` 归「依据有新版」；无新版但含撤回/缺失/无效引用或缺经历依据归「引用需检查」；其余按 `待确认`/`已确认`/其他状态分栏；年龄桶用 `created` |
| 规划 | `PlanPage` / `PlanEditorDialog`（`ui/planView.tsx`、`planViewModel.ts`、`planModel.ts`、`planReview.ts`） | 本地实现（复用 Pulse `PageHeader`/`TabBar`/`Section`/`SectionHead`/`Capsule`） | 独立离线规划管理：四类精确首行标记与普通目标/项目严格区分（里程碑不是普通项目）；状态 4 桶互斥（普通/进行中/已完成/已归档）与语义搜索；上下级按精确 `- 上级`/`links` 版本键聚合 uid 并标注 `stale` 与最新键，手填进度与下级最新状态计数分开展示；新建走固定 `uid` 的 `plan_save` 幂等写入，修订走带精确 `previous` 的 `save`；完成/重开/归档/恢复均追加新版本；内嵌 `<AiPlanner>` 审阅面板逐项选用/关联已有/跳过并二次确认后批量写入 || 项目 | `WorkViews`（`ui/workViewProjects.tsx`） | `app/work`（page/WorkBoardView/WeekRing/NowView） | 看板按关联类型（成果/经历/其他/无关联）或版本修订与被引次数分组，不推测项目阶段；活动环按 `created` 本地日分 v1/修订；旧版引用逐条列出；列表、看板与项目计数排除里程碑标记记录 |
| 求职 | `WorkViews`（`ui/workViewJobs.tsx`）、`ui/jobMatchViews.tsx` 岗位匹配工作台与 `ui/resumeWorkbench.tsx` 简历工作台 | `app/work`、`app/prioritize`、`app/atlas` 标记 | 顶部岗位 JD 与要求匹配区（见上两节）提供进入简历工作台入口；简历工作台提供按岗位生成初稿、条目增删改排序、重开已存草稿、逐条回看精确版本原文、Blood 复核预览与隐私单独确认导出；下方原求职版本轨迹按 `created` 排列并原样展示 `when`；覆盖矩阵只看 `links` 指向的经历、已核对且非旧版成果、已确认判断、人物与旧版引用，不用关键词猜投递阶段 |
| 目标 | `WorkViews`（`ui/workViewGoals.tsx`） | `app/telos/_v7`（app/sections/charts）、`app/hillclimb` 标记 | 关系边为目标间显式 `links`（A→B 即 A 引用 B），BFS 分层处理循环与孤立目标；行动近况看目标 `links` 引用的项目/求职/决策版本 |
| 决策 | `WorkViews`（`ui/workViewDecisions.tsx`、`workViewShared.tsx`） | `app/prioritize`、`components/teams/DecisionCard.tsx`、`app/risk`、`app/atlas` 标记 | 依据构成统计所引判断 `state` 与经历有效性；对比台由本人选取决策并排对照，演变比较相邻版本的 `links` 增减，不自动评判选择优劣 |

**挂载、下钻与边界。** 顶栏 `AppHeader` 分「总览 / 档案 / 工作」三组承载 `SHELL_ITEMS` 的 11 个中文 tab id（不用 URL 路由）。其中「今日」「成果」和本地新增的「规划」由 `main.tsx` 分别直接渲染 `<Today>`、`<AchievementsPage>` 与 `<PlanPage>`；其余 8 个档案/工作 tab 由 `main.tsx` 的 `Library` 在统一 `PageHeader`/搜索/新记录及下方列表详情之上渲染 `ArchiveViews` 或 `WorkViews` 的仪表盘带；Views 组件签名固定为 `{filter, matches, rows, all, book, select, edit}`，`matches` 为当前搜索过滤后的最新版、`rows` 为全库最新版、`all` 按精确 key 索引全部版本。顶栏 `select(key)` 切到「全部」并在详情区打开该精确版本（含旧版并滚动聚焦）；`Library` 内部点选在所在 tab 内打开。表单预填 `links` 不会直接写盘，必须经原 `Editor` 与 `save` 校验保存。

**Ctrl+K 与主题存储。** `Ctrl+K`（或 `Cmd+K`；`dialog[open]` 打开时不拦截）开关 `CommandPalette`：页面与操作模糊匹配上限 8 条、版本记录匹配上限 8 条（最新版加权，旧版单独标识），空查询列全部 tab、固定操作与最近 5 条最新记录；焦点圈定在面板内，Esc 关闭后还原先前焦点。26 套主题数据在 `ThemePicker.tsx`，与 `style.css` 的 52 组 `html[data-theme][data-mode]` 变量一一对应；`applyChoice` 写 `localStorage["pulse-theme"]` 并派发自定义事件，偏好属于可丢弃的界面设置而非个人档案数据，存储不可用时回退当次页面状态。以上均为本地前端代码，不依赖上游后台、索引或外部服务。

## 3. 人生数据如何组织

一件事保留一份原始记录。不同用途通过引用组合信息，避免在多处复制同一段经历。记录编号标识同一件事，编号加版本标识某次原文。保存时间由程序记录，发生时间允许模糊或未知。

| 使用场景 | 当前记录类型与关系 | 后续可以生成的视图 |
| --- | --- | --- |
| 人生历程与个人档案 | 经历记录原话，可关联人物和项目 | 时间线、阶段回顾 |
| 工作与求职 | 项目记录成果，求职记录岗位和反馈，均可引用经历 | 岗位进展、可追溯的简历素材 |
| 能力与自我认知 | 判断必须关联至少一条经历，并记录本人的确认状态 | 能力证据和认知变化 |
| 社交关系 | 人物可用代称，具体互动单独记为经历 | 共同经历、承诺回顾 |
| 人生规划 | 目标记录方向，决策记录选择与当时理由 | 目标变化、决策复盘 |

例如，判断引用 `0123456789abcdef.1`。经历修订为 `.2` 后，原判断仍指向 `.1`。系统对直接依据有新版且尚未撤回的判断显示“待复核”。只有本人核对并修订判断，才改变其引用。“待复核”由版本关系计算，和“待确认、已确认、已撤回”分开。

## 4. 扩展规则

产品目标、开发顺序和需求取舍以[开发方向](VISION.md)为准。下列能力尚未实现。先沿用现有记录与档案服务，出现明确需求再拆分模块。不得因为增加一个视图，就要求使用者迁移原始档案。

| 计划能力 | 接入方式与约束 |
| --- | --- |
| 经历、能力与求职分析 | 已落地手工成果整理与精确版本证据核对（`core/evidence.blood`、`core/achievement.blood`）、本地岗位 JD 匹配（`core/jobmatch.blood`）与简历草稿核对导出（`core/resume.blood`）：每项结论能追溯到精确原文版本，缺失信息留空，无证据数字不生成，待复核/撤回/旧版内容不作有效依据，私人备注及第三人身份不自动混入对外文本；AI 访谈仍按需暂缓 |
| AI 访谈与通用模板 | 复用 LifeOS 的 Interview、TELOS 思路。通用指令与空模板归软件，个人回答和草稿归私人侧。AI 只提出建议，由本人预览确认后经档案服务保存 |
| 规划、关系与长期回顾 | **规划管理基础已落地**：本地离线目标→项目→里程碑→行动的新建/查阅/编辑/上级与参考关联/完成/重开/归档/恢复，精确版本链接与旧版提示，保留历史不删除；既有 `AiPlanner` 扩展支持逐项审阅/修改/关联已有/跳过建议并经写回确认后幂等批量写入真实精确版本键（桥 `plan_save` 预检零写、执行期逐项结果与 `reused` 复用、不确定态只读 `refresh` 或原 `uid` 重试核对）。关系回顾与承诺复盘视图仍在后续规划 |
| 检索索引和缓存 | 仅在实际检索性能需要时增加。按私人数据保护，可丢弃重建，不保存唯一原文或唯一关联 |

**授权分开处理。** 选定目录仅授权本地档案操作。向外部模型发送前，展示服务方和具体片段，取得本人确认。保存建议、导出文件与对外分享分别由本人决定。默认不上传整库、不抓取通讯录或邮件、不让 AI 绕过档案服务直接写盘。

**上游复用。** 优先评估 [LifeOS 已有组件](THIRD_PARTY_NOTICES.md)。提取时记录来源版本、依赖、改动和许可。保持档案格式独立，不引入对上游账户、后台进程或专有索引的必需依赖。

## 5. 升级、恢复与验收

软件更新、重装和卸载只处理软件侧文件。档案格式单独演进。遇到不兼容的格式先停止写入。迁移须在新目录中转换并校验，保留旧版原件。程序没有自动备份功能。

只用临时目录和虚构材料验收。修改某条边界时，应复测对应场景。

| 验收场景 | 通过条件 | 当前验证方式 |
| --- | --- | --- |
| 数据隔离 | 保存、检索独特的虚构标记后，软件目录中找不到它。新增日志、导出功能时也要检查其去向：导出目标位于软件目录或其子目录（含解析后重叠）时拒绝写出 | [档案测试](core/archive_tests.blood) 的便携复制与隐私断言、[简历会话测试](app/resume_session_tests.blood) 的软件目录拒绝导出与 [桥回归](scripts/verify-bridge.ps1)；独立发布目录离线验收另查 |
| 拒绝误写 | 同一目录、双向嵌套、Windows 联接点、失效路径均不能写入。取消选址或切换失败不丢失原会话 | `test_boundaries`、`test_windows_junction`、[会话测试](app/session_tests.blood) 与 [桥回归](scripts/verify-bridge.ps1) |
| 历史可追溯 | 旧版可读，过期修订无法覆盖新内容，直接依据变化会提示复核；成果来源修订后保留旧链接待复核且只能手工修订换版；岗位 JD 与简历草稿修订保留历史版本，旧精确链接在原文更新后仍保留待复核且只能手工改引、改后须重新核对 | `test_evidence_and_revisions`、[会话测试](app/session_tests.blood)、[成果测试](core/achievement_tests.blood)、[JD 测试](core/jobmatch_tests.blood) 与 [简历测试](core/resume_tests.blood)、[简历会话测试](app/resume_session_tests.blood) 的两组改一组与保存重开用例 |
| 脱离软件 | 移走软件副本并断网，分别用密码、恢复密钥还原档案，逐字节核对说明、全部版本和附件 | [独立恢复工具与虚构样本](tools/vault-recovery/README.md) 覆盖加密库，`test_portable_copy` 覆盖明文文件关系 |
| 迁移恢复 | 复制整个目录到新路径，用全新软件副本打开，逐项核对记录数、原文、历史、引用和附件 | `test_portable_copy` 覆盖档案层；独立发布副本离线修订与历史核对另做 |
| AI 授权与凭据隔离 | 未配置、配置不匹配或未明确确认时不发起请求；密钥不回传、不入正文或错误、不随地址切换沿用旧密钥；取消与关窗后不再投递迟到消息 | [AI 桥专项验证](scripts/verify-ai-bridge.ps1) 的隔离凭据单元测试、真实本机模拟服务与桌面产物端到端用例 |

涉及持久化格式、授权范围或模块职责的变更，应在同一批修改中更新本文、受影响的[格式说明](档案格式.md)及对应测试。[README](README.md) 保留使用入口，[开发方向](VISION.md) 维护产品路线。
