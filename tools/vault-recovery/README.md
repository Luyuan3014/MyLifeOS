# MLV1 独立离线加密档案恢复工具与互通测试向量

本目录是 MyLifeOS 原生加密档案库（MLV1）的**独立、离线、只读源库恢复工具**及**跨端互通测试向量**集合。它不依赖 MyLifeOS 可执行程序、动态库、源码或运行环境，不在运行时访问网络，不修改源加密库，也不生成明文临时文件。

完整的二进制格式、密码学参数、路径语法、Unicode 15.0 冲突键算法、两遍验证流程和威胁/风险边界见仓库根目录的 [加密档案格式.md](../../加密档案格式.md)。本文档侧重离线环境准备、日常使用、测试与跨端验收操作。

> **仅使用虚构测试数据做测试。** 在开发、调试和验收本工具时，请只使用本目录 `vectors/` 自带的公开虚构向量或你自己用虚构内容生成的临时库，绝不要拿真实私人档案做实验。

## 1. 目录组成

| 路径 | 用途 |
| --- | --- |
| `vault_recovery.py` | 核心协议解析、密码/恢复密钥解锁、两遍全量认证与恢复、安全排他导出及交互式 CLI |
| `mlv1_writer.py` | 测试与向量专用的原子无覆盖写入辅助（对象先发布、头最后发布、追加记录不改头也不覆盖） |
| `generate_vectors.py` | 确定性公开虚构测试向量生成器与 `--check` 只读一致性核对工具 |
| `requirements.txt` | 锁定版本的第三方依赖：`argon2-cffi==25.1.0`、`cryptography==51.0.1` |
| `vectors/` | 已提交的小型确定性测试向量：`main-vault/`（N=4 + 2 个追加记录版本）、`new-vault/`（N=1）、`manifest.json` |
| `tests/` | 标准库 `unittest` 测试集（核心安全/负向用例与独立跨端互操作验收） |

第三方库职责明确，不自己实现密码算法：

- **AES-256-GCM**：`cryptography.hazmat.primitives.ciphers.aead.AESGCM`（底层为 OpenSSL）。
- **Argon2id v19**：`argon2.low_level.hash_secret_raw(..., type=Type.ID, version=19)`（底层为 Argon2 参考 C 实现）。

## 2. 离线依赖准备（联网准备机 → 离线恢复机）

### 2.1 前提

- Python **3.10+**（已在 Windows PowerShell 7.7.1 + Python 3.12.3 下完整测试；`venv` 与 `ensurepip` 为 Python 标准库自带，创建虚拟环境本身不需要联网）。
- 联网准备机最好与离线恢复机有**相同的操作系统、CPU 架构和 Python 次版本**（例如都是 Windows x64 + Python 3.12）。`cryptography` 与 `argon2-cffi-bindings`/`cffi` 含平台相关二进制 wheel，跨平台拷错 wheel 会无法安装。

### 2.2 第一步：在联网准备机下载离线 wheel 包

在 `tools/vault-recovery/` 目录中执行：

```powershell
# 进入本目录后执行（Windows PowerShell 7 示例）
python -m pip download --only-binary=:all: --dest wheels -r requirements.txt
```

- `--only-binary=:all:` 保证只下载预编译 `.whl` 文件，不下载 `.tar.gz` 源码包，因此**离线安装时不需要 Visual Studio / Rust / C 编译器**。
- 下载完成后，`wheels/` 中通常包含 `cryptography`、`argon2_cffi`、`argon2_cffi_bindings`、`cffi`（`cryptography` 51 与 `cffi` 2.x 需要）和 `pycparser` 的 wheel。
- 建议同时在准备机生成 SHA-256 校验清单，方便在离线机上核对介质拷贝未损坏：

```powershell
Get-ChildItem wheels\*.whl | Get-FileHash -Algorithm SHA256 |
    ForEach-Object { "$($_.Hash.ToLower())  $([IO.Path]::GetFileName($_.Path))" } |
    Set-Content -Encoding utf8NoBom wheels-sha256.txt
```

### 2.3 第二步：拷贝并通过离线安装介质恢复环境

1. 用可信 U 盘/移动硬盘把**整个 `tools/vault-recovery/` 文件夹**（含 `wheels/` 和 `wheels-sha256.txt`；不用带 `.venv/` 或 `__pycache__/`）复制到断网的离线恢复机。
2. 在离线恢复机的 `tools/vault-recovery/` 目录中核对哈希并离线安装：

```powershell
# Windows PowerShell（离线机器）
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --no-index --find-links wheels -r requirements.txt
```

macOS / Linux（在对应平台联网准备机同样用 `--only-binary=:all:` 下载 wheel 后执行）：

```sh
python3 -m venv .venv
./.venv/bin/python -m pip install --no-index --find-links wheels -r requirements.txt
```

- `--no-index` 显式禁止 pip 连接 PyPI 或任何包索引；即使依赖缺失也会直接报错退出，绝不会偷偷联网下载。
- `venv` 默认通过本地 `ensurepip` 捆绑 wheel 安装 pip，不访问网络；若使用 Python 被裁剪掉 `ensurepip` 的 Linux 发行版，请先用系统包管理器离线安装 `python3-venv`，或用官方 Python 安装介质自带的 pip wheel 引导后再创建环境。

## 3. 恢复操作（必须在交互终端运行）

假设虚拟环境建在 `tools/vault-recovery/.venv`。打开一个真实的 Windows Terminal / PowerShell / bash 交互窗口（**不要用重定向管道喂密码**），在 `tools/vault-recovery/` 目录下执行：

### 3.1 使用密码解锁（默认）

```powershell
# --auth password 是默认值，可以省略
.\.venv\Scripts\python.exe .\vault_recovery.py --auth password C:\path\to\encrypted-vault E:\private\brand-new-recovered
```

执行顺序：

1. 终端显示 `请输入档案密码（输入不回显）：`，直接键入密码后回车（屏幕不显示字符是正常的）。密码规则：至少 12 个 Unicode 码点、UTF-8 不超过 1024 字节、不含 NUL；不 trim、不做 NFC 归一化。
2. 终端在 stderr 打印**【明文风险警告】**，提醒你所有历史记录和附件将变成任何人可读的明文。
3. 只有当你精确输入 `确认导出明文` 并回车（首尾多一个空格也不行）后，工具才开始解密验证。输入其他任何文字或直接回车都会立即取消（退出码 `1`），磁盘上不留下任何东西。
4. 第一遍在内存里验证全部密文对象与路径规则（零明文写盘）；通过后第二遍复核源文件身份和内容、重新认证并直接排他写入目标目录。

### 3.2 使用恢复密钥解锁

```powershell
.\.venv\Scripts\python.exe .\vault_recovery.py --auth recovery C:\path\to\encrypted-vault E:\private\brand-new-recovered-by-rk
```

- 隐藏提示变为 `请输入恢复密钥（64 位小写 hex，输入不回显）：`。
- 必须粘贴/键入**严格 64 位小写十六进制字符**（例如 `a3...`）。大写字母、前后空格、`0x` 前缀、63 或 65 个字符都会在确认提示前直接拒绝。
- 之后的明文风险确认短语和两遍恢复流程与密码模式完全相同，导出结果逐字节一致。

### 3.3 严格纪律（用户必须知道）

- `output` 目标目录路径**在运行前必须不存在**。空目录、非空目录、同名普通文件、符号链接都会被拒绝；工具从不合并或覆盖已有目录。
- **不要把密码或恢复密钥写进命令行参数、环境变量、批处理脚本或重定向文件**。工具明确拒绝这些敏感参数，并在参数错误时不回显你传入的字符串；但操作系统自身的进程命令行查看工具仍可能看到你在命令行敲过的任何内容，所以从一开始就不要把秘密放命令行。
- 不要在自动云同步文件夹（如 OneDrive/Dropbox 同步根目录）、共享网络盘或多人可读目录下恢复明文。
- **目标父目录必须是受信任且由本次恢复独占的目录**（整个导出期间没有任何不可信进程在其中创建、改名、替换、硬链接或挂载重解析点）：POSIX 使用持有的 `dir_fd`（`O_DIRECTORY | O_NOFOLLOW`）做相对系统调用，Windows 对自建目录持有禁止删除/改名共享模式的目录句柄并在复用、写入、完成和回滚时逐层核验 `(st_dev, st_ino)` 与重解析属性；但“先按名 `stat` 核验再按名 `unlink`/`rmdir`”并非在所有操作系统上原子，只有把目标放在受信任且独占的父目录下才能消除这段残余竞态。若检测到目标父链或对象被替换，工具会拒绝继续写入后续明文。
- 回滚清理只删除能通过 `(dev, ino)` 身份、非重解析、非链接、`st_nlink == 1` 及完整父链核验证明为本次创建的文件和空目录（不使用递归删除、不引入明文暂存）。被替换、变成符号链接/重解析点/硬链接、身份未记录或已被移走的对象**一律不删除**，并抛出 `CleanupError` 明确警告：目标位置或被移动到的位置可能残留部分明文，需立即手动检查清理。若提示清理失败或发生断电/强杀，也请**假设目标目录可能残留部分明文并立即手动处理**（另见 `加密档案格式.md` 第 10 节的一般风险说明）。

## 4. 互通测试向量与跨端验收

### 4.1 直接提供给其他端使用的固定向量

`vectors/` 目录是已经提交好的静态测试数据，**其他端（Android/Kotlin、桌面原生等）不需要 Python 就能直接读取验收**：

- `vectors/main-vault/`：可完整恢复的迁移型向量。
  - 初始 `H`（`N = 4`）包含 `档案格式.md`、两条不同编号记录的首版（`0123456789abcdef.1.md` 经历、`fedcba9876543210.1.md` 待确认判断且关联前者）、嵌套中文路径二进制附件 `附件/原始样本/二进制 0-255.bin`（1,291 字节，包含 `0x00` 到 `0xFF` 全部字节值及控制字符/CRLF）。
  - `H` 外追加 2 个记录版本：`0123456789abcdef.2.md`（含真实 CRLF）与跳号的 `0123456789abcdef.7.md`。
  - 正确解锁后共导出 **6 个文件**（4 个记录版本、1 个附件、1 个说明）。
- `vectors/new-vault/`：初始 `H` 仅含 `档案格式.md` 的新建空库向量（`N = 1`，导出恰好 1 个文件）。
- `vectors/manifest.json`：UTF-8 无 BOM、LF 编码的机器可读期望结果和测试参数，关键字段：

| 字段 | 用途 |
| --- | --- |
| `argon2id` | 固定参数声明（`version:19, m_kib:65536, t:3, p:4, hash_len:32`） |
| `kdf_kat` | 两组已知答案：`password_utf8_hex` + `salt_hex` -> `k_hex`，直接喂给原生 Argon2id 核对实现参数单位与 UTF-8 字节处理 |
| `conflict_key_cases` | 固定 Unicode 15.0 冲突键测试：`segment` -> `key_utf8_hex`（含 `ΟΣ-Α`、`İ`、`ß`、`U+13A0`、`cafe\u0301`） |
| `vaults[].password_utf8_hex` | 密码的**精确 UTF-8 字节十六进制**。跨端喂给 Argon2 时优先使用这个字段解码出的字节，不要依赖源码字符串常量是否被编辑器归一化 |
| `vaults[].recovery_key_hex` | 64 位小写 hex 恢复密钥（公开测试值），解码 32 字节解开第二槽 `AAD = H || 0x52` |
| `vaults[].master_key_hex` | 公开测试用主密钥 `M`（公开向量专用），便于不经 KDF 直接核对对象封包与 HMAC ID |
| `vaults[].salt_hex` / `header_hex` / `password_slot_hex` / `recovery_slot_hex` | 精确头部各段字节，用于核对偏移、长度、AAD 和槽位封装结果 |
| `vaults[].initial_ids_hex` | 有序严格递增的原始 ID hex 列表 |
| `vaults[].objects[]` | 每个对象的 `path`、`kind`、`in_initial_h`、`id_hex`、`filename`、`packet_size`/`packet_sha256`、`content_size`/`content_sha256`、`content_base64`（完整期望明文） |

### 4.2 推荐的端到端跨端互操作验收方式

1. **他端加密 → 本工具恢复**：让 Android 端或桌面原生写入端用虚构数据生成一个 MLV1 加密目录（要求含中文密码、多版本记录和二进制附件），调用本目录 `vault_recovery.py`（密码或恢复密钥模式）导出到全新目录，逐字节比较导出的每个 Markdown 和附件是否与原始输入完全一致（文件名、历史版本数量、CRLF/换行字节、附件字节）。
2. **固定向量 → 他端恢复**：把 `vectors/main-vault/` 与 `vectors/new-vault/` 原样（或用脚本复制）交给被测恢复/解锁端，用对应密码 UTF-8 字节或恢复密钥解锁，核对解密出的对象集合、ID 与 `content_base64` 逐字节相等；若被测端是完整应用，可再交给应用自身的业务规则层验证说明与记录格式（独立物理恢复器不做业务改写）。
3. **负向互通**：在临时副本上做错密、截断、翻转密文/tag、删除 H 内对象、加入未知文件、放置 H 外附件、H 外伪造/损坏对象、NFC 归一化密码等测试，确认两端一律拒绝且不产生部分输出。

### 4.3 生成与核对向量命令

`generate_vectors.py` 使用公开固定种子产生确定性测试 nonce 与密钥，不访问 MyLifeOS 文件、不联网：

```powershell
# 在仓库任意位置，只读核对提交的向量与生成器完全一致（需已安装 requirements.txt 依赖）
python tools/vault-recovery/generate_vectors.py --check tools/vault-recovery/vectors

# 生成一份到全新目录（目标目录必须事先不存在；重复运行第二次会拒绝覆盖）
python tools/vault-recovery/generate_vectors.py --out D:\temp\new-vector-copy
```

`.gitattributes` 已把 `vectors/**/*.mlv` 和 `vectors/**/*.enc` 固定为 Git `binary` 属性，防止 Windows 检出时做 CRLF 换行转换而破坏密文。

## 5. 本地测试与已验证结果

测试只使用 Python 标准库 `unittest`，不需要额外安装 `pytest`。先按第 2 节安装好依赖，然后在本目录或仓库根目录执行：

```powershell
# 使用安装了依赖的解释器运行（例如 .venv 中的 python）
python -m unittest discover -s tools/vault-recovery/tests -v
```

覆盖范围：

- **正向恢复与字节一致**：密码/恢复密钥双方式解锁、跳号多版本记录、CRLF 文本、NFD 中文密码不归一化、嵌套中文路径二进制附件（含全部 256 字节值与内嵌 NUL）、0 字节空附件、4096 字节最长路径与 255 字节最长段（Windows 下经扩展长路径内部调用写出）、源库恢复前后逐字节不变、禁止任何网络 socket 调用下正常恢复。
- **密码与密钥拒绝**：错密码（含尾部多空格、NFC/NFD 不同形式）、错恢复密钥、恢复密钥大写/空白/`0x` 前缀/长度错误、同时或同时不给密码与恢复密钥、密码码点数/UTF-8 字节数/NUL 边界、Argon2id 固定参数 KAT；Windows `msvcrt.getwch` 产生的 UTF-16 代理对合并（含 emoji 密码与 11 码点+1 代理对恰为 12 码点边界、孤立/逆序代理拒绝）及经交互 CLI 解锁。
- **损坏与篡改**：头截断/多字节/魔数错/N=0/N 超限/ID 逆序/ID 翻转、初始与追加对象的密文/tag/nonce 位翻转、对象截断与尾部追加垃圾、超大稀疏文件预读拒绝、ID 复算不匹配（即使 GCM tag 有效也拒绝）。
- **完整性与追加规则**：H 内缺文件、缺头文件、H 外只允许合法记录（拒绝 H 外补说明和附件）、H 内缺失幽灵 ID、未知文件名/大写 hex/子目录/隐藏文件拒绝、追加版本不改 `vault.mlv`、同名版本原子防覆盖、头最后发布且失败不留残库、0 字节边界、记录版本合计 10,000 通过而 10,001 拒绝（附件不占名额）。
- **路径攻击与冲突**：大量 `../` 逃逸、反斜杠、绝对路径、盘符冒号、空段/点段、控制字符（Unicode `Cc` 含 C0、DEL、C1）、Windows 设备名（含 `CONIN$`/`CONOUT$`、带扩展名、`COM`/`LPT` 仅 `1..9` 与上标 `¹²³`、仅 ASCII 字母大小写折叠，`COM10` 与非 ASCII `ı` 折叠不误判）、首尾空格/结尾点、非法编号/版本格式、UTF-8 长度 4096/4097 边界；非 UTF-8、overlong、编码代理项、前导 BOM 拒绝（段内中部 U+FEFF 允许）；Unicode 15.0 固定冲突键与文件目录冲突拒绝；Unicode 15.0 逐码点冲突键固定向量（`ΟΣ-Α`、`İ`、`ß`/`ss`、Cherokee `U+13A0`）及 Unicode 15.0 运行时全码点表自校验。
- **链接、硬链接与目标安全**：对象和头文件外部硬链接（`st_nlink > 1`）、文件符号链接、根目录符号链接、Windows 目录联接（junction）根与库内重解析点拒绝、悬空符号链接目标拒绝；已有空目录/非空目录/普通文件拒绝、源目标互相包含拒绝、同名前缀兄弟目录不误伤、重复恢复拒绝覆盖。
- **并发变化与失败清理**：第一遍与第二遍之间篡改对象/加入未知文件拒绝、第二遍中途篡改未写对象触发全量自建明文回滚、写入中 `fsync` 失败（模拟磁盘满）自动清理干净、清理本身失败时抛 `CleanupError` 明确提示明文残留风险、测试向量生成失败不残留目录。
- **导出目录/文件身份与确定性替换（虚构数据、零随机时序）**：目录复用时子目录被替换为普通目录或符号链接/junction 拒绝写入后续明文且不删冒充目录；已写文件被同名新 inode 文件替换、被改为指向外部哨兵文件的符号链接或被硬链接（`nlink=2`）时回滚拒绝删除它们但仍清理其余可证明的本次文件；外部目标父目录本身被改名并以同名冒充父目录替换时拒绝把后续明文或删除操作落到冒充目录树；Windows 真实目录句柄在导出中阻止目录改名且正常返回后立即释放可改名；手工构造未记录身份/缺失/替换记录的 `_cleanup_created` 单元断言精确区分应删与拒删项。
- **CLI 安全**：子进程传入 `--password`、`--recovery-key` 等敏感参数时非零退出且 stdout/stderr **不含秘密字符串**、管道 stdin 与环境变量密码不被接受、非 TTY 拒绝；交互 mock 下验证严格顺序 `getpass -> 明文风险警告与确认 -> 全量验证`、确认短语错配/带空格/EOF 在解密前取消、密码与恢复密钥不出现在任何输出中。
- **互通向量测试**：独立不经工具封装调用 `hash_secret_raw`、`AESGCM` 和 `hmac` 核对清单内全部头字节、密钥槽、AAD、ID 和对象明文，检查向量目录没有多余文件、向量恢复逐字节一致、提交向量与生成器无漂移、生成器拒绝覆盖。

本机实测结果（Windows x64，PowerShell 7.7.1，Python 3.12.3，`cryptography 51.0.1`，`argon2-cffi 25.1.0`，提交 HEAD 干净 `git archive` 解出后同样全过）：

```text
Ran 45 tests in 42.547s
OK
```

（45 个测试方法 = 核心恢复测试类 30 个 + 导出身份与确定性替换测试类 9 个 + 互通向量测试类 6 个；内部包含上百个 `subTest` 子用例，单次完整运行约 38–44 秒。）

此外，在 Windows 上用临时外部 Win32 ConPTY 测试宿主（控制台代码页 65001，通过 `WriteConsoleInputW` 以 `VK_PACKET` 注入真实 `INPUT_RECORD` 键盘事件，被测 `vault_recovery.py` 不修改）对真实子进程 CLI 做了隐藏输入端到端验收，全部通过：

- 本仓库 `main-vault`（含 emoji `🔐` 与 NFD 组合符的中文密码）与 `new-vault` 分别用密码和恢复密钥完成真实终端恢复，秘密在终端输出中零回显，导出文件逐字节一致。
- 跨端互通样本（Android 端公开虚构向量 JSON，只读读取）在临时目录复原 `vault.mlv` 和全部 `.enc`（3 个初始对象含中文说明、记录、二进制附件，以及 1 个 H 外追加记录版本）：本工具 Python API 与真实终端 CLI 分别以密码和恢复密钥恢复均逐字节一致；反向用样本给定的固定 nonce/密钥经本工具加密函数重算的所有对象封包与 `vault.mlv` 字节与 Android 侧完全相等。
- 真实终端输入错密码：退出码 `1`，密码零回显，目标目录未创建。

## 6. 未由自动化完全覆盖的边界提示

- **实体键盘按键与仓库内常驻 TTY 自动化**：提交进仓库的单元测试通过模拟 TTY（`isatty=True`）与 `getpass.getpass` 替身验证 CLI 控制流（轻量跨平台），而上面的真实 ConPTY + `VK_PACKET` 键盘注入验证在临时外部测试宿主中完成（未常驻进仓库测试集）；未做真实物理按键硬件或实体输入法候选框点击测试。在正式依赖前可在自己的终端手动跑一次 `vectors/` 副本的恢复流程确认体感正常。
- **Linux / macOS 实机运行**：代码使用跨平台 `os.lstat`/`fstat`/`O_EXCL` 分支并在 POSIX 分支加上 `O_NOFOLLOW` 与 `0700`/`0600` 权限，但本机为 Windows，未在 Linux/macOS 实机上执行测试套件。
- **真实硬件断电/蓝屏与 NTFS 特权锁**：自动回滚逻辑通过模拟 `fsync` 失败和模拟删除锁定验证，真实物理断电中途残留的场景只能按规范第 10.4 节的风险模型防范（放在全盘加密盘上并在失败后手动核查清理）。
