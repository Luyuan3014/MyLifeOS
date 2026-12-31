# 第三方来源与许可

## 构建依赖

Windows 桌面入口由纯 Blood 业务核心、C WebView2 宿主与系统 WebView2 Runtime 组成；构建使用 Blood 0.0.28、LLVM 工具链与 WebView2 SDK。前端使用 React、React DOM、Lucide、Tailwind CSS、esbuild，以及 Fontsource 提供的 Jura 与 Geist Mono 字体。源码仓库不分发这些依赖的安装目录或编译产物。便携分发 ZIP（`MyLifeOS-vX.Y.Z-windows-x64.zip`）在程序根目录保留本文件，并在 `licenses/` 内附带打包所涉及的第三方许可全文：React/React DOM/scheduler/Tailwind（MIT）、Lucide（ISC）、Jura 与 Geist Mono 字体（OFL-1.1）、Blood 运行时（`LICENSE`、`THIRD-PARTY-NOTICES.md`、`UNICODE-LICENSE.txt`）以及 WebView2 静态加载库（`LICENSE.txt`）。 Windows 原生加密档案库另使用系统 Windows CNG（操作系统组件）、静态链接的 Argon2 官方参考实现（双许可 CC0-1.0 或 Apache-2.0，本项目选用 Apache-2.0）与由 Unicode 15.0.0 UCD 数据生成的静态小写映射表（Unicode License）；发布含该原生加密库的便携包时，`licenses/` 还须附带下文列出的 Argon2 `LICENSE`（含 Apache-2.0 全文）与 Unicode 许可全文。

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


## Argon2（P-H-C/phc-winner-argon2 官方参考实现）

- 上游仓库：https://github.com/P-H-C/phc-winner-argon2
- 固定版本：标签 `20190702`，提交 `62358ba2123abd17fccf2a108a301d4b52c01a7c`
- 固定源码包：`https://github.com/P-H-C/phc-winner-argon2/archive/62358ba2123abd17fccf2a108a301d4b52c01a7c.zip`，SHA-256 `5496b9c72a89dd5b6546963b246ca86dc6c13aab896bb8dee5ad353700ddc7d5`（由 `scripts/setup-vault-deps.ps1` 下载并强制校验）
- 使用方式：以未修改的参考 C 源码（`src/argon2.c`、`src/core.c`、`src/blake2/blake2b.c`、`src/encoding.c`、`src/ref.c`、`src/thread.c` 及头文件）静态编译为 `argon2.lib` 并链接进 Windows 原生程序；通过官方公开接口 `argon2_hash` 以固定 Argon2id 参数（v19，m=65536 KiB，t=3，p=4）调用，未修改或自制算法。
- 版权与许可：上游采用 `CC0-1.0 OR Apache-2.0` 双许可（上游 `LICENSE` 文件同时载有对应许可文本），本项目选用 **Apache-2.0**（SPDX：`Apache-2.0`）。
- Copyright 2015 Daniel Dinu, Dmitry Khovratovich, Jean-Philippe Aumasson, and Samuel Neves

以下为上游 `LICENSE` 原文中的 Apache License 2.0 条款全文（上游文件自 `Apache License Version 2.0` 起至文件末尾）：

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.


## Unicode Character Database（UCD 15.0.0）

- 数据来源：`https://www.unicode.org/Public/15.0.0/ucd/UnicodeData.txt` 与 `https://www.unicode.org/Public/15.0.0/ucd/SpecialCasing.txt`
- 固定 SHA-256：
  - `UnicodeData.txt`：`806e9aed65037197f1ec85e12be6e8cd870fc5608b4de0fffd990f689f376a73`
  - `SpecialCasing.txt`：`78b29c64b5840d25c11a9f31b665ee551b8a499eca6c70d770fcad7dd710f494`
- 使用方式：`scripts/build-vault-tables.ps1` 按固定 SHA-256 校验上述文件后，提取 `UnicodeData.txt` 简单小写映射与 `SpecialCasing.txt` 无条件小写项生成静态映射表 `native/vault_unicode_tables.h`（固定 Unicode 15.0 单码点无条件小写，仅用于相对路径冲突键判重，不修改存储的原始路径字节）。生成文件头部同时内嵌了版权与许可声明。
- 版权与许可：UCD 15.0.0 文件头标注 `© 2022 Unicode®, Inc.`，适用 Unicode 数据文件与软件许可（SPDX：`Unicode-DFS-2016`）。许可全文与适用版权声明如下：

Copyright © 1991-2022 Unicode, Inc.（UCD 15.0.0 文件头版权标注：© 2022 Unicode®, Inc.）
Distributed under the Terms of Use in https://www.unicode.org/copyright.html.

UNICODE, INC. LICENSE AGREEMENT - DATA FILES AND SOFTWARE

Unicode Data Files include all data files under the directories http://www.unicode.org/Public/, http://www.unicode.org/reports/, http://www.unicode.org/cldr/data/, http://source.icu-project.org/repos/icu/, and http://www.unicode.org/utility/trac/browser/.

Unicode Data Files do not include PDF online code charts under the directory http://www.unicode.org/Public/.

Software includes any source code published in the Unicode Standard or under the directories http://www.unicode.org/Public/, http://www.unicode.org/reports/, http://www.unicode.org/cldr/data/, http://source.icu-project.org/repos/icu/, and http://www.unicode.org/utility/trac/browser/.

NOTICE TO USER: Carefully read the following legal agreement. BY DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING UNICODE INC.'S DATA FILES ("DATA FILES"), AND/OR SOFTWARE ("SOFTWARE"), YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2016 Unicode, Inc. All rights reserved. Distributed under the Terms of Use in http://www.unicode.org/copyright.html.

Permission is hereby granted, free of charge, to any person obtaining a copy of the Unicode data files and any associated documentation (the "Data Files") or Unicode software and any associated documentation (the "Software") to deal in the Data Files or Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, and/or sell copies of the Data Files or Software, and to permit persons to whom the Data Files or Software are furnished to do so, provided that either

     (a) this copyright and permission notice appear with all copies of the Data Files or Software, or
     (b) this copyright and permission notice appear in associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall not be used in advertising or otherwise to promote the sale, use or other dealings in these Data Files or Software without prior written authorization of the copyright holder.
