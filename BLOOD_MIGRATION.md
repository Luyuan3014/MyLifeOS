# MyLifeOS · Blood 迁移实施方案

> **当前完成状态（2026-12-29，Phase 3 已完成；2026-12-30 工具链升级至 Blood 0.0.28）**：本方案已按第 9 节完成迁移与验收，旧入口、旧依赖、开发期差分脚本与 `work/` 临时物已清理。当前可运行入口为 `dist/MyLifeOS.exe`，必须与同目录 `webview_core.dll`、`档案格式.md`、`ui/dist/`、`manifest.json` 整体复制；构建、测试、离线运行与限制见 [README](README.md)，当前架构见 [ARCHITECTURE](ARCHITECTURE.md)。下文为**原方案历史记录**，保留原正文以追溯决策；与当前发布/工作区不一致处，以本状态块、README 与 ARCHITECTURE 为准。
>
> **已批准差异与实际落地**：
> - 已批准采用同目录 Blood 核心 DLL：`MyLifeOS.exe` 从自身目录加载 `webview_core.dll`（取代早期单 exe 内嵌核心的设想）；`dll/package.blood` 构建核心 DLL，`native/package.blood` 构建宿主 EXE。
> - 实际发布目录：`dist/` 仅含 `MyLifeOS.exe`、`webview_core.dll`、`档案格式.md`、`manifest.json`、`ui/dist/{index.html,style.css,app.js}`；不含 `.lib`、生成头文件或旧前端多余文件；必须整体复制。
> - 实际工作区：`workspace.blood` 成员为 `.`、`dll`、`native`；`scripts/verify-bridge.ps1` 与 `scripts/bridge-harness/` 为长期桥回归（PowerShell 7 + Node + LLVM，不进入发布）；构建生成的 `vendor/`、`dll/vendor/`、`native/vendor/` 为 Git 忽略的本地链接库，构建后保留以支持直接执行 `blood test`；`work/` 已清理。
> - 实现细节以正式源码、README 与 ARCHITECTURE 为准：请求上限 16 MiB、正文上限 8 MiB、记录版本上限 10000，响应不设人为 64 MiB 上限；选档仅在快照成功投递后提交会话，桥侧超时/不确定时阻止保存直至重新成功选档；宿主禁用 DevTools、外部导航/弹窗、通用自动填充与密码保存。
> - 最终产物 SHA-256：`MyLifeOS.exe` `7675222622ebd70926301ce6478be24442dc7fad9a1deb810b1f051529c3d291`；`webview_core.dll` `9b4a5b6be6058c5edfe9b807688d2c5ca106716235d3f3977417119ead166ce7`；`ui/dist/app.js` `4f92756b1e6428d706ee9f7b865b8865b85b263a22f93a942b88f8471e595c73`；`manifest.json` `e8f41198d4bfae4aa8c3093a6ef384f1768597322c0c88932c5e28981ef3bdba`。
>
> 原始状态行（历史）：路线已选定，尚未开始替换运行时（决策日期 2026-12-29）。

状态：路线已选定，尚未开始替换运行时  
决策日期：2026-12-29  
目标路线：**纯 Blood 业务核心 + 极薄 C WebView2 桌面宿主 + 保留现有 React/Pulse 界面**

本文只规定迁移边界、协议、实施顺序与验收门槛，不改变当前可用程序的行为。迁移全部完成前，[README](README.md) 与 [ARCHITECTURE](ARCHITECTURE.md) 描述的仍是 Python 实现。档案格式始终遵循 [档案格式第 1 版](档案格式.md)，迁移过程不要求使用者转换档案。

## 1. 目标与明确不做的事

### 1.1 目标

- 最终运行、构建和测试均不依赖 Python：`python`、`pythonw`、`.py`、`.pyw`、`pywebview`、`requirements.txt` 和 `.runtime/` 全部退出项目。
- 档案格式、目录隔离、版本不可覆盖、证据复核、迁移和恢复语义与现有实现一致；已有 MyLifeData 档案直接打开，零数据迁移。
- 档案解析、校验、版本与引用规则、会话状态、桌面交互流程和测试全部由 Blood 编写。
- 保留现有 `ui/pulse/`、`ui/style.css` 和页面交互，前端只把 `window.pywebview.api` 换成很薄的桥接模块。
- 最终交付 `MyLifeOS.exe`，直接运行时不需要 Python，也不需要 Node 后台服务。

### 1.2 本次不做

- 不用 Blood 的 `pkg/ui` 重写 Pulse 界面，也不为了“纯 Blood”增加无收益的原生控件重写。
- 不保留 Python sidecar、内嵌 CPython 或本地 HTTP/WebSocket 服务。
- 不借迁移修改第 1 版档案格式，不提前实现 v0.2 简历生成、云端同步或 AI 上传。
- 不用 `.gitattributes` 把 `.blood` 伪装成其他语言来修改 GitHub 语言统计。
- 迁移期间不顺手重构无关前端组件，也不把私人文档、真实路径或测试外真实档案写进仓库和日志。

## 2. 已核实的外部事实与约束

### 2.1 Blood 与 Windows 工具链

- 官方 README 明确标注 Blood 为 **early pre-alpha，1.0 前不保证向后兼容**；所有权检查存在已知缺口，密码学与 TLS 未经审计，不建议用于生产安全边界。
- Windows 10/11 x86-64（`x86_64-pc-windows-msvc`）标记为 Experimental。Windows 文档记录编译器、标准库和命令行已验证，但 `pkg/ui`、完整测试集和 C ABI proofs 在 store 重写后未重新跑过 CI。因此本项目只复用稳定的 Win32/WebView2 C 平台边界，不依赖 `pkg/ui`。
- `v0.0.26` 发布资产已包含 `blood-0.0.26-windows-x86_64.zip`。其 SHA-256（官方 `SHA256SUMS.txt`）为：  
  `99ce754484151e748bb0a02d67c5e2889c25ba56f1b1a805a28bc4d96d3f3cbb`
- Windows 上 `blood toolchain install/default` 不可用，版本不匹配时的自动下载切换也不可用，`blood rewrite` 在 Windows 退出 2。必须人工并排安装指定版本，并在清单里固定 `toolchain: "0.0.26"`（不带 `v`）。
- Blood 原生 Windows 链接需要 Clang 16+、`lld-link.exe`、MSVC C++ Build Tools、Windows SDK 和 PowerShell 7。`blood build` 默认使用 `lld-link.exe` 链接 UCRT，并嵌入 UTF-8、长路径与 Per-Monitor DPI manifest；`windows` 链接可用 `/SUBSYSTEM:WINDOWS` 生成无控制台窗口程序。
- Blood 官方自身的 Windows UI 与桌面集成也是纯 Blood 逻辑加 C shim（例如 `pkg/ui` 的 `win/*.c` 和 `pkg/ui/desktop/win/desktop_win.c`，使用 `Ffi.windows.c_sources`、`libs` 和 `COBJMACROS` 调用 COM）。本项目沿用这一官方结构。

固定安装输入（只在 Phase 0 人工核对并执行，不由仓库脚本静默安装编译器）：

- 安装脚本固定取自标签 `v0.0.26`，不取可变的 `HEAD`：  
  `https://raw.githubusercontent.com/anomalyco/blood/v0.0.26/tools/install/install.ps1`  
  下载文件实测 SHA-256（2026-12-29）：  
  `1C80C4DFB0140B60B75CA2821D3651321E045806B4325B7913BE9DB40BE9D156`
- 使用独立目录和 `-NoPathUpdate` 并排安装，避免污染全局工具链：  
  `%LOCALAPPDATA%\Blood\toolchains\v0.0.26`
- 安装脚本由官方安装器校验 release 压缩包 SHA-256；实施时先下载脚本、核对上述 SHA-256 并阅读脚本，再执行：

  ```powershell
  $install = Join-Path $env:TEMP 'blood-install-v0.0.26.ps1'
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/anomalyco/blood/v0.0.26/tools/install/install.ps1' -OutFile $install
  (Get-FileHash -LiteralPath $install -Algorithm SHA256).Hash
  pwsh -File $install -Version 0.0.26 `
      -InstallRoot "$env:LOCALAPPDATA\Blood\toolchains\v0.0.26" -NoPathUpdate
  ```

参考链接（实施时以本机固定版本离线输出 `blood guide packages`、`blood guide ffi` 为准）：

- [Blood README](https://github.com/anomalyco/blood)
- [Windows bootstrap](https://github.com/anomalyco/blood/blob/v0.0.26/docs/windows-bootstrap.md)
- [FFI 指南](https://github.com/anomalyco/blood/blob/v0.0.26/docs/guide/ffi.md)
- [包与工具链指南](https://github.com/anomalyco/blood/blob/v0.0.26/docs/guide/packages.md)

### 2.2 WebView2 构建输入与运行环境

- 运行时仍使用系统已安装的 WebView2 Evergreen Runtime；本机已核实存在（`160.0.4443.35`）。目标电脑缺少 Runtime 时只显示明确错误与微软官方安装链接，不捆绑运行时安装包。
- 编译所需的 SDK 固定使用 NuGet `Microsoft.Web.WebView2` 版本 `1.0.4443.33`：  
  `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4443.33/microsoft.web.webview2.1.0.4443.33.nupkg`  
  从 NuGet 官方地址下载的 `.nupkg` 实测 SHA-256（2026-12-29）：  
  `A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B`
- `.nupkg` 本质为 zip。只提取头文件与 x64 静态 loader 库（通常位于 `build/native/include/` 和 `build/native/lib/x64/`，Phase 0 按包内实际路径校验）到仓库外的缓存目录，例如 `%LOCALAPPDATA%\MyLifeOS\cache\webview2\1.0.4443.33\`。使用 `WebView2LoaderStatic.lib` 可避免随程序分发 `WebView2Loader.dll`。
- 构建脚本每次使用前都核对版本目录和 SHA-256，哈希不符就报错，不静默改用其他版本。不引入 Python 解压或下载脚本。

### 2.3 GitHub 语言统计预期

按本仓库源码字节近似复现截图口径：Python（`.py` + `.pyw`）约 17.4 KB，对应 26.8%；TSX 约 33.6 KB，CSS 约 13.7 KB，JS 约 0.3 KB。

- 删除全部 Python 源码和测试后，GitHub Languages 中的 **Python 占比会归零**。
- 截至 2026-12-29，`github-linguist/linguist` 的 `languages.yml` 尚无 Blood 条目，也未映射 `.blood`。因此 `.blood` 与 `package.blood` 是实际源码，但暂时不会显示为语言条中的 Blood 色块。
- 新增的 C shim（`.c`/`.h`）与 PowerShell 脚本会被 Linguist 识别，语言条里会相应出现少量 C 和 PowerShell；未计新增 C/PowerShell 时，原非 Python 部分约变为 TS 70%、CSS 29%。
- 若未来希望语言条直接显示 Blood，正确方向是向上游 `linguist` 提交语言定义、扩展名与样本，而不是伪标语言。

## 3. 架构与职责边界

```text
React / Pulse UI（ui/main.tsx）
        │ 调用 bridge.choose() / bridge.save()
        ▼
ui/bridge.ts  ── chrome.webview.postMessage ──►  Win32 窗口消息队列（WM_APP+n）
                                                   │ 仅在 UI 线程取出并加防重入保护
                                                   ▼
                         极薄 C 宿主 native/webview_host.c（webview + 原生对话框）
                                                   │ 同步 C ABI（[u8] 切片）
                                                   ▼
                                    Blood 入口 main.blood（请求分发、会话互斥）
                                                   │
                                      app/session.blood（用例编排）
                                        ┌──────────┴──────────┐
                                        ▼                     ▼
                         core/archive.blood            对话框 extern service
                         （纯业务与文件规则）           （C 实现，测试替换）
                                        │
                                        ▼
                         MyLifeData（普通 UTF-8 Markdown 与附件）
```

### 3.1 模块布局

采用单根包起步，减少 workspace/manifest 样板；通过文件与 `needs`/能力声明隔离纯逻辑和 FFI。已核实的官方布局规则是：`src: "."`、`name: "mylifeos"`、`entry: "mylifeos.main"` 对应根目录 `main.blood` 中的 `namespace mylifeos;`。子模块的精确限定名在 Phase 0 用 `blood check` 验证后落定。

```text
package.blood                  # name/src/entry、toolchain: "0.0.26"、caps、ffi.windows、Windows 元数据
main.blood                     # namespace mylifeos；pub fn main、C 服务装配、请求导出与错误兜底
core/
  archive.blood                # namespace mylifeos.core；Record、Archive、规则与文件操作
  archive_tests.blood          # 单测、属性测试与真 Windows 文件系统测试
app/
  session.blood                # namespace mylifeos.app；choose/save 编排与快照 JSON
  session_tests.blood          # Fake Dialog + 临时目录/MemFs 用例
native/
  webview_host.h               # C 侧窄 ABI 与必要常量
  webview_host.c               # 唯一 C 源：窗口、WebView2、IFileOpenDialog、确认框、消息转发、无覆盖改名
ui/
  bridge.ts                    # 类型安全的 Promise 桥，替代 window.pywebview.api
  main.tsx                     # 只改桥调用点与 ready 判断，不重写视图组件
scripts/
  build.ps1                    # pwsh 薄编排：前端构建、SDK 校验、blood check/test/build
```

分层约束：

- `core/` 不导入任何 WebView2、窗口或 C ABI 符号；文件、时钟、随机数通过 Blood `needs` 能力显式声明（如 `std.sys.Fs`、Clock、Random），方便测试用 `provide` 替换。
- `app/` 只编排用例：定义一个最小 `ArchiveDialog` 服务（选目录、确认两个操作），桌面环境由 C 服务实现，测试提供 Fake 实现。取消选址、取消确认、非空目录校验或加载失败时，绝不覆盖 `session` 中已有的 `book`。
- `main.blood` 是唯一把 C 对话框/文件原语接到 `app/`、`core/` 的地方。业务模块不持有 C 指针，也不跨调用保存 C 借用内存。

### 3.2 入口与线程模型

- 进程入口必须是 Blood `pub fn main()`，不在 C 中定义另一个 `main`/`WinMain`。Blood `main` 解析可执行文件所在目录，初始化服务后通过窄 `extern service` 调用 C 的 `mylifeos_host_run(...)` 阻塞运行 Win32 消息循环，窗口关闭后返回退出码。
- WebView2 的 COM 回调可能运行在框架内部上下文，C 层收到页面消息后**只做复制、边界检查与 `PostMessageW` 转发**，不在回调栈里直接执行档案读写。
- 自定义窗口消息到达拥有窗口的 UI 线程后，才调用 Blood 导出的请求处理函数。这样 Blood 会话状态只在这一个 UI 线程访问，不需要跨线程共享 Blood 对象，也避开 C 线程调用 Blood runtime 的额外附着问题。若 C 确实需要创建额外线程，必须先验证并按官方要求调用线程 enter/leave；首版不创建。
- C 用一个 `in_handler` 标志拒绝重入：处理请求（尤其是弹出模态文件夹/确认对话框）期间收到的新桥请求直接返回忙碌错误，不排队无限增长，也不重入 Blood 会话。
- 串行 UI 线程处理当前规模的 Markdown 档案足够，前端已有 `busy` 状态防止重复提交。未来档案变大导致保存卡顿，再引入单一串行工作队列；桥协议不变。

## 4. 桥协议与 C ABI 契约

### 4.1 JS ↔ C 消息协议

请求使用 JSON 文本 envelope，避免依赖 pywebview 自动生成的对象：

```json
{"id":"req-1","method":"choose","params":{}}
{"id":"req-2","method":"save","params":{"values":{"kind":"经历","when":"去年","state":"","body":"正文","links":["0123456789abcdef.1"]},"previous":null}}
```

- `id` 由 `ui/bridge.ts` 单调递增生成，Promise 按 `id` 匹配并带超时/窗口销毁清理；超时后清理监听器与表项并拒绝 Promise，不无限挂起。
- `method` 只接受 `choose`、`save`，其余立即返回协议错误。`previous` 为 `null` 或 `uid.version` 字符串。
- 成功响应：`{"id":"req-1","ok":true,"data":{...}}`；业务失败响应：`{"id":"req-2","ok":false,"error":"中文原因"}`。错误文本优先沿用现有 `archive.py` 与 `Desktop` 的中文提示。
- `ui/bridge.ts` 对调用方还原当前页面形状：成功返回 `data`，失败返回 `{ error }`（`choose` 取消仍返回 `null`）。这样 `main.tsx` 只需把 `window.pywebview.api.choose()`、`window.pywebview.api.choose` 和 `window.pywebview.api.save(values, key)` 改为 `bridge` 对应调用，并移除 `pywebviewready` 监听（本地虚拟域名加载完成后桥即存在）。

### 4.2 C ABI 与缓冲区所有权

遵循三条规则：**不跨堆释放、不二次执行写操作、不保留对方内存**。

- C → Blood：导出请求入口采用 Blood 官方 `@export` 的切片参数形态，例如逻辑签名为 `fn handle_request(req: [u8]) -> i32`（`@export` 的切片 lowering 为 `(ptr, size_t)`；精确语法在 Phase 0 验证）。C 传入的 UTF-8 缓冲区在调用返回后自行释放，Blood 不保存该指针。
- Blood → C 回包：Blood 处理完成后，同步调用一个窄 C 导入函数（例如 `mylifeos_host_respond(bytes: [u8])`，在 manifest 的 `ffi.symbols` 精确放行）。C 必须在该函数返回前把字节复制并转换成 UTF-16、调用 `PostWebMessageAsString` 投递，随后不保留指针。
- 响应包可大可小，**不要采用“先调一次拿长度、再调一次取结果”的双调用协议**——对 `save` 双调用会重复写盘。采用单次执行 + 同步回包回调，C 每次请求只回包一次。
- C 调用导出函数后立即检查 `blood_last_trap_code()`，并记录本次请求是否收到 `respond`。若 trap 或未回包：
  - `choose` 可安全返回“桌面操作失败，请重试”；
  - `save` 必须返回结果不确定提示（沿用前端现有的“无法确认保存结果，请保留正文并检查档案”语义），绝不笼统鼓励用户立即重写，因为写盘可能已完成而快照生成失败。
- C 在边界处校验：消息来源 origin、UTF-8 合法性、JSON 体积上限（首版定为 16 MiB 请求上限）、字符串中的非法 NUL、字段类型。记录数量或正文超限时不进入写盘流程，直接返回错误。

## 5. 数据格式、路径与原子写入不变量

### 5.1 与现有实现逐字节兼容

`core/archive.blood` 必须逐项复刻 `archive.py` 的行为，错误信息保持可辨识中文：

- `KINDS = ("经历", "人物", "项目", "求职", "判断", "目标", "决策")`，`STATES = ("待确认", "已确认", "已撤回")`，顺序不变（前端下拉框使用它们）。
- 文件名严格完整匹配 `([0-9a-f]{16})\.([1-9][0-9]*)\.md`。拒绝大写十六进制、前导零版本号、符号链接尾随或其他前后缀字符。新记录 `uid` 使用系统随机源生成 16 位小写 hex，若对应版本文件冲突则重新生成。
- `Record.markdown()` 行布局逐字保持以下形态（代码块里的空行即实际空行）：

  ```text
  # {kind}

  - 记录时间：{created}
  - 发生时间：{when}
  - 判断状态：{state}
  - 关联：{refs}

  ---
  {body}
  ```

  其中 `refs` 为 `[key](key.md)` 以单个空格连接；文件末尾不加额外换行，对应 Python 的 `f"...\n---\n{self.body}"`。文件以 UTF-8 无 BOM、LF 写出。
- `Record.read` 只在按 `\n\n---\n` 分割后的头部恰好 6 行、字段解析合法且**重新序列化结果与原文逐字节相等**时接受文件。格式说明 `档案格式.md` 首行必须精确为 `# MyLifeOS 档案 · 第 1 版\n`。
- `created` 格式必须与 Python `datetime.now().astimezone().isoformat(timespec="seconds")` 相同：本地日期时间 + 带冒号的数字偏移（如 `+08:00`）。前端日期截取与 `search` 排序都依赖该格式。
- `validate` 保持：类型合法且正文去空白后非空；`when` 不含 `\r`/`\n`；所有链接必须存在于当前载入记录且目标 `uid` 不能等于自身；只有“判断”允许非空 `state`，且其状态属于 `STATES`、至少关联一条“经历”；非“判断”必须 `state == ""`。关联指向历史版本合法。
- `needs_review`：仅对类型为“判断”、`state != "已撤回"` 的记录，任一被直接引用的 `uid` 最新版本 key 不等于原引用 key 时为真。
- `reload` 每次先从磁盘重读全部记录与链接关系，任一损坏记录使整个档案拒绝打开或拒绝修订，绝不只跳过坏文件继续写。

### 5.2 路径隔离与真实 Windows 语义

- `check_root` 对**用户选择的原始规范化路径**和**解析 reparse point 后的物理路径**分别执行检查（与 `archive.py` 对 `selected` 和 `root` 的循环一致）：
  1. 路径存在且为目录；
  2. 与软件根目录（可执行文件所在目录或测试中显式传入的 app 根目录）互不相同、互不双向包含；
  3. 自身及所有祖先目录均不存在 `.git`（文件或目录都算，覆盖普通仓库与 worktree）。
- Windows 路径比较使用规范化后的大小写不敏感语义。不能用字符串前缀误判 `D:\data2` 包含在 `D:\data` 中，必须按路径分段判断相对关系。
- 解析物理路径需正确处理 junction 和符号链接，不能用简单字符串绝对化代替。测试中的 junction 指向软件根目录（例如经 aliasDir 指向 app）必须被拒绝且不写任何文件。
- 初始化规则与现状一致：只有“目录为空”且用户在确认框点确认后才写入 `档案格式.md`；非空但缺少兼容格式说明的目录在初始化尝试后必须报错且**原有文件保持不变**。空目录定义是没有任何目录项（包含隐藏文件），与 `any(path.iterdir())` 一致。
- 普通记录文件读取拒绝：符号链接/重解析点本身、非普通文件、硬链接计数 `nlink != 1`。检查最终组件时不能被尾随斜杠或跟随行为绕过。
- 档案根目录在打开后被移动、删除或变成另一个路径时，`reload`/`save` 必须在写盘前失败，且不在旧路径重新创建目录。
- `档案格式.md` 在构建产物中放在可执行文件同级，程序用 `GetModuleFileNameW` 定位自身目录，绝不使用进程 CWD 定位模板或前端资源。

### 5.3 无覆盖原子发布

- 已核实 Blood 标准库的普通 `Fs.rename` **会替换目标路径**，因此不能直接用来实现当前 Windows `Path.rename`（目标已存在即失败）的语义。`write_atomic` 同样会覆盖目标，也不可用来保存新版本记录。
- `publish` 流程：在目标文件同一父目录（保证同卷、同一文件系统）创建唯一临时文件 → 写入完整 UTF-8 字节 → flush/fsync → 使用 Win32 无替换原子改名（`MoveFileExW` 不带 `MOVEFILE_REPLACE_EXISTING`，或经测试等价的句柄级原子 rename）发布 → 失败时清理临时文件。
- 该无替换改名原语放进 `native/webview_host.c` 的极窄 helper（同时提供 `extern service` 给纯 Blood `publish` 调用；纯内存测试用 `Fs`/`MemFs` 分支保证测试语义等价）。不在 C 里写任何业务校验。
- 不用“硬链接临时文件再删除临时文件”作为默认 Windows 路径：它虽然失败时也不覆盖，但在 `nlink == 1` 校验窗口内会短暂产生 `nlink == 2` 并发读窗口。保留无替换原子改名为默认。
- 每次 `save` 的顺序严格为：
  1. 再次校验根目录并 `reload` 磁盘状态；
  2. 若 `previous` 非空，检查 `previous` 等于该 `uid` 的当前最新版本且 `kind` 未改变；否则返回“只能修订同类型的最新版本。请重新打开档案。”；
  3. 构造新 `Record`（新版本号 = 旧版本号 + 1；新记录版本 = 1）并基于最新记录集 `validate`；
  4. 无覆盖发布新文件；
  5. 更新内存 `records`、`latest` 并返回快照。

## 6. WebView2 宿主与安全要求

### 6.1 本地页面加载

- 不把构建产物硬编码进 HTML 字符串，也不使用 `file://`。在 `ui/dist/index.html` 生成静态入口，引用相对路径 `./style.css` 和 `./app.js`，并通过 WebView2 的虚拟主机映射（例如 `https://app.mylifeos.local/` → `<exeDir>\ui\dist`，仅读）加载。
- `index.html` 的 CSP `<meta>` 基线：

  ```text
  default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'
  ```

  不再使用当前内联脚本所需的 `script-src 'unsafe-inline' 'unsafe-eval'`（Phase 2 实测确认 esbuild/React 产物不触发 eval；若发现运行时需要某种能力，优先调整打包方式而非放宽 CSP）。
- C 宿主在 `WebMessageReceived` 中检查消息 `Source` 必须精确为 `https://app.mylifeos.local` 来源，非预期 origin 的桥消息直接丢弃。
- 初始页面加载完成后，拦截所有后续 `NavigationStarting`（或仅放行该唯一入口 URL 的首载）并取消 `NewWindowRequested`。禁用外部拖放与文件拖入导航，不把本地路径暴露给页面脚本。
- 页面不持有任意文件路径参数接口：桥只暴露 `choose()`（系统对话框选址）和 `save(values, previous)`（保存到当前已选会话），与 `ARCHITECTURE.md` 的边界一致。

### 6.2 原生对话框与启动错误

- 目录选择使用 `IFileOpenDialog` + `FOS_PICKFOLDERS`，以主窗口 `HWND` 为 owner。取消返回空/无路径，Blood 将其转换为 `choose` 的 `null` 返回且不改变当前会话。
- 确认对话框显示 Blood 传入的原文：标题“建立私人档案”，正文 `在空文件夹中写入档案说明？\n{path}\n\n记录将以本地明文保存。`。C 只负责模态显示和布尔返回。
- WebView2 初始化失败、前端资源缺失、SDK/运行时不可用或宿主不可恢复错误时，使用 `MessageBoxW` 给出中文原因和排查指引，不静默退出。不创建调试控制台窗口（`/SUBSYSTEM:WINDOWS`）。

## 7. 构建与发布形态

### 7.1 `package.blood` 要点

- `name: "mylifeos"`、`src: "."`、`entry: "mylifeos.main"`、`toolchain: "0.0.26"`。`version` 和 `Windows { ... }` 填写产品名、版本号和文件描述。
- 包级 `caps` 遵循最小权限：核心开发期只声明实际需要的 `.Fs`、`.Clock`、`.Random`；测试额外能力写在 `test_caps`，不因为图省事给所有模块放开 `.Net`、`.Process` 或 `.Env`。
- `ffi` 精确列出 C 导入符号（例如 `mylifeos_host_run`、`mylifeos_host_respond`、文件夹/确认对话框和无覆盖改名 helper）与回调许可；符号不申请宽泛通配。Phase 0 按 `v0.0.26` 编译器实际规则验证 `allow_callbacks` 是否必需。
- `ffi.windows` 配置 `c_sources: ["native/webview_host.c"]` 与 Windows 系统库（按实际链接符号收敛到 `ole32`、`oleaut32`、`shell32`、`user32`、`uuid`、`shcore`、`gdi32` 等），并加入 WebView2 头文件目录和 x64 `WebView2LoaderStatic.lib` 链接路径。
- 静态 `.lib` 在 `Ffi.windows.Link` 中的精确引用方式（`lib_dirs` + `libs` 还是绝对 `.lib` 路径）属于 Phase 0 必验项，以最小可复现程序确认后写入清单，不凭文档猜测。

### 7.2 `scripts/build.ps1`

只写一个薄的 pwsh 编排脚本，不引入额外任务框架，也不要求 Python：

1. 检查 `pwsh`、Node/npm、`clang`、`lld-link` 和指定路径的 `blood.exe`（版本必须为 `0.0.26`），缺失时给出安装提示后退出非零。
2. 校验并准备 WebView2 SDK 缓存（固定版本 + 固定 SHA-256）。
3. 执行 `npm --prefix ui ci --ignore-scripts` 和前端构建（在现有 `tailwindcss` + `esbuild` 命令基础上生成静态 `ui/dist/index.html`）。首次构建只要求 Node/npm，不运行 Python pip。
4. 执行 Blood 的 `check` 与 `test`（带 `--frozen` 或项目当前锁文件对应的离线参数，依赖 `package.lock` 固定）。测试失败立即停止，不产出误导性的发布包。
5. 构建 Release 可执行文件到 `dist/MyLifeOS.exe`（链接参数含 `/SUBSYSTEM:WINDOWS`），把 `档案格式.md` 复制到 `dist/`，把 `ui/dist/` 作为 `dist/ui/dist/` 原样复制到发布目录。最终运行目录结构为：

   ```text
   dist/
   ├── MyLifeOS.exe
   ├── 档案格式.md
   └── ui/dist/{index.html,style.css,app.js}
   ```

6. 输出二进制哈希和文件清单，不把缓存、WebView2 SDK、编译中间物或构建结果提交进 Git。更新 `.gitignore`：移除 `/.runtime/`，增加 `/dist/` 和 Blood 在仓库内产生的一切临时目录（标准缓存本身位于 `%LOCALAPPDATA%\blood\cache`，不入仓库）。

## 8. 测试映射与新增验收

测试只用临时目录和完全虚构材料。纯逻辑测试优先 `MemFs` + Fake Dialog；涉及 junction、硬链接、跨进程并发和原子改名的测试必须使用 Windows 真文件系统临时目录，不能被内存模拟替代。

### 8.1 现有 7 个测试等价迁移

| 现有测试 | 迁移后的位置与要求 |
| --- | --- |
| `test_archive.py::test_boundaries` | `core/archive_tests.blood`：软件目录、子目录、上级目录、含 `.git` 目录、不存在路径、空路径全部拒绝且不写说明；非空非档案目录不写入已有文件；打开后移走档案目录，保存失败且不在原路径重建 |
| `test_archive.py::test_windows_junction` | `core/archive_tests.blood`（真 Windows FS）：用 `New-Item -ItemType Junction` 或 `mklink /J` 创建指向软件目录的别名，拒绝且错误含“不能相同或互相包含” |
| `test_archive.py::test_evidence_and_revisions` | `core/archive_tests.blood`：无经历依据的判断拒绝；修订后旧判断“待复核”；旧窗口基于旧版本再修订被拒；撤回判断不再提示复核 |
| `test_archive.py::test_portable_copy` | `core/archive_tests.blood`：保存后软件目录搜不到虚构标记；复制档案到异地、重命名软件目录与档案目录后，用全新实例打开记录数、原文、附件和历史完全一致 |
| `test_archive.py::test_bad_input_never_overwrites` | `core/archive_tests.blood`：空白正文、越界链接格式拒绝；磁盘上的目标文件被人为改坏时，修订返回错误且不覆盖损坏原件 |
| `test_window.py::test_choose_requires_confirmation_and_keeps_previous_on_cancel` | `app/session_tests.blood`：空目录取消确认不写入；用户取消对话框返回 `null`；选项目目录失败时原会话对象不变；后续有效选择成功 |
| `test_window.py::test_link_revise_and_read_history` | `app/session_tests.blood`：完整跑“经历 → 无依据判断报错 → 关联经历建判断 → 修订经历 → 判断提示复核 → 旧版仍存在 → 过期修订报错”，快照 `latest`、`records`、`review` 与现状一致 |

### 8.2 迁移期间新增的强制测试

- **开发期差分测试（不进最终仓库运行时）**：在 Python 尚未删除前，生成固定种子的虚构语料（中文、emoji、CR/LF、正文含独占一行 `---`、空发生时间、特殊空白、多链接顺序、撤回判断、多级版本），用一个小型开发脚本同时喂给 Python `Archive` 和 Blood 核心，比对：
  - 成功时磁盘 Markdown 文件逐字节一致；
  - 快照字段、`latest` 顺序、`needs_review` 结果一致；
  - 失败时两边都不改变已存在的目标文件。
  差分通过是 Phase 1 的出口条件；Phase 3 删除 Python 时一并删除差分脚本。
- **属性测试**：用 Blood 内建 property-based testing 随机生成合法记录与链接图，验证序列化/解析 roundtrip 恒成立，非法字段修改必被拒绝，任意输入下 `when` 中的换行不会生成非法文件。
- **跨实例并发与无覆盖发布**：两个独立 `Archive` 实例同时从同一版本派生修订，或 N 个并发写者争抢同一目标路径，断言恰好一个成功，其余收到冲突错误，已存在版本字节未改变，目录中无残留临时文件。
- **链接与重解析边界**：拒绝符号链接记录、硬链接到别处的记录（`nlink != 1`）、尾随斜杠绕过、大小写不同的路径嵌套、指向 app 的 junction；`.git` 为普通文件（worktree 形式）也拒绝。
- **桥与 WebView2 集成测试**：模拟取消/确认对话框与恶意 envelope（未知方法、错误字段类型、超长消息、错误 origin、重入消息），断言不进写盘逻辑；人为让宿主模拟 Blood trap，确认返回结果不确定提示且不崩溃。
- **安全与隐私人工验收**：断网打开档案；DevTools/地址导航尝试跳转外部 URL 被拦截；外部链接与新窗口不打开；将唯一虚构标记写入档案后，在软件目录、日志和崩溃输出中搜索不到该标记。

## 9. 分阶段实施与 Go / No-Go 门槛

每个阶段独立可验收；只有当前阶段门槛全部通过才进入下一阶段。前三个阶段均在独立分支或未提交工作区开发，**不拿真实私人档案做试验**。

### Phase 0：最小垂直 Spike（不改正式档案实现）

目标：用最小代码证明 Blood 0.0.26 在本机 Windows 工具链、WebView2 和文件安全语义上可行。

任务：

1. 安装/补齐 Clang 16+ 和 `lld-link.exe`（本机当前 PATH 中二者缺失，VS 2022 Community 与 VS 2019 BuildTools 已存在；优先通过 LLVM 官方发行或 Visual Studio Installer 的 C++ Clang 工具组件安装，装完重开 pwsh 验证）。
2. 按第 2.1 节校验并并排安装 Blood `0.0.26`，确认直接调用其 `bin\blood.exe --version` 为 `0.0.26`，manifest 写 `toolchain: "0.0.26"` 后不触发联网下载提示（CI/无人值守环境确认不会卡在交互确认上）。
3. 建一个最小临时 Spike（不放真实业务）：根包 `blood test` 通过，Blood `main` 调 C shim 打开 Win32 + WebView2 窗口，链接 `WebView2LoaderStatic.lib` 与系统库成功，`/SUBSYSTEM:WINDOWS` 生效。
4. 打通单次执行 C ABI 往返：中文 UTF-8 JSON 请求从页面发出，经 C `WM_APP` 到 Blood，再经 Blood 调 C `respond` 回到正确 Promise。验证 `blood_last_trap_code()` 检查路径。
5. 验证无覆盖原子改名并发原语（至少 32 个并发写者争同一目标，恰好 1 个成功，其余得到文件已存在/冲突错误）和 junction 物理路径解析。

Go / No-Go：以上 5 项全部通过才进入 Phase 1；任何一项阻塞，记录最小复现与原因，保留当前 Python 程序作为唯一正式可用入口，不改档案格式、不进入双栈维护。

### Phase 1：纯 Blood 档案核心与会话核心

- 落地 `package.blood`（先不含桌面 C FFI 或把 FFI 留在独立最小构建目标）、`core/archive.blood`、`app/session.blood` 及全部 Blood 测试。
- 跑通第 8.1 节全部等价用例、第 8.2 节差分测试、属性测试和并发/链接边界测试。
- 本阶段结束时不删除 Python 文件；现有 Python 版本仍可照常启动，避免半成品切换。

出口门槛：Blood 测试全绿 + Python/Blood 差分一致 + 真 Windows 并发与 junction 测试通过。

### Phase 2：原生 WebView2 宿主接入与默认入口切换

- 编写 `native/webview_host.c`、`main.blood` 和 `ui/bridge.ts`，把 `ui/main.tsx` 的桥调用切到 `bridge.ts` 并去掉 `pywebview` 全局引用。
- 补齐前端 `index.html` 与收紧后的 CSP，在 `package.blood` 接入 `ffi.windows`，完成 `scripts/build.ps1` 和 `.gitignore` 构建产物规则。
- 构建 `dist/MyLifeOS.exe` 并跑通：选址、初始化确认、新建 7 类记录、判断关联、修订与历史查看、待复核提示、搜索、切换档案、取消保留会话。
- 跑第 8.2 节全部桥集成与 WebView2 安全测试，以及 README 列出的完整用户流程和迁移恢复流程。

出口门槛：不安装 Python 依赖的干净用户环境下（可把 Python 从 PATH 移除验证），`dist/MyLifeOS.exe` 完整可用且旧档案直接打开。

### Phase 3：删除 Python 与文档收口

- 删除 `archive.py`、`MyLifeOS.pyw`、`test_archive.py`、`test_window.py`、`requirements.txt` 及开发期差分脚本；清理本地 `.runtime/`、`__pycache__/`。
- 清理 `.gitignore` 中的 `/.runtime/`，确认没有任何代码或文档残留 Python/pywebview 启动命令（迁移历史说明除外，并明确标注历史）。
- 更新 `README.md`：构建前置条件改为 Node/npm、pwsh 7、LLVM（Clang/lld-link）、固定版本 Blood 和系统 WebView2 Runtime；安装/启动改为 `scripts/build.ps1` 与 `dist/MyLifeOS.exe`；测试改为 `blood test`。
- 更新 `ARCHITECTURE.md`：目录树、`Desktop`/`Archive` 对应层改为 `app/session.blood` 与 `core/archive.blood`、桥与 FFI 信任边界、验收表指向 `*_tests.blood`，保留“第 1 版档案格式不变”的约束。
- `VISION.md` 的产品路线不因技术栈迁移而改变，本次无需修改。

出口门槛：

1. `rg -n "pywebview|pythonw|python -m|\.pyw|requirements\.txt|\.runtime" README.md ARCHITECTURE.md ui scripts package.blood main.blood core app native` 无结果；
2. 清空构建产物后只凭文档命令重新构建成功；
3. 全新构建的 `MyLifeOS.exe` 在移走源码仓库副本、断网的条件下仍能读取和修订独立档案副本；
4. 第 8.1、8.2 节全部自动化测试和隐私隔离检查通过。

## 10. 迁移后的 Blood 使用方向（不在本次迁移内实现）

迁移完成后，新增后端与领域能力默认全部用 Blood 编写：

- **v0.2 经历与求职引擎**：岗位说明拆解、相关经历检索、带精确版本出处的简历草稿和待补问题；无证据数字过滤、待复核依据拦截、私人备注与第三人身份脱敏规则都放 `core/`，不放进 TS 视图层。
- **档案维护 CLI**：复用 `core/archive.blood` 提供 `verify`（格式与引用完整性体检）、离线检索和纯文本/HTML 导出。它能作为“脱离图形界面也能读取档案”的长期独立工具。
- **测试与验证**：继续使用 Blood 属性测试和 `verify` 库模型检查修订/撤回/授权状态机。
- **AI 接入边界**：提示词组织、证据缺口分析、修改 diff 预览和分段授权确认全部用 Blood。因为 Blood 密码学/TLS 尚未经审计，未来公网模型 HTTPS 传输走 Windows WinHTTP 或经审计的外部进程接口；本地回环模型可走本机 HTTP。无论哪种，未获本人逐次确认不得向外发送片段，AI 建议未经预览确认不得写入档案。
- **UI 技术栈**：React/Pulse 继续承担视图，直到有独立理由且 Blood `pkg/ui` 在 Windows 上有充分 CI 与稳定性证据时再评估。

## 11. Git 批次与回滚策略

实施时遵守全局 Git 规范；**只有使用者明确要求提交时才执行 `git commit`**。各批次先核对 `git status` 和 `git diff` 范围，每批独立成立，使用工程变更记录式提交信息（正文列符号/配置/约束，不写文件名和用户侧套话）：

1. `feat(archive): 用 Blood 实现档案核心与会话规则`  
   包含固定工具链的 manifest、`core/`、`app/` 及对应测试；Python 旧实现仍可运行。
2. `feat(desktop): 用 Blood 和原生 WebView2 宿主替换桌面启动`  
   包含 Blood 入口、窄 C shim、`ui/bridge.ts`、前端桥调用切换、`scripts/build.ps1`、`.gitignore` 和新的构建/启动文档；这一批本身可编译出替代程序。
3. `refactor(desktop): 移除 Python 档案与 pywebview 依赖`  
   只删除 Python 实现/测试/依赖清单并收口 `ARCHITECTURE.md`、`README.md` 剩余引用。

回滚原则：

- Phase 0/1 失败：直接停在未合并的 Spike/核心分支，正式程序无变化。
- Phase 2 发现问题：切回 `MyLifeOS.pyw` 旧入口即可；两栈共用完全相同的第 1 版磁盘格式，不需要数据回滚。
- Phase 3 之后发现核心缺陷：用前一个独立 release 目录运行旧构建（软件目录与数据目录本就分离），旧程序仍能打开同一档案；若问题涉及写入语义，立即停止使用新版写入并仅使用已备份副本核验。

## 12. 主要风险登记

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| Blood pre-alpha 语法或标准库跨小版本不兼容 | 升级编译器导致无法构建 | 固定 `toolchain: "0.0.26"` 和独立安装目录；升级作为单独显式任务，全量测试通过后再改 pin；Windows 不依赖 `blood rewrite` |
| Windows Experimental 下的 FFI/回调/trap 行为差异 | 崩溃、请求悬挂或异常结果 | Phase 0 垂直 Spike；只由 UI 线程进入 Blood；单次执行 + 同步 C 回包；检查 `blood_last_trap_code()`；save 未确认结果提示核对档案 |
| 普通 `rename`/`write_atomic` 覆盖已有版本 | 历史版本被覆盖，破坏核心承诺 | 专门使用经并发测试的 Win32 无替换原子改名；陈旧 `previous` 校验；拒绝任何绕过的写路径 |
| 路径大小写、junction 或尾随分隔符绕过 | 私人档案写进软件或 Git 目录 | 原始路径与物理解析路径双重分段比较；真 Windows junction/hardlink 测试，不只用 `MemFs` |
| WebView2 消息重入或伪造来源 | 会话错乱或越权触发档案操作 | `WM_APP` 转发到 UI 线程 + `in_handler` 防重入 + 校验虚拟 origin + 方法白名单与输入上限 |
| 未审计的 Blood TLS 用于未来云端 AI | 私人内容泄露 | 本次迁移保持完全离线、桥 CSP `connect-src 'none'`；未来公网传输只用 WinHTTP/经审计边界并逐次授权 |
| GitHub 不显示 Blood 占比 | 与“语言条看到 Blood”的心理预期不一致 | 已在第 2.3 节明示；以 Python 归零、运行时纯原生和核心代码全部 Blood 化为验收标准 |
