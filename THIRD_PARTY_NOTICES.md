# 第三方来源与许可

## 构建依赖

Windows 桌面入口由纯 Blood 业务核心、C WebView2 宿主与系统 WebView2 Runtime 组成；构建使用 Blood 0.0.26、LLVM 工具链与 WebView2 SDK。前端使用 React、React DOM、Lucide、Tailwind CSS、esbuild，以及 Fontsource 提供的 Jura 与 Geist Mono 字体。源码仓库不分发这些依赖的安装目录或编译产物。便携分发 ZIP（`MyLifeOS-vX.Y.Z-windows-x64.zip`）在程序根目录保留本文件，并在 `licenses/` 内附带打包所涉及的第三方许可全文：React/React DOM/scheduler/Tailwind（MIT）、Lucide（ISC）、Jura 与 Geist Mono 字体（OFL-1.1）、Blood 运行时（`LICENSE`、`THIRD-PARTY-NOTICES.md`、`UNICODE-LICENSE.txt`）以及 WebView2 静态加载库（`LICENSE.txt`）。

## LifeOS · Pulse

MyLifeOS 是独立项目，未获上游背书。以下组件取自 Daniel Miessler 的
[LifeOS](https://github.com/danielmiessler/LifeOS)，固定版本
[`b0f3e2457e94c15e747c1f5bc0167ee46e916c66`](https://github.com/danielmiessler/LifeOS/tree/b0f3e2457e94c15e747c1f5bc0167ee46e916c66/LifeOS/install/LIFEOS/PULSE/Observability/src)。

| 本地组件 | 上游 Observability/src 中的来源 | 改动 |
| --- | --- | --- |
| ui/pulse/chrome.tsx | components/ui/chrome.tsx | 提取页面、标题、标签栏，去掉 Ask、维度绑定和 Next.js 相关依赖 |
| ui/pulse/marks.tsx | app/today/marks.tsx、app/work/workPalette.ts | 提取 Today 卡片、标题、徽标、图例、分段条和 tint，移除示例数据逻辑 |
| ui/pulse/HaloDial.tsx | app/risk/HaloDial.tsx | 调整本地导入，保留环形仪表绘制 |
| ui/pulse/halo.css | app/themes.css、app/globals.css | 选取 Halo、Avionics、Tokyo Night 深色主题，保留基础样式、玻璃面板与标题 |

本地档案存储、Windows 启动器、数据绑定及中文编辑流程由 MyLifeOS 独立实现。上游的许可适用于对应部分，分发副本时需保留下方声明。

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
