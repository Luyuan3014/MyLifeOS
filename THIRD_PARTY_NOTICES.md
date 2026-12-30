# 第三方来源与许可

## 构建依赖

Windows 桌面入口由纯 Blood 业务核心、C WebView2 宿主与系统 WebView2 Runtime 组成；构建使用 Blood 0.0.26、LLVM 工具链与 WebView2 SDK。前端使用 React、React DOM、Lucide、Tailwind CSS、esbuild，以及 Fontsource 提供的 Jura 与 Geist Mono 字体。源码仓库不分发这些依赖的安装目录或编译产物。便携分发 ZIP（`MyLifeOS-vX.Y.Z-windows-x64.zip`）在程序根目录保留本文件，并在 `licenses/` 内附带打包所涉及的第三方许可全文：React/React DOM/scheduler/Tailwind（MIT）、Lucide（ISC）、Jura 与 Geist Mono 字体（OFL-1.1）、Blood 运行时（`LICENSE`、`THIRD-PARTY-NOTICES.md`、`UNICODE-LICENSE.txt`）以及 WebView2 静态加载库（`LICENSE.txt`）。

## LifeOS · Pulse

MyLifeOS 是独立项目，未获上游背书。以下组件取自 Daniel Miessler 的
[LifeOS](https://github.com/danielmiessler/LifeOS)，固定版本
[`b0f3e2457e94c15e747c1f5bc0167ee46e916c66`](https://github.com/danielmiessler/LifeOS/tree/b0f3e2457e94c15e747c1f5bc0167ee46e916c66/LifeOS/install/LIFEOS/PULSE/Observability/src)。

下表路径均相对于上游 `Observability/src`（文件头注释里的 `src/` 前缀同义）；组合文件只列主要来源，完整清单见各文件头部注释。

| 本地组件 | 上游 Observability/src 中的来源 | 改动 |
| --- | --- | --- |
| ui/pulse/chrome.tsx | components/ui/chrome.tsx | 提取并扩展 PageShell/PageHeader/TabBar/Panel/StatTile/Gauge 等标记，TabBar 增加方向键与 roving tabindex，去掉 Ask 渲染、维度数据绑定与 Next.js 依赖 |
| ui/pulse/marks.tsx | app/today/marks.tsx、app/work/workPalette.ts | 提取 Section/SectionHead/Capsule/Dot/SegmentBar/Legend 与 tint，移除示例数据与上游埋点 |
| ui/pulse/HaloDial.tsx | app/risk/HaloDial.tsx | 保留 440 坐标环、刻度与中心读数，调整本地导入，副读数文字色改用主题 `--ink-3` |
| ui/pulse/halo.css、ui/style.css（基础样式与主题变量） | app/themes.css、app/globals.css（色板亦见 lib/themes.ts） | halo.css 保留基础样式、玻璃面板、文字阶梯与派生 token；style.css 补齐 26 套主题 × 深/浅共 52 组色板变量并让 Tailwind 映射语义色，不再只有 3 个深色主题 |
| ui/pulse/ArchiveMarks.tsx | app/atlas/atlasMarks.tsx、app/review/ReviewViews.tsx、components/EmptyStateGuide.tsx | 提取 HeatMatrix、BarRow、Donut、QuietState、Pager 等图形标记并适配本地 Section/Capsule，补可操作空态引导 |
| ui/AppHeader.tsx、ui/shellNav.tsx | components/AppHeader.tsx、components/nav/GroupNav.tsx、lib/palette/nav-manifest.ts、lib/palette/fuzzy.ts | 改为本地 3 分组 10 个中文 tab 导航与纯函数模糊匹配；路由换成内部状态，去掉置顶、Ask 与网络模块 |
| ui/CommandPalette.tsx | components/palette/CommandPalette.tsx、lib/palette/fuzzy.ts | 本地命令面板（页面/操作/全版本记录），去掉网络/wiki 通道、外部路由与持久化 frecency |
| ui/ThemePicker.tsx | lib/themes.ts、lib/theme-preview.ts、components/ThemePicker.tsx、components/theme/ThemeGallery.tsx、components/theme/ThemeCard.tsx | 26 套深浅主题色板、预览与选择，偏好写入 localStorage（键 `pulse-theme`），不读写档案 |
| ui/today.tsx、ui/todayModel.ts、ui/todayCharts.tsx | app/today/page.tsx、app/today/sections.tsx、app/today/ontask.tsx、app/today/call.tsx、app/today/week.tsx，app/work/WeekRing.tsx、app/atlas/atlasMarks.tsx，app/skills/SkillsViews.tsx、app/skills/skillsData.ts，app/prioritize/PrioritizeViews.tsx | 移植响应式卡片布局、24 小时表盘、周视图、重点与缘由和需处理事项。使用本地快照、保存时间与引用关系，去除接口请求与示例数据标记 |
| ui/achievements.tsx（新增仪表盘可视化部分） | app/hillclimb/HillClimbViews.tsx、app/atlas/atlasMarks.tsx、app/skills/SkillsViews.tsx | 仅能力分布、证据完整度与缺口、成果矩阵的热力矩阵/环形/条形行与下钻外观来自上游；成果格式、核对、编辑器与证据卡由本项目实现 |
| ui/archiveAll.tsx、ui/archiveLife.tsx | app/corpus/page.tsx、app/corpus/CorpusViews.tsx、app/review/ReviewViews.tsx、app/review/page.tsx、app/life/LifeViews.tsx、app/synapse/SynapseViews.tsx、app/atlas/atlasMarks.tsx | 「全部」「经历」仪表盘：全库构成/跨度与按 `when` 精度分级的时间轴、成果引用卡片；去接口读取与虚构字段，`when` 不强压为精确日期 |
| ui/archivePeople.tsx | app/memory/graph/StaticConstellation.tsx、app/memory/graph/page.tsx、app/memory/graph/LivePanels.tsx、components/wiki/KnowledgeGraph.tsx，随机种子函数亦见 components/cloud/cloud-core.ts（`cloud-model.ts` 仅转引该文件，未直接改自 `cloud-model.ts`） | 「人物」星图布局、焦点高亮、详情侧栏与连接列表；边只来自显式 `links`，不从正文识别人物 |
| ui/archiveModel.ts | app/review/ReviewViews.tsx（`ageParts`、`columnHeight` 对应项）、app/corpus/CorpusViews.tsx（`recencyPos`、`recencyLanes`）、app/memory/graph/StaticConstellation.tsx（防重叠标签放置思路）、components/cloud/cloud-core.ts（`mulberry32`、`hashStr`） | 纯派生模型与复核/证据状态字符串主要对齐本地 Blood 与档案格式；仅保存时间年龄分桶、对数新近度刻度、随机种子与标签防重叠思路改自上游并适配中文 |
| ui/archiveJudgment.tsx | app/review/page.tsx、app/review/ReviewViews.tsx、app/risk/RiskViews.tsx、app/atlas/atlasMarks.tsx | 「判断」状态环、复核来源条、年龄柱、状态×特征交叉热力与折叠已撤回区；分栏与证据状态对齐本地 `needs_review` 和 `resolve_evidence`，不提供原地改状态按钮 |
| ui/archiveViews.tsx | app/review/page.tsx、app/risk/page.tsx、app/atlas/atlasMarks.tsx（看板与图表仪表盘的组合入口组织） | 纯装配入口：按本地中文 `filter` 分发四个视图并构建共享版本索引，不含 PageHeader/搜索/详情与上游路由 |
| ui/workViewProjects.tsx、ui/workViewJobs.tsx | app/work/page.tsx、app/work/WorkBoardView.tsx、app/work/WeekRing.tsx、app/work/NowView.tsx、app/work/workPalette.ts，app/prioritize/PrioritizeViews.tsx，app/atlas/atlasMarks.tsx | 「项目」「求职」看板卡片、周活动环、缺口磁贴与覆盖热力矩阵；按 `links`/`state`/`created` 计算，不猜正文阶段 |
| ui/workViewGoals.tsx | app/telos/_v7/app.tsx、app/telos/_v7/sections.tsx、app/telos/_v7/charts.tsx，app/hillclimb/HillClimbViews.tsx | 「目标」关系图/层级树、覆盖矩阵与统计格视觉；边取自显式 `links`，不引入 TELOS 文件格式 |
| ui/workViewDecisions.tsx、ui/workViewShared.tsx、ui/workViews.tsx | app/prioritize/PrioritizeViews.tsx，components/teams/DecisionCard.tsx，app/risk/RiskViews.tsx、app/risk/page.tsx，app/atlas/atlasMarks.tsx，app/work/NowView.tsx、app/work/page.tsx、app/work/WorkBoardView.tsx，app/telos/_v7/app.tsx、app/telos/_v7/charts.tsx，components/EmptyStateGuide.tsx | 「决策」对比卡外观、依据环与共享图表/空态标记；决策对比内容由用户选取的本地记录组成，不自动生成方案结论 |

本地档案存储、Windows 启动器、数据绑定及中文编辑流程由 MyLifeOS 独立实现。上游的许可适用于对应部分，分发副本时需保留下方声明。

本轮仅迁移上游 Pulse 的前端展示层 UI（组件、图形标记、26 套深浅主题、本地导航与命令面板），不引入上游 Observability 后台服务、API 路由/数据库、Next.js 服务端、Hooks、Cortex/长期记忆后端、AI 账户或示例数据。`ui/main.tsx` 的中文装配、`ui/bridge.ts` 与各 `*Model.ts` 中的本地业务口径属于 MyLifeOS 自有代码。

MIT License

Copyright (c) 2025-2026 Daniel Miessler

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
