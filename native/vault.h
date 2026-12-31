#ifndef MYLIFEOS_VAULT_H
#define MYLIFEOS_VAULT_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * MLV1 Windows 原生加密档案库（C11 + Windows CNG + Argon2id 官方参考实现）。
 *
 * 磁盘协议（跨端固定参数；字符串 UTF-8 无 BOM，不做 Unicode 归一化或 trim）：
 * - 扁平目录只含 vault.mlv 与若干 <64 小写 hex>.enc；未知项、子目录、链接/重解析点、可检测硬链接
 *   （nNumberOfLinks > 1）或非磁盘常规文件一律拒绝。
 * - 封包均为 AES-256-GCM：nonce12 || ciphertext || tag16，每次全新 CSPRNG nonce。M 32 字节、R 32 字节、
 *   salt 16 字节由 BCryptGenRandom 生成。
 * - K = Argon2id(password_utf8, salt16, t=3, m=65536 KiB, p=4, out=32, version=19)。创建密码按输入字符原样
 *   UTF-8 字节传入，不剥离也不添加 BOM（实际首字符为 U+FEFF 时保留其 EF BB BF 字节并计入码点数），
 *   禁止 NUL、<=1024 字节、Unicode 码点数 >=12；仅路径禁止前导 BOM。
 * - H = "MLV1"(4D 4C 56 31) || salt16 || uint32_be(N) || N 个原始 32 字节 ID（无符号字节严格递增，
 *   1<=N<=100000，仅初始对象入 H，后续追加不改 H）。总长 24+32*N+120 必须严格匹配文件大小。
 * - vault.mlv = H || wrapK(60B, AAD=H||0x50) || wrapR(60B, AAD=H||0x52)，wrap 明文均为 32 字节 M；
 *   头最后无覆盖发布。
 * - ID = HMAC-SHA256(key=HMAC-SHA256(key=M, data="MLV1-name"), data=相对路径 UTF-8)，物理文件名
 *   <ID 64小写hex>.enc；对象用 M 封包，AAD="MLV1"||salt16||原始ID32，明文=相对路径 UTF-8||0x00||原始字节。
 *   解密严格复算 ID。
 * - 路径总长 1..4096 UTF-8 字节、每段 1..255 字节，仅限 档案格式.md、<编号>.<版本>.md（编号 16 小写 hex，
 *   版本为无前导零十进制 1..9223372036854775807）及 附件/ 下安全多层相对路径（分隔符仅 /）。拒绝空段、
 *   段恰为 . 或 ..（允许 .hidden）、Unicode Cc 控制字符（C0 U+0000..001F、DEL U+007F、C1 U+0080..009F）、
 *   反斜杠、冒号与 Windows 非法字符（* ? " < > |）、设备名、段首/段尾空格（0x20）、段尾点、整条路径前导
 *   UTF-8 BOM（EF BB BF）及非法 UTF-8。库内恰有一个初始 档案格式.md。设备名判定：取段首个点前的基名并去掉
 *   其末尾 ASCII 空格，仅 ASCII 字母不分大小写，拒绝 CON、PRN、AUX、NUL、CONIN$、CONOUT$ 及 COM/LPT 后接
 *   1..9 或上标 ¹²³（U+00B9/U+00B2/U+00B3），含带扩展名。路径中间的 U+FEFF 是数据允许保留（仅禁止整条路径
 *   以 BOM 开头）。
 * - 冲突键（仅判重，绝不改存储路径字节）：每段 s 的键为 CK(s) = NFC_15.0( 对 NFC_15.0(s) 中每个 Unicode
 *   码点单独做无条件小写后拼接 )，段间以 / 连接。小写取固定 Unicode 15.0 单码点 chr(cp).lower() 结果
 *   （UnicodeData.txt 简单小写 + SpecialCasing.txt 非恒等无条件项 U+0130->0069 0307），不按 UTF-16 代码
 *   单元拆，不用上下文 Final_Sigma 或 full casefold，未映射码点不变。锚点：ΟΣ-Α->οσ-α、İ->i+U+0307、ß 与
 *   ss 不冲突、U+13A0->U+AB70。冲突键相等或一个键以段边界为前缀包含另一键（文件/目录冲突）均拒绝。
 * - 初始 H 之外只允许追加合法记录对象（不许补说明或附件）。加载时 H 内每个 ID 必须存在，且磁盘每个
 *   .enc 都必须通过 GCM、复算 ID、路径与冲突检查，否则整库拒绝。库内 编号.版本.md 记录版本总数（初始与
 *   追加合计）最多 10000（说明与附件不计入），H 的初始 N 仍限 1..100000；H 外无另设总对象额度。
 *
 * 威胁模型明示（协议固有边界）：
 * - MLV1 不防整库回滚到旧快照，也不防 H 之外新增 .enc 文件被删除（删除后重开表现为该追加记录消失而不
 *   报错）；H 内初始对象缺失、头被篡改、对象损坏或被换名均失败关闭。
 * - 对本地有磁盘写权限的攻击者，调用方需自行保留外部备份与恢复密钥。
 *
 * 所有权、线程与返回值约定：
 * - 所有 (ptr, len) 输入缓冲仅在单次调用期间借用，返回后不保留任何调用方指针；缓冲均由调用方分配与释放，
 *   敏感缓冲可用 mylifeos_vault_zero 清零。
 * - out_recovery_hex 由调用方提供，recovery_hex_cap 必须 >=64；成功写入恰好 64 个小写 hex 字符（无 NUL
 *   结尾），失败时清零 out_recovery_hex[0..recovery_hex_cap)。R 仅在创建/迁移返回一次，密码解锁不返回 R。
 * - 会话句柄为 >0 的 int64_t，支持多会话并发（全局表锁 + 每会话锁，线程安全）。close 后销毁 CNG 主密钥
 *   句柄并清零派生密钥与缓存明文；close 幂等。
 * - int32_t 返回函数：0 成功，>0 为 Win32 ERROR_* 或下方 MYLIFEOS_VAULT_ERR_* 码。int64_t 返回函数：成功
 *   返回 >=0 结果（create/unlock/migrate 返回 >0 句柄，count 返回条目数，name/data 返回字节数），失败返回
 *   -(错误码)。name/data 在 out_cap==0 时不写缓冲并返回所需字节数；0<out_cap<所需长度时返回
 *   -ERROR_INSUFFICIENT_BUFFER 且不写缓冲。
 * - 会话条目按相对路径 UTF-8 无符号字节升序排列，含库内全部文件对象（说明、记录、附件）；Blood 层按
 *   编号.版本.md 与 档案格式.md 筛选并自行校验说明及记录业务规则，引擎保留原始字节。
 * - reload 从磁盘重读 vault.mlv 与全部对象并完整认证，仅全部通过才替换会话视图；要求目录文件标识与
 *   vault.mlv 字节自会话打开以来未变，否则返回 MYLIFEOS_VAULT_ERR_CHANGED（保留旧视图）。
 * - append 发布前复核目录与头未变，原子无覆盖发布新 .enc（已存在返回 ERROR_FILE_EXISTS，绝不覆盖），
 *   再从磁盘重开解密逐字节核对，通过后才更新会话视图。临时文件只含密文封包，不产生明文临时文件，不向
 *   日志/参数/配置输出敏感内容。若创建/迁移中途失败，目标目录可能残留不完整密文，之后打开会失败关闭；
 *   调用方应废弃该目标换全新空目录重试，源目录始终不被改动。
 *
 * 构建接线（Blood 0.0.28 FFI 已验证）：
 * 1. 先运行 scripts/setup-vault-deps.ps1：下载 P-H-C/phc-winner-argon2 固定提交
 *    62358ba2123abd17fccf2a108a301d4b52c01a7c（tag 20190702），校验固定 zip SHA-256 后用 clang 编译静态库
 *    native/vendor/argon2/x64/argon2.lib（头文件目录 native/vendor/argon2/include）。
 *    脚本同时把 argon2.lib 与 vault.lib 编译为可复现静态库（native/vendor/argon2/x64/argon2.lib 与
 *    native/vendor/vault/vault.lib）；传入 -ExtraLibDirs vendor,dll/vendor 会把两份 .lib 一并复制到这些
 *    包内 vendor 目录，避免集成侧重复编写 C 编译接线。
 * 2. Blood 的 c_sources/lib_dirs/include_dirs 禁止 ../（仅限包内路径），跨目录包推荐沿用 publish.lib
 *    静态库模式。在调用 vault 的包的 Ffi.windows.Link 中合并追加：
 *      lib_dirs: "vendor"（保持已有 vendor 项）
 *      libs:     追加 "vault", "argon2", "bcrypt", "normaliz"（保留原有 "publish"/"host" 等）
 *    并把下方 11 个 "mylifeos_vault_*" 符号加入该包 Ffi.symbols（跨包引用时按现有 publish_no_replace
 *    规则加入 dll 导出 symbols 并保持 Dep allow_ffi: true）。无需 host.def 或 .def 导出；vault.c 自带
 *    #define A2_VISCTL 1 避免 argon2.h 的 __declspec(dllexport)。
 *    若直接在 native/package.blood（包内即 native 目录）接入，也可改走 c_sources: "vault.c"、
 *    include_dirs: "vendor/argon2/include"、lib_dirs: "vendor/argon2/x64"（此时勿重复链 vault.lib）。
 * 3. 纯 C：clang -std=c11 -O2 -I native -I native/vendor/argon2/include -c native/vault.c，链接
 *    argon2.lib bcrypt.lib normaliz.lib（kernel32/ucrt 默认链接）。
 *    注：冲突键 Unicode 15.0 小写静态区间表位于 native/vault_unicode_tables.h（随仓库分发，接入零额外
 *    步骤）；scripts/build-vault-tables.ps1 为可复现生成脚本，-Check 配合 -SourceDir（本地 UCD 目录）可离线校验。
 *
 * Blood extern service 绑定（参数均为切片或标量，无需 struct ABI；把 11 个符号加入 Ffi.symbols 及跨包导出列表）：
 *   pub shareable extern service VaultNative {
 *       fn create(dir: [u8], password: [u8], guide: [u8], mut recovery: [u8]) -> i64 = "mylifeos_vault_create"
 *       fn unlock_password(dir: [u8], password: [u8]) -> i64 = "mylifeos_vault_unlock_password"
 *       fn unlock_recovery(dir: [u8], hex: [u8]) -> i64 = "mylifeos_vault_unlock_recovery"
 *       fn migrate(src: [u8], dst: [u8], password: [u8], mut recovery: [u8]) -> i64 = "mylifeos_vault_migrate"
 *       fn close(session: i64) -> i32 = "mylifeos_vault_close"
 *       fn reload(session: i64) -> i32 = "mylifeos_vault_reload"
 *       fn count(session: i64) -> i64 = "mylifeos_vault_count"
 *       fn name(session: i64, index: u64, mut out: [u8]) -> i64 = "mylifeos_vault_name"
 *       fn data(session: i64, index: u64, mut out: [u8]) -> i64 = "mylifeos_vault_data"
 *       fn append(session: i64, name: [u8], data: [u8]) -> i32 = "mylifeos_vault_append"
 *       fn zero(mut p: [u8]) -> i32 = "mylifeos_vault_zero"
 *   }
 */

#define MYLIFEOS_VAULT_RECOVERY_HEX_BYTES 64u
#define MYLIFEOS_VAULT_MAX_PATH_BYTES 4096u
#define MYLIFEOS_VAULT_MAX_OBJECT_BYTES 268435456u /* 256 MiB */
#define MYLIFEOS_VAULT_MAX_INITIAL_OBJECTS 100000u
#define MYLIFEOS_VAULT_MAX_RECORD_VERSION 9223372036854775807ULL
#define MYLIFEOS_VAULT_PASSWORD_MIN_CODEPOINTS 12u
#define MYLIFEOS_VAULT_PASSWORD_MAX_BYTES 1024u

#define MYLIFEOS_VAULT_ERR_FORMAT 51801       /* vault.mlv 长度/魔数/N/ID 排序或封包结构非法 */
#define MYLIFEOS_VAULT_ERR_AUTH 51802         /* 密码错误、恢复密钥错误或头密钥槽 GCM 认证失败 */
#define MYLIFEOS_VAULT_ERR_OBJECT_AUTH 51803  /* 对象 GCM 认证失败或解密后复算 ID 不匹配 */
#define MYLIFEOS_VAULT_ERR_PATH 51804         /* 相对路径非法，或追加/非初始项不是合法记录名 */
#define MYLIFEOS_VAULT_ERR_DUPLICATE 51805    /* 路径冲突键相等或文件/目录前缀冲突 */
#define MYLIFEOS_VAULT_ERR_LAYOUT 51806       /* 库根未知项、缺 vault.mlv/初始对象/初始说明或归属非法 */
#define MYLIFEOS_VAULT_ERR_LINK 51807         /* 链接/重解析点、硬链接（链接数 > 1）或非磁盘常规文件 */
#define MYLIFEOS_VAULT_ERR_NOT_EMPTY 51808    /* 创建或迁移目标目录非空 */
#define MYLIFEOS_VAULT_ERR_OVERLAP 51809      /* 迁移源与目标相同、相互包含或真实路径/文件标识别名 */
#define MYLIFEOS_VAULT_ERR_PASSWORD 51810     /* 密码不满足创建策略，或解锁密码为空/超过 1024 字节 */
#define MYLIFEOS_VAULT_ERR_RECOVERY_HEX 51811 /* 恢复密钥不是严格 64 小写 hex 字符 */
#define MYLIFEOS_VAULT_ERR_SESSION 51812      /* 会话句柄无效或已关闭 */
#define MYLIFEOS_VAULT_ERR_RANGE 51813        /* 遍历索引越界 */
#define MYLIFEOS_VAULT_ERR_CHANGED 51814      /* 会话打开后库根目录标识或 vault.mlv 已改变 */
#define MYLIFEOS_VAULT_ERR_TOO_LARGE 51815    /* 单对象超 256 MiB、初始 N 超 100000 或记录版本合计超 10000 */
#define MYLIFEOS_VAULT_ERR_SOURCE_ITEM 51816  /* 迁移源含未知/非法项或缺少 档案格式.md */
#define MYLIFEOS_VAULT_ERR_VERIFY 51817       /* 追加读回或迁移重开逐字节核对失败 */
#define MYLIFEOS_VAULT_ERR_CRYPTO 51818       /* CNG / Argon2 / RNG 非认证类内部失败（不降级） */

/* 在已存在空非重解析目录 dir 创建空库：初始 H 仅含 档案格式.md（原始 guide 字节），N=1。 */
int64_t mylifeos_vault_create(
    const uint8_t *dir, size_t dir_len,
    const uint8_t *password, size_t password_len,
    const uint8_t *guide, size_t guide_len,
    uint8_t *out_recovery_hex, size_t recovery_hex_cap
);

/* 密码解锁并完整加载认证库目录（密码非空、<=1024 字节）。 */
int64_t mylifeos_vault_unlock_password(
    const uint8_t *dir, size_t dir_len,
    const uint8_t *password, size_t password_len
);

/* 恢复密钥解锁（严格 64 小写 hex 解码 32 原始字节直接解第二槽，不走 Argon2）。 */
int64_t mylifeos_vault_unlock_recovery(
    const uint8_t *dir, size_t dir_len,
    const uint8_t *recovery_hex, size_t recovery_hex_len
);

/* 把旧明文库完整迁移到互不包含且不别名的已存在空目录；源绝不改动；记录版本<=10000、初始 N<=100000；
   重开逐字节核对后返回会话。 */
int64_t mylifeos_vault_migrate(
    const uint8_t *src_dir, size_t src_dir_len,
    const uint8_t *dst_dir, size_t dst_dir_len,
    const uint8_t *password, size_t password_len,
    uint8_t *out_recovery_hex, size_t recovery_hex_cap
);

/* 关闭会话并清零释放密钥与缓存明文；幂等，始终返回 0。 */
int32_t mylifeos_vault_close(int64_t session);

/* 从磁盘重读并完整认证库内全部对象，全部通过才替换会话视图。 */
int32_t mylifeos_vault_reload(int64_t session);

/* 当前会话已认证视图中的文件对象总数（含说明、记录、附件），失败返回负错误码。 */
int64_t mylifeos_vault_count(int64_t session);

/* 读取第 index 条相对路径 UTF-8 字节；返回值约定见上方 int64_t 说明。 */
int64_t mylifeos_vault_name(int64_t session, uint64_t index, uint8_t *out, size_t out_cap);

/* 读取第 index 条原始文件字节；返回值约定见上方 int64_t 说明。 */
int64_t mylifeos_vault_data(int64_t session, uint64_t index, uint8_t *out, size_t out_cap);

/* 按相对文件名追加新记录（name 必须是合法 编号.版本.md，不许说明或附件），原子防覆盖并读回验证。 */
int32_t mylifeos_vault_append(
    int64_t session,
    const uint8_t *name, size_t name_len,
    const uint8_t *data, size_t data_len
);

/* 用 SecureZeroMemory 清零调用方敏感缓冲；ptr 为空且 len>0 返回 ERROR_INVALID_PARAMETER。 */
int32_t mylifeos_vault_zero(uint8_t *ptr, size_t len);

#ifdef __cplusplus
}
#endif

#endif
