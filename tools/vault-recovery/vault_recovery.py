"""Standalone, offline MLV1 encrypted archive recovery tool.

Depends only on Python stdlib, cryptography (AES-256-GCM) and argon2-cffi (Argon2id).
Never modifies the source vault, never writes plaintext temporary files, and never
accepts secrets through command-line arguments, environment variables or files.
"""

from __future__ import annotations

import argparse
from bisect import bisect_right
import ctypes
from ctypes import wintypes
import functools
import getpass
import hashlib
import hmac
import os
import re
import stat
import sys
import unicodedata
from dataclasses import dataclass

from argon2.low_level import Type, hash_secret_raw
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"MLV1"
NAME_DOMAIN = b"MLV1-name"
HEADER_NAME = "vault.mlv"
GUIDE_NAME = "档案格式.md"
ATTACHMENT_DIR = "附件"
CONFIRM_PHRASE = "确认导出明文"

KEY_LEN = 32
SALT_LEN = 16
NONCE_LEN = 12
TAG_LEN = 16
WRAP_LEN = NONCE_LEN + KEY_LEN + TAG_LEN

ARGON2_MEMORY_KIB = 65536
ARGON2_TIME_COST = 3
ARGON2_PARALLELISM = 4
ARGON2_VERSION = 19

MIN_PASSWORD_CHARS = 12
MAX_PASSWORD_BYTES = 1024
MAX_INITIAL_OBJECTS = 100000
MAX_RECORD_VERSIONS = 10000
MAX_CONTENT_BYTES = 268435456
MAX_PATH_BYTES = 4096
MAX_SEGMENT_BYTES = 255
MAX_RECORD_VERSION = 9223372036854775807

MIN_HEADER_BYTES = 24 + 32 + 2 * WRAP_LEN
MAX_HEADER_BYTES = 24 + 32 * MAX_INITIAL_OBJECTS + 2 * WRAP_LEN
MIN_PACKET_BYTES = NONCE_LEN + 1 + TAG_LEN
MAX_PACKET_BYTES = NONCE_LEN + MAX_PATH_BYTES + 1 + MAX_CONTENT_BYTES + TAG_LEN

OBJ_NAME_RE = re.compile(r"[0-9a-f]{64}\.enc")
RECORD_NAME_RE = re.compile(r"[0-9a-f]{16}\.[1-9][0-9]*\.md")
RECOVERY_HEX_RE = re.compile(r"[0-9a-f]{64}")
WINDOWS_FORBIDDEN_CHARS = frozenset('<>:"|?*\\/')
ASCII_UPPER_TABLE = str.maketrans("abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ")
WINDOWS_DEVICES = frozenset(
    {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", "COM¹", "COM²", "COM³", "LPT¹", "LPT²", "LPT³"}
    | {f"COM{i}" for i in range(1, 10)}
    | {f"LPT{i}" for i in range(1, 10)}
)


class VaultError(Exception):
    """Base error with a pre-sanitized, non-secret message safe for stderr."""


class FormatError(VaultError):
    pass


class AuthError(VaultError):
    pass


class PathSafetyError(VaultError):
    pass


class ConflictError(VaultError):
    pass


class IoSafetyError(VaultError):
    pass


class CleanupError(VaultError):
    pass


@dataclass(frozen=True)
class FileIdentity:
    dev: int
    ino: int
    size: int
    mtime_ns: int
    nlink: int


@dataclass(frozen=True)
class VaultHeader:
    salt: bytes
    initial_ids: tuple[bytes, ...]
    h_bytes: bytes
    password_slot: bytes
    recovery_slot: bytes


@dataclass(frozen=True)
class VerifiedEntry:
    filename: str
    object_id: bytes
    rel_path: str
    size: int
    sha256: bytes
    identity: FileIdentity


@dataclass(frozen=True)
class RecoverySummary:
    exported_files: int
    record_versions: int
    attachments: int
    total_bytes: int


@dataclass
class _CreatedDir:
    rel_key: str
    name: str
    parent_index: int | None
    path: str
    parent_path: str
    identity: tuple[int, int] | None = None
    handle: int | None = None  # POSIX dir_fd or Windows locked directory HANDLE


@dataclass
class _CreatedFile:
    rel_path: str
    name: str
    parent_index: int
    path: str
    identity: tuple[int, int] | None = None  # (st_dev, st_ino) captured from fstat right after O_EXCL open


def _dir_key(st: os.stat_result) -> tuple[int, int]:
    return (st.st_dev, st.st_ino)


@functools.lru_cache(maxsize=1)
def _win_kernel32():
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateFileW.argtypes = [
        wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p,
        wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
    ]
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    kernel32.GetFileInformationByHandle.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
    kernel32.GetFileInformationByHandle.restype = wintypes.BOOL
    return kernel32


def _win_handle_ino(handle: int) -> int:
    class _ByHandleInfo(ctypes.Structure):
        _fields_ = [
            ("attr", wintypes.DWORD), ("ctime", wintypes.FILETIME), ("atime", wintypes.FILETIME),
            ("mtime", wintypes.FILETIME), ("vol", wintypes.DWORD), ("size_hi", wintypes.DWORD),
            ("size_lo", wintypes.DWORD), ("nlinks", wintypes.WORD), ("ino_hi", wintypes.DWORD),
            ("ino_lo", wintypes.DWORD),
        ]

    info = _ByHandleInfo()
    if not _win_kernel32().GetFileInformationByHandle(wintypes.HANDLE(handle), ctypes.byref(info)):
        raise IoSafetyError("读取目录句柄身份失败。")
    return (info.ino_hi << 32) | info.ino_lo


def _open_dir_handle(
    path: str,
    expected_key: tuple[int, int],
    dir_fd: int | None = None,
) -> int:
    """Open and hold a directory handle bound to expected (dev, ino).

    Windows opens with FILE_FLAG_BACKUP_SEMANTICS and share mode FILE_SHARE_READ only,
    which prevents rename/delete of the directory while held. POSIX opens O_DIRECTORY|O_NOFOLLOW
    so dir_fd-relative syscalls stay pinned to the original directory inode.
    """
    if os.name == "nt":
        kernel32 = _win_kernel32()
        h = kernel32.CreateFileW(_native_path(path), 0x80000000, 1, None, 3, 0x02000000, None)
        invalid = ctypes.c_void_p(-1).value
        if not h or h == invalid:
            raise IoSafetyError("无法以安全共享模式打开目录句柄（可能被占用或替换）。")
        try:
            st = os.lstat(_native_path(path))
            _check_dir_stat(st)
            if _win_handle_ino(h) != expected_key[1] or _dir_key(st) != expected_key:
                raise IoSafetyError("打开目录句柄的身份与创建记录不一致。")
            return int(h)
        except BaseException:
            kernel32.CloseHandle(wintypes.HANDLE(h))
            raise
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags, dir_fd=dir_fd) if dir_fd is not None else os.open(_native_path(path), flags)
    try:
        st = os.fstat(fd)
        _check_dir_stat(st)
        if _dir_key(st) != expected_key:
            raise IoSafetyError("打开目录句柄的身份与创建记录不一致。")
        return fd
    except BaseException:
        os.close(fd)
        raise


def _dir_handle_ino(handle: int) -> int:
    if os.name == "nt":
        return _win_handle_ino(handle)
    st = os.fstat(handle)
    _check_dir_stat(st)
    return st.st_ino


def _release_dir_handles(created_dirs: list[_CreatedDir]) -> None:
    for rec in reversed(created_dirs):
        h = rec.handle
        if h is None:
            continue
        rec.handle = None
        try:
            if os.name == "nt":
                _win_kernel32().CloseHandle(wintypes.HANDLE(h))
            else:
                os.close(h)
        except OSError:
            pass


def _verify_dir_chain(
    created_dirs: list[_CreatedDir],
    dir_index: int,
    external_parent_key: tuple[int, int],
    external_parent_path: str,
) -> None:
    """Verify external parent and every directory from root down to dir_index by identity.

    Checks non-reparse directory type, recorded (dev, ino) along the live path chain, and
    that any held handle still refers to the same inode. Directory mtime/size/nlink are
    deliberately not compared because writing children legitimately changes them.
    """
    try:
        pst = os.lstat(_native_path(external_parent_path))
    except OSError as exc:
        raise IoSafetyError("目标外部父目录不可访问，拒绝写入或清理。") from exc
    _check_dir_stat(pst)
    if _dir_key(pst) != external_parent_key:
        raise IoSafetyError("目标外部父目录身份已变化（可能被替换）。")

    chain: list[_CreatedDir] = []
    idx: int | None = dir_index
    while idx is not None:
        rec = created_dirs[idx]
        chain.append(rec)
        idx = rec.parent_index
    for rec in reversed(chain):
        try:
            st = os.lstat(_native_path(rec.path))
        except OSError as exc:
            raise IoSafetyError("导出目录路径丢失或已被移动/替换，拒绝继续。") from exc
        _check_dir_stat(st)
        if rec.identity is None or _dir_key(st) != rec.identity:
            raise IoSafetyError("导出目录身份已变化或被替换，拒绝继续。")
        if rec.handle is not None:
            try:
                hino = _dir_handle_ino(rec.handle)
            except OSError as exc:
                raise IoSafetyError("导出目录句柄状态异常。") from exc
            if hino != rec.identity[1]:
                raise IoSafetyError("导出目录句柄与记录身份不一致。")


def _create_or_reuse_subdir(
    created_dirs: list[_CreatedDir],
    dir_index_by_key: dict[str, int],
    parent_index: int,
    seg: str,
    external_parent_key: tuple[int, int],
    external_parent_path: str,
) -> int:
    parent_rel = created_dirs[parent_index].rel_key
    rel_key = f"{parent_rel}/{seg}" if parent_rel else seg
    existing = dir_index_by_key.get(rel_key)
    if existing is not None:
        # Reuse only after full parent-chain and directory identity verification.
        _verify_dir_chain(created_dirs, existing, external_parent_key, external_parent_path)
        return existing

    _verify_dir_chain(created_dirs, parent_index, external_parent_key, external_parent_path)
    parent_rec = created_dirs[parent_index]
    cur_path = os.path.join(parent_rec.path, seg)
    if os.name != "nt" and parent_rec.handle is not None:
        os.mkdir(seg, 0o700, dir_fd=parent_rec.handle)
    else:
        os.mkdir(_native_path(cur_path), 0o700)
    rec = _CreatedDir(
        rel_key=rel_key,
        name=seg,
        parent_index=parent_index,
        path=cur_path,
        parent_path=parent_rec.path,
    )
    idx = len(created_dirs)
    created_dirs.append(rec)
    st = os.lstat(_native_path(cur_path))
    _check_dir_stat(st)
    rec.identity = _dir_key(st)
    parent_fd = parent_rec.handle if (os.name != "nt" and parent_rec.handle is not None) else None
    rec.handle = _open_dir_handle(seg if parent_fd is not None else cur_path, rec.identity, dir_fd=parent_fd)
    dir_index_by_key[rel_key] = idx
    _verify_dir_chain(created_dirs, idx, external_parent_key, external_parent_path)
    return idx


def _check_key32(key: bytes, label: str = "密钥") -> None:
    if not isinstance(key, bytes) or len(key) != KEY_LEN:
        raise FormatError(f"{label}长度必须为 32 字节。")


def password_bytes(password: str) -> bytes:
    """Validate password policy and return exact UTF-8 bytes (no BOM, trim or NFC)."""
    if not isinstance(password, str):
        raise FormatError("密码格式无效。")
    try:
        # Windows getpass (msvcrt.getwch) yields supplementary characters (e.g. emoji) as two
        # separate UTF-16 surrogate code units in str. Re-join adjacent surrogate pairs into
        # scalar code points so code-point count and UTF-8 match Android/POSIX terminals.
        # This is NOT Unicode normalization and does not touch BMP characters. Unpaired
        # surrogates still fail strict utf-16-le decode below and are rejected.
        scalars = password.encode("utf-16-le", errors="surrogatepass").decode("utf-16-le", errors="strict")
        raw = scalars.encode("utf-8", errors="strict")
    except UnicodeError as exc:
        raise FormatError("密码不是有效的 Unicode 字符串。") from exc
    if "\x00" in scalars or len(scalars) < MIN_PASSWORD_CHARS or not (1 <= len(raw) <= MAX_PASSWORD_BYTES):
        raise FormatError("密码须至少 12 个 Unicode 码点、UTF-8 不超过 1024 字节且不含 NUL。")
    return raw


def derive_password_key(password: str, salt: bytes) -> bytes:
    if not isinstance(salt, bytes) or len(salt) != SALT_LEN:
        raise FormatError("盐长度必须为 16 字节。")
    secret = password_bytes(password)
    return hash_secret_raw(
        secret=secret,
        salt=salt,
        time_cost=ARGON2_TIME_COST,
        memory_cost=ARGON2_MEMORY_KIB,
        parallelism=ARGON2_PARALLELISM,
        hash_len=KEY_LEN,
        type=Type.ID,
        version=ARGON2_VERSION,
    )


def decode_recovery_key(text: str) -> bytes:
    if not isinstance(text, str) or not RECOVERY_HEX_RE.fullmatch(text):
        raise FormatError("恢复密钥须严格为 64 位小写十六进制字符。")
    return bytes.fromhex(text)


def wrap_master_key(master_key: bytes, wrapping_key: bytes, aad: bytes, nonce: bytes | None = None) -> bytes:
    _check_key32(master_key, "主密钥")
    _check_key32(wrapping_key, "封装密钥")
    nonce = os.urandom(NONCE_LEN) if nonce is None else nonce
    if not isinstance(nonce, bytes) or len(nonce) != NONCE_LEN:
        raise FormatError("nonce 长度必须为 12 字节。")
    return nonce + AESGCM(wrapping_key).encrypt(nonce, master_key, aad)


def unwrap_master_key(packet: bytes, wrapping_key: bytes, aad: bytes) -> bytes:
    _check_key32(wrapping_key, "封装密钥")
    if not isinstance(packet, bytes) or len(packet) != WRAP_LEN:
        raise FormatError("密钥槽长度必须为 60 字节。")
    try:
        master = AESGCM(wrapping_key).decrypt(packet[:NONCE_LEN], packet[NONCE_LEN:], aad)
    except (InvalidTag, ValueError) as exc:
        raise AuthError("密码或恢复密钥不正确，或密钥槽认证失败。") from exc
    _check_key32(master, "解封装主密钥")
    return master


def compute_object_id(master_key: bytes, rel_path: str) -> bytes:
    """Pure HMAC-SHA256 chain over exact UTF-8 path bytes (path grammar checked separately)."""
    _check_key32(master_key, "主密钥")
    name_key = hmac.new(master_key, NAME_DOMAIN, hashlib.sha256).digest()
    return hmac.new(name_key, rel_path.encode("utf-8", errors="strict"), hashlib.sha256).digest()


def object_aad(salt: bytes, object_id: bytes) -> bytes:
    if len(salt) != SALT_LEN or len(object_id) != KEY_LEN:
        raise FormatError("对象 AAD 参数长度无效。")
    return MAGIC + salt + object_id


def _validate_segment(seg: str) -> None:
    if not seg or seg in (".", ".."):
        raise PathSafetyError("路径含空段或点段。")
    if len(seg.encode("utf-8", errors="strict")) > MAX_SEGMENT_BYTES:
        raise PathSafetyError("路径段超过 255 字节。")
    if seg[0] == " " or seg[-1] == " " or seg.endswith("."):
        raise PathSafetyError("路径段首尾不得为空格或结尾点。")
    for ch in seg:
        if unicodedata.category(ch) == "Cc" or ch in WINDOWS_FORBIDDEN_CHARS:
            raise PathSafetyError("路径含控制字符或 Windows 禁用字符。")
    # Basename before first '.', strip trailing ASCII spaces only, ASCII-only case folding
    # (non-ASCII letters such as U+0131 are never folded to ASCII).
    stem = seg.split(".", 1)[0].rstrip(" ").translate(ASCII_UPPER_TABLE)
    if stem in WINDOWS_DEVICES:
        raise PathSafetyError("路径含 Windows 保留设备名。")


def validate_relative_path(rel_path: str) -> str:
    """Validate physical MLV1 relative path; returns 'guide', 'record' or 'attachment'."""
    if not isinstance(rel_path, str) or not rel_path or "\\" in rel_path or "\x00" in rel_path:
        raise PathSafetyError("相对路径为空或含反斜杠/NUL。")
    try:
        raw = rel_path.encode("utf-8", errors="strict")
    except UnicodeEncodeError as exc:
        raise PathSafetyError("相对路径不是有效 UTF-8。") from exc
    if len(raw) > MAX_PATH_BYTES or raw.startswith(b"\xef\xbb\xbf"):
        raise PathSafetyError("相对路径超过 4096 字节或带 BOM。")
    parts = rel_path.split("/")
    for seg in parts:
        _validate_segment(seg)
    if rel_path == GUIDE_NAME:
        return "guide"
    if len(parts) == 1:
        match = RECORD_NAME_RE.fullmatch(rel_path)
        if match:
            version = int(rel_path[17:-3])
            if version <= MAX_RECORD_VERSION:
                return "record"
        raise PathSafetyError("记录文件名非法。")
    if parts[0] == ATTACHMENT_DIR and len(parts) >= 2:
        return "attachment"
    raise PathSafetyError("路径不在允许的根说明、记录版本或附件目录内。")


# Generated from Python unicodedata 15.0.0 (Unicode 15.0.0).
# 1-to-1 unconditional lowercase runs: (start_cp, end_cp, stride, delta); count=177.
_U15_LOWER_RANGES = (
    (65,90,1,32),(192,214,1,32),(216,222,1,32),(256,302,2,1),
    (306,310,2,1),(313,327,2,1),(330,374,2,1),(376,376,1,-121),
    (377,381,2,1),(385,385,1,210),(386,388,2,1),(390,390,1,206),
    (391,391,2,1),(393,394,1,205),(395,395,3,1),(398,398,1,79),
    (399,399,1,202),(400,400,1,203),(401,401,2,1),(403,403,1,205),
    (404,404,2,207),(406,406,1,211),(407,407,1,209),(408,408,4,1),
    (412,412,1,211),(413,413,2,213),(415,415,1,214),(416,420,2,1),
    (422,422,1,218),(423,423,2,1),(425,425,3,218),(428,428,2,1),
    (430,430,1,218),(431,431,2,1),(433,434,1,217),(435,437,2,1),
    (439,439,1,219),(440,444,4,1),(452,452,1,2),(453,453,2,1),
    (455,455,1,2),(456,456,2,1),(458,458,1,2),(459,475,2,1),
    (478,494,2,1),(497,497,1,2),(498,500,2,1),(502,502,1,-97),
    (503,503,1,-56),(504,542,2,1),(544,544,2,-130),(546,562,2,1),
    (570,570,1,10795),(571,571,2,1),(573,573,1,-163),(574,574,3,10792),
    (577,577,2,1),(579,579,1,-195),(580,580,1,69),(581,581,1,71),
    (582,590,2,1),(880,882,2,1),(886,886,9,1),(895,895,7,116),
    (902,902,2,38),(904,906,1,37),(908,908,2,64),(910,911,1,63),
    (913,929,1,32),(931,939,1,32),(975,975,9,8),(984,1006,2,1),
    (1012,1012,3,-60),(1015,1015,2,1),(1017,1017,1,-7),(1018,1018,3,1),
    (1021,1023,1,-130),(1024,1039,1,80),(1040,1071,1,32),(1120,1152,2,1),
    (1162,1214,2,1),(1216,1216,1,15),(1217,1229,2,1),(1232,1326,2,1),
    (1329,1366,1,48),(4256,4293,1,7264),(4295,4301,6,7264),(5024,5103,1,38864),
    (5104,5109,1,8),(7312,7354,1,-3008),(7357,7359,1,-3008),(7680,7828,2,1),
    (7838,7838,2,-7615),(7840,7934,2,1),(7944,7951,1,-8),(7960,7965,1,-8),
    (7976,7983,1,-8),(7992,7999,1,-8),(8008,8013,1,-8),(8025,8031,2,-8),
    (8040,8047,1,-8),(8072,8079,1,-8),(8088,8095,1,-8),(8104,8111,1,-8),
    (8120,8121,1,-8),(8122,8123,1,-74),(8124,8124,12,-9),(8136,8139,1,-86),
    (8140,8140,12,-9),(8152,8153,1,-8),(8154,8155,1,-100),(8168,8169,1,-8),
    (8170,8171,1,-112),(8172,8172,12,-7),(8184,8185,1,-128),(8186,8187,1,-126),
    (8188,8188,298,-9),(8486,8486,4,-7517),(8490,8490,1,-8383),(8491,8491,7,-8262),
    (8498,8498,46,28),(8544,8559,1,16),(8579,8579,819,1),(9398,9423,1,26),
    (11264,11311,1,48),(11360,11360,2,1),(11362,11362,1,-10743),(11363,11363,1,-3814),
    (11364,11364,3,-10727),(11367,11371,2,1),(11373,11373,1,-10780),(11374,11374,1,-10749),
    (11375,11375,1,-10783),(11376,11376,2,-10782),(11378,11381,3,1),(11390,11391,1,-10815),
    (11392,11490,2,1),(11499,11501,2,1),(11506,42560,31054,1),(42562,42604,2,1),
    (42624,42650,2,1),(42786,42798,2,1),(42802,42862,2,1),(42873,42875,2,1),
    (42877,42877,1,-35332),(42878,42886,2,1),(42891,42891,2,1),(42893,42893,3,-42280),
    (42896,42898,2,1),(42902,42920,2,1),(42922,42922,1,-42308),(42923,42923,1,-42319),
    (42924,42924,1,-42315),(42925,42925,1,-42305),(42926,42926,2,-42308),(42928,42928,1,-42258),
    (42929,42929,1,-42282),(42930,42930,1,-42261),(42931,42931,1,928),(42932,42946,2,1),
    (42948,42948,1,-48),(42949,42949,1,-42307),(42950,42950,1,-35384),(42951,42953,2,1),
    (42960,42966,6,1),(42968,42997,29,1),(65313,65338,1,32),(66560,66599,1,40),
    (66736,66771,1,40),(66928,66938,1,39),(66940,66954,1,39),(66956,66962,1,39),
    (66964,66965,1,39),(68736,68786,1,64),(71840,71871,1,32),(93760,93791,1,32),
    (125184,125217,1,34),
)
_U15_LOWER_SPECIAL = { 0x130: 'i̇' }

_U15_LOWER_STARTS = tuple(row[0] for row in _U15_LOWER_RANGES)


def _u15_lower_char(ch: str) -> str:
    cp = ord(ch)
    special = _U15_LOWER_SPECIAL.get(cp)
    if special is not None:
        return special
    idx = bisect_right(_U15_LOWER_STARTS, cp) - 1
    if idx >= 0:
        start, end, stride, delta = _U15_LOWER_RANGES[idx]
        if start <= cp <= end and (cp - start) % stride == 0:
            return chr(cp + delta)
    return ch


def segment_conflict_key(seg: str) -> str:
    """Unicode 15.0 key: NFC(concat(unconditional_lower_per_codepoint(NFC(seg)))).

    Uses a frozen Unicode 15.0.0 table rather than str.lower() (whose result varies
    by Python Unicode version and is context-sensitive for e.g. Greek final sigma).
    Unicode Normalization Stability Policy keeps NFC stable across versions.
    """
    nfc = unicodedata.normalize("NFC", seg)
    lowered = "".join(_u15_lower_char(ch) for ch in nfc)
    return unicodedata.normalize("NFC", lowered)


def validate_path_set(rel_paths: list[str]) -> None:
    """Reject duplicate, conflict-key-colliding and file-vs-directory conflicting paths.

    Original relative paths and bytes are never rewritten. 'ß' and 'ss' do not collide.
    """
    normalized = sorted(tuple(segment_conflict_key(seg) for seg in path.split("/")) for path in rel_paths)
    for left, right in zip(normalized, normalized[1:]):
        if left == right:
            raise PathSafetyError("路径存在重复或 Unicode 15.0 冲突键折叠冲突。")
        if len(right) > len(left) and right[: len(left)] == left:
            raise PathSafetyError("路径存在文件与目录冲突。")


def encrypt_object_packet(
    master_key: bytes,
    salt: bytes,
    rel_path: str,
    content: bytes,
    nonce: bytes | None = None,
) -> tuple[bytes, bytes]:
    _check_key32(master_key, "主密钥")
    validate_relative_path(rel_path)
    if not isinstance(content, bytes) or len(content) > MAX_CONTENT_BYTES:
        raise FormatError("对象原始内容超过 268435456 字节上限。")
    object_id = compute_object_id(master_key, rel_path)
    nonce = os.urandom(NONCE_LEN) if nonce is None else nonce
    if not isinstance(nonce, bytes) or len(nonce) != NONCE_LEN:
        raise FormatError("nonce 长度必须为 12 字节。")
    plaintext = rel_path.encode("utf-8") + b"\x00" + content
    ciphertext_tag = AESGCM(master_key).encrypt(nonce, plaintext, object_aad(salt, object_id))
    return object_id, nonce + ciphertext_tag


def decrypt_object_packet(master_key: bytes, salt: bytes, object_id: bytes, packet: bytes) -> tuple[str, bytes]:
    _check_key32(master_key, "主密钥")
    if len(salt) != SALT_LEN or len(object_id) != KEY_LEN:
        raise FormatError("对象参数长度无效。")
    if not isinstance(packet, bytes) or not (MIN_PACKET_BYTES <= len(packet) <= MAX_PACKET_BYTES):
        raise FormatError("密文对象长度超出协议范围。")
    try:
        plaintext = AESGCM(master_key).decrypt(packet[:NONCE_LEN], packet[NONCE_LEN:], object_aad(salt, object_id))
    except (InvalidTag, ValueError) as exc:
        raise AuthError("密文对象认证失败或已损坏。") from exc
    sep = plaintext.find(b"\x00")
    if sep < 0:
        raise FormatError("对象明文缺少 NUL 分隔符。")
    path_bytes = plaintext[:sep]
    content = plaintext[sep + 1 :]
    if len(content) > MAX_CONTENT_BYTES:
        raise FormatError("对象原始内容超过大小上限。")
    if not path_bytes or len(path_bytes) > MAX_PATH_BYTES or path_bytes.startswith(b"\xef\xbb\xbf"):
        raise PathSafetyError("对象路径长度非法或带 BOM。")
    try:
        rel_path = path_bytes.decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise PathSafetyError("对象路径不是有效 UTF-8。") from exc
    validate_relative_path(rel_path)
    if not hmac.compare_digest(compute_object_id(master_key, rel_path), object_id):
        raise FormatError("对象 ID 与解密路径复算结果不一致。")
    return rel_path, content


def parse_vault_header(data: bytes) -> VaultHeader:
    if not isinstance(data, bytes) or not (MIN_HEADER_BYTES <= len(data) <= MAX_HEADER_BYTES):
        raise FormatError("头文件总长超出允许范围。")
    if data[:4] != MAGIC:
        raise FormatError("头文件魔数不是 MLV1。")
    salt = data[4:20]
    count = int.from_bytes(data[20:24], "big")
    if not (1 <= count <= MAX_INITIAL_OBJECTS):
        raise FormatError("初始对象数量 N 必须在 1 至 100000 之间。")
    h_len = 24 + 32 * count
    if len(data) != h_len + 2 * WRAP_LEN:
        raise FormatError("头文件总长与 N 不一致。")
    ids = tuple(data[24 + 32 * i : 24 + 32 * (i + 1)] for i in range(count))
    if any(left >= right for left, right in zip(ids, ids[1:])):
        raise FormatError("初始对象 ID 必须按无符号字节严格递增。")
    return VaultHeader(
        salt=salt,
        initial_ids=ids,
        h_bytes=data[:h_len],
        password_slot=data[h_len : h_len + WRAP_LEN],
        recovery_slot=data[h_len + WRAP_LEN :],
    )


def unlock_master_key(
    header: VaultHeader,
    *,
    password: str | None = None,
    recovery_key: str | None = None,
) -> bytes:
    if (password is None) == (recovery_key is None):
        raise FormatError("必须且只能提供密码或恢复密钥之一。")
    if password is not None:
        key = derive_password_key(password, header.salt)
        return unwrap_master_key(header.password_slot, key, header.h_bytes + b"P")
    raw_recovery = decode_recovery_key(recovery_key)
    return unwrap_master_key(header.recovery_slot, raw_recovery, header.h_bytes + b"R")


def _is_link_or_reparse(st: os.stat_result) -> bool:
    attrs = getattr(st, "st_file_attributes", 0) or 0
    return stat.S_ISLNK(st.st_mode) or bool(attrs & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0))


def _identity(st: os.stat_result) -> FileIdentity:
    return FileIdentity(st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_nlink)


def _native_path(path: str) -> str:
    # Windows long-path form avoids MAX_PATH for protocol-valid long relative paths;
    # it is only used for syscalls and never changes stored or exported path strings.
    if os.name == "nt":
        full = os.path.abspath(path)
        return full if full.startswith("\\\\?\\") else "\\\\?\\" + full
    return path


def _check_regular_stat(st: os.stat_result) -> None:
    if _is_link_or_reparse(st) or not stat.S_ISREG(st.st_mode) or st.st_nlink != 1:
        raise IoSafetyError("拒绝链接、重解析点、硬链接或非普通文件。")


def _check_dir_stat(st: os.stat_result) -> None:
    if _is_link_or_reparse(st) or not stat.S_ISDIR(st.st_mode):
        raise IoSafetyError("拒绝链接、重解析点或非目录路径。")


def _read_verified_file(
    path: str,
    expected: FileIdentity,
    min_size: int,
    max_size: int,
) -> bytes:
    native = _native_path(path)
    try:
        lst = os.lstat(native)
    except OSError as exc:
        raise IoSafetyError("无法读取库内文件。") from exc
    _check_regular_stat(lst)
    if _identity(lst) != expected:
        raise IoSafetyError("文件身份或元数据已变化。")
    if not (min_size <= lst.st_size <= max_size):
        raise FormatError("文件大小超出协议允许范围。")

    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = None
    try:
        fd = os.open(native, flags)
        fst = os.fstat(fd)
        _check_regular_stat(fst)
        if _identity(fst) != expected:
            raise IoSafetyError("文件打开前后身份不一致。")
        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = os.read(fd, min(1024 * 1024, expected.size - total + 1))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
            if total > expected.size:
                raise IoSafetyError("文件在读取期间增长。")
        end_fst = os.fstat(fd)
        _check_regular_stat(end_fst)
        if _identity(end_fst) != expected or total != expected.size:
            raise IoSafetyError("文件在读取期间被修改。")
        after_lst = os.lstat(native)
        _check_regular_stat(after_lst)
        if _identity(after_lst) != expected:
            raise IoSafetyError("文件路径在读取后指向了不同对象。")
        return b"".join(chunks)
    except VaultError:
        raise
    except OSError as exc:
        raise IoSafetyError("读取库内文件失败。") from exc
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass


def _scan_vault_root(vault_dir: str) -> tuple[bytes, dict[str, FileIdentity], FileIdentity]:
    root = os.path.normpath(os.path.abspath(vault_dir))
    try:
        rst = os.lstat(root)
        _check_dir_stat(rst)
        root_id = _identity(rst)
        entries: dict[str, FileIdentity] = {}
        with os.scandir(root) as it:
            for entry in it:
                name = entry.name
                is_header = name == HEADER_NAME
                if not is_header and not OBJ_NAME_RE.fullmatch(name):
                    raise FormatError("库目录包含未知项或非法文件名。")
                st = os.lstat(entry.path)
                _check_regular_stat(st)
                max_size = MAX_HEADER_BYTES if is_header else MAX_PACKET_BYTES
                min_size = MIN_HEADER_BYTES if is_header else MIN_PACKET_BYTES
                if not (min_size <= st.st_size <= max_size):
                    raise FormatError("库内文件大小超出协议允许范围。")
                entries[name] = _identity(st)
        after_rst = os.lstat(root)
    except VaultError:
        raise
    except OSError as exc:
        raise IoSafetyError("读取库目录失败。") from exc
    _check_dir_stat(after_rst)
    # (dev, ino) for directories only: NTFS lazily flushes directory ChangeTime/mtime;
    # exact entry names and per-file identities are checked instead.
    if (after_rst.st_dev, after_rst.st_ino) != (root_id.dev, root_id.ino) or set(os.listdir(root)) != set(entries):
        raise IoSafetyError("库目录在扫描期间发生变化。")
    if HEADER_NAME not in entries:
        raise FormatError("库目录缺少头文件。")
    header_bytes = _read_verified_file(
        os.path.join(root, HEADER_NAME), entries[HEADER_NAME], MIN_HEADER_BYTES, MAX_HEADER_BYTES
    )
    objects = {name: ident for name, ident in entries.items() if name != HEADER_NAME}
    return header_bytes, objects, root_id


def _verify_pass1(
    root: str,
    header: VaultHeader,
    master_key: bytes,
    objects: dict[str, FileIdentity],
) -> list[VerifiedEntry]:
    initial_ids = set(header.initial_ids)
    required_names = {oid.hex() + ".enc" for oid in initial_ids}
    if not required_names.issubset(objects.keys()):
        raise FormatError("初始清单中的密文对象缺失。")

    entries: list[VerifiedEntry] = []
    guide_count = 0
    record_count = 0
    for name in sorted(objects):
        object_id = bytes.fromhex(name[:-4])
        packet = _read_verified_file(
            os.path.join(root, name), objects[name], MIN_PACKET_BYTES, MAX_PACKET_BYTES
        )
        rel_path, content = decrypt_object_packet(master_key, header.salt, object_id, packet)
        kind = validate_relative_path(rel_path)
        if object_id not in initial_ids and kind != "record":
            raise FormatError("初始清单之外只允许追加合法记录。")
        if rel_path == GUIDE_NAME:
            guide_count += 1
        if kind == "record":
            record_count += 1
            if record_count > MAX_RECORD_VERSIONS:
                raise FormatError("初始与追加的记录版本合计不得超过 10000。")
        entries.append(
            VerifiedEntry(
                filename=name,
                object_id=object_id,
                rel_path=rel_path,
                size=len(content),
                sha256=hashlib.sha256(content).digest(),
                identity=objects[name],
            )
        )
        del content

    if guide_count != 1 or compute_object_id(master_key, GUIDE_NAME) not in initial_ids:
        raise FormatError("初始清单 H 必须包含唯一的档案格式说明。")
    validate_path_set([entry.rel_path for entry in entries])
    entries.sort(key=lambda item: item.rel_path)
    return entries


def _prepare_target(vault_dir: str, output_dir: str) -> tuple[str, FileIdentity]:
    src_cmp = os.path.normcase(os.path.realpath(os.path.abspath(vault_dir))).casefold()
    out_abs = os.path.normpath(os.path.abspath(output_dir))
    if os.path.lexists(out_abs):
        raise ConflictError("目标路径已存在；只允许导出到不存在的全新目录。")
    parent_real = os.path.realpath(os.path.dirname(out_abs))
    try:
        pst = os.lstat(_native_path(parent_real))
        _check_dir_stat(pst)
    except VaultError:
        raise
    except OSError as exc:
        raise IoSafetyError("目标父目录不存在或不可访问。") from exc
    out_real = os.path.join(parent_real, os.path.basename(out_abs))
    out_cmp = os.path.normcase(out_real).casefold()
    try:
        common = os.path.commonpath([src_cmp, out_cmp])
    except ValueError:
        common = ""
    if common and (common == src_cmp or common == out_cmp):
        raise ConflictError("源目录与目标目录不得相同或互相包含。")
    if os.path.lexists(out_real):
        raise ConflictError("目标路径已存在。")
    return out_real, _identity(pst)


def _write_new_file(
    created_files: list[_CreatedFile],
    created_dirs: list[_CreatedDir],
    parent_index: int,
    rel_path: str,
    data: bytes,
    external_parent_key: tuple[int, int],
    external_parent_path: str,
) -> None:
    _verify_dir_chain(created_dirs, parent_index, external_parent_key, external_parent_path)
    parent_rec = created_dirs[parent_index]
    leaf_name = rel_path.rsplit("/", 1)[-1]
    target_path = os.path.join(parent_rec.path, leaf_name)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        if os.name != "nt" and parent_rec.handle is not None:
            fd = os.open(leaf_name, flags, 0o600, dir_fd=parent_rec.handle)
        else:
            fd = os.open(_native_path(target_path), flags, 0o600)
    except FileExistsError as exc:
        raise ConflictError("目标文件已存在，拒绝覆盖。") from exc
    rec_file = _CreatedFile(rel_path=rel_path, name=leaf_name, parent_index=parent_index, path=target_path)
    created_files.append(rec_file)
    try:
        fst = os.fstat(fd)
        _check_regular_stat(fst)
        rec_file.identity = (fst.st_dev, fst.st_ino)
        view = memoryview(data)
        written = 0
        while written < len(view):
            count = os.write(fd, view[written:])
            if count <= 0:
                raise OSError("short write")
            written += count
        os.fsync(fd)
        st_now = os.lstat(_native_path(target_path))
        _check_regular_stat(st_now)
        if (st_now.st_dev, st_now.st_ino) != rec_file.identity:
            raise IoSafetyError("写入中的文件身份已变化（可能被替换或链接）。")
        _verify_dir_chain(created_dirs, parent_index, external_parent_key, external_parent_path)
    finally:
        os.close(fd)
    st_after = os.lstat(_native_path(target_path))
    _check_regular_stat(st_after)
    if (st_after.st_dev, st_after.st_ino) != rec_file.identity:
        raise IoSafetyError("写入完成后文件身份不一致（可能被替换或硬链接）。")


def _open_cleanup_parent(
    created_dirs: list[_CreatedDir],
    parent_index: int | None,
    external_parent_key: tuple[int, int],
    external_parent_path: str,
) -> tuple[str, int | None, tuple[int, int]]:
    """Verify parent chain before rollback and return (parent_path, verified_dir_fd_or_None, expected_parent_key)."""
    ext_st = os.lstat(_native_path(external_parent_path))
    _check_dir_stat(ext_st)
    if _dir_key(ext_st) != external_parent_key:
        raise IoSafetyError("外部父目录身份不符。")
    if parent_index is None:
        parent_path = external_parent_path
        expected_key = external_parent_key
    else:
        _verify_dir_chain(created_dirs, parent_index, external_parent_key, external_parent_path)
        parent_rec = created_dirs[parent_index]
        if parent_rec.identity is None:
            raise IoSafetyError("父目录身份未记录。")
        parent_path = parent_rec.path
        expected_key = parent_rec.identity

    if os.name != "nt":
        flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
        pfd = os.open(_native_path(parent_path), flags)
        try:
            fst = os.fstat(pfd)
            _check_dir_stat(fst)
            if _dir_key(fst) != expected_key:
                raise IoSafetyError("清理时打开的父目录身份不符。")
            return parent_path, pfd, expected_key
        except BaseException:
            os.close(pfd)
            raise
    return parent_path, None, expected_key


def _cleanup_created(
    created_files: list[_CreatedFile],
    created_dirs: list[_CreatedDir],
    external_parent_key: tuple[int, int],
    external_parent_path: str,
) -> list[str]:
    """Delete only objects proven to be created by this run; return un-deleted/unproven paths.

    Never follows symlinks/reparse points, never deletes hardlinked (nlink != 1) files, never
    deletes an inode whose (dev, ino) differs from the creation record, and never recursively
    deletes unknown contents. Missing, moved or identity-mismatched entries are treated as
    unproven and reported rather than silently claimed clean.

    NOTE: Verify-then-unlink/rmdir by name is not atomic on all platforms. Callers require a
    trusted target parent directory used exclusively by this recovery for the whole run.
    """
    failed: list[str] = []
    for frec in reversed(created_files):
        pfd: int | None = None
        try:
            if frec.identity is None:
                failed.append(frec.path)
                continue
            ppath, pfd, pkey = _open_cleanup_parent(
                created_dirs, frec.parent_index, external_parent_key, external_parent_path
            )
            st = (
                os.stat(frec.name, dir_fd=pfd, follow_symlinks=False)
                if pfd is not None
                else os.lstat(_native_path(frec.path))
            )
            if _is_link_or_reparse(st) or not stat.S_ISREG(st.st_mode) or st.st_nlink != 1:
                failed.append(frec.path)
                continue
            if (st.st_dev, st.st_ino) != frec.identity:
                failed.append(frec.path)
                continue
            if pfd is not None:
                os.unlink(frec.name, dir_fd=pfd)
            else:
                pst = os.lstat(_native_path(ppath))
                _check_dir_stat(pst)
                if _dir_key(pst) != pkey:
                    raise IoSafetyError("删除文件前父目录身份已变化。")
                os.unlink(_native_path(frec.path))
        except (OSError, VaultError):
            failed.append(frec.path)
        finally:
            if pfd is not None:
                try:
                    os.close(pfd)
                except OSError:
                    pass

    for drec in sorted(created_dirs, key=lambda r: len(r.rel_key), reverse=True):
        pfd = None
        try:
            if drec.identity is None:
                failed.append(drec.path)
                continue
            ppath, pfd, pkey = _open_cleanup_parent(
                created_dirs, drec.parent_index, external_parent_key, external_parent_path
            )
            st = (
                os.stat(drec.name, dir_fd=pfd, follow_symlinks=False)
                if pfd is not None
                else os.lstat(_native_path(drec.path))
            )
            if _is_link_or_reparse(st) or not stat.S_ISDIR(st.st_mode) or _dir_key(st) != drec.identity:
                failed.append(drec.path)
                continue
            if pfd is not None:
                os.rmdir(drec.name, dir_fd=pfd)
            else:
                pst = os.lstat(_native_path(ppath))
                _check_dir_stat(pst)
                if _dir_key(pst) != pkey:
                    raise IoSafetyError("删除目录前父目录身份已变化。")
                os.rmdir(_native_path(drec.path))
        except (OSError, VaultError):
            failed.append(drec.path)
        finally:
            if pfd is not None:
                try:
                    os.close(pfd)
                except OSError:
                    pass
    return failed


def _fsync_dir(path: str) -> None:
    if os.name == "nt":
        return
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def recover_vault(
    vault_dir: str | os.PathLike[str],
    output_dir: str | os.PathLike[str],
    *,
    password: str | None = None,
    recovery_key: str | None = None,
) -> RecoverySummary:
    """Verify all ciphertext twice and export raw bytes into a brand-new directory.

    Caller (CLI) is responsible for obtaining explicit plaintext-risk confirmation.
    Source vault is opened read-only and never modified.

    Security requirement for the target's parent directory:
    Because verify-then-unlink/rmdir by name is not atomic on all operating systems,
    the target's parent directory MUST be a trusted directory under exclusive control
    of this recovery for the entire run (no untrusted process concurrently creating,
    renaming, hardlinking or replacing entries in it). Directory/file inodes, parent
    chains and held handles are verified on creation, reuse, write, completion and
    rollback; anything not provably created by this run is never deleted and triggers
    CleanupError with an explicit residual-plaintext warning. No plaintext staging is used.
    """
    src_input = os.fspath(vault_dir)
    dst_input = os.fspath(output_dir)
    if not src_input or not dst_input:
        raise FormatError("源目录与目标目录路径不能为空。")

    header_bytes1, objects1, root_id1 = _scan_vault_root(src_input)
    header = parse_vault_header(header_bytes1)
    master_key = unlock_master_key(header, password=password, recovery_key=recovery_key)
    root = os.path.normpath(os.path.abspath(src_input))

    entries = _verify_pass1(root, header, master_key, objects1)

    out_real, parent_id = _prepare_target(src_input, dst_input)
    header_bytes2, objects2, root_id2 = _scan_vault_root(src_input)
    if (
        not hmac.compare_digest(header_bytes1, header_bytes2)
        or objects1 != objects2
        or (root_id1.dev, root_id1.ino) != (root_id2.dev, root_id2.ino)
    ):
        raise IoSafetyError("源库在第一遍校验后发生变化，拒绝导出。")
    try:
        pst = os.lstat(_native_path(os.path.dirname(out_real)))
        _check_dir_stat(pst)
    except OSError as exc:
        raise IoSafetyError("目标父目录状态异常。") from exc
    external_parent_path = os.path.dirname(out_real)
    external_parent_key = (parent_id.dev, parent_id.ino)
    if _dir_key(pst) != external_parent_key or os.path.lexists(out_real):
        raise ConflictError("目标目录在导出前发生变化。")

    created_files: list[_CreatedFile] = []
    created_dirs: list[_CreatedDir] = []
    dir_index_by_key: dict[str, int] = {}
    try:
        os.mkdir(_native_path(out_real), 0o700)
        root_rec = _CreatedDir(
            rel_key="",
            name=os.path.basename(out_real),
            parent_index=None,
            path=out_real,
            parent_path=external_parent_path,
        )
        created_dirs.append(root_rec)
        rst = os.lstat(_native_path(out_real))
        _check_dir_stat(rst)
        root_rec.identity = _dir_key(rst)
        root_rec.handle = _open_dir_handle(out_real, root_rec.identity)
        _verify_dir_chain(created_dirs, 0, external_parent_key, external_parent_path)
        dir_index_by_key[""] = 0
        record_versions = 0
        attachments = 0
        total_bytes = 0
        for entry in entries:
            _verify_dir_chain(created_dirs, 0, external_parent_key, external_parent_path)
            packet = _read_verified_file(
                os.path.join(root, entry.filename), entry.identity, MIN_PACKET_BYTES, MAX_PACKET_BYTES
            )
            rel_path, content = decrypt_object_packet(master_key, header.salt, entry.object_id, packet)
            if (
                rel_path != entry.rel_path
                or len(content) != entry.size
                or not hmac.compare_digest(hashlib.sha256(content).digest(), entry.sha256)
            ):
                raise IoSafetyError("对象在第二遍复核时内容不一致。")
            parts = entry.rel_path.split("/")
            parent_index = 0
            for seg in parts[:-1]:
                parent_index = _create_or_reuse_subdir(
                    created_dirs, dir_index_by_key, parent_index, seg,
                    external_parent_key, external_parent_path,
                )
            _write_new_file(
                created_files, created_dirs, parent_index, entry.rel_path, content,
                external_parent_key, external_parent_path,
            )
            kind = validate_relative_path(rel_path)
            if kind == "record":
                record_versions += 1
            elif kind == "attachment":
                attachments += 1
            total_bytes += len(content)
        # Final identity sweep before success: reject replaced or hardlinked files and moved/replaced dirs.
        for i in range(len(created_dirs)):
            _verify_dir_chain(created_dirs, i, external_parent_key, external_parent_path)
        for frec in created_files:
            if frec.identity is None:
                raise IoSafetyError("导出文件身份未记录，拒绝报告成功。")
            st = os.lstat(_native_path(frec.path))
            _check_regular_stat(st)
            if (st.st_dev, st.st_ino) != frec.identity:
                raise IoSafetyError("导出完成后文件身份复核失败（可能被替换或硬链接）。")
        if os.name != "nt" and root_rec.handle is not None:
            os.fsync(root_rec.handle)
        else:
            _fsync_dir(out_real)
    except BaseException as exc:
        _release_dir_handles(created_dirs)
        failed = _cleanup_created(
            created_files, created_dirs, external_parent_key, external_parent_path
        )
        if failed:
            raise CleanupError(
                "导出异常且自动清理未完全成功：存在不能证明为本次创建或删除失败的对象，已拒绝删除它们（不跟随重解析/链接、不碰硬链接或他人文件），"
                f"目标位置或被移动到的位置可能残留部分明文，请立即手动检查并彻底删除：{ascii(out_real)}。"
                "按名删除无法在所有操作系统上消除竞态，目标父目录必须是受信任且由本次恢复独占的目录。"
            ) from exc
        if isinstance(exc, KeyboardInterrupt):
            raise
        if isinstance(exc, VaultError):
            raise
        raise IoSafetyError("导出写入失败，本次已新建且经身份核验的内容已清理。") from exc
    finally:
        _release_dir_handles(created_dirs)

    return RecoverySummary(
        exported_files=len(entries),
        record_versions=record_versions,
        attachments=attachments,
        total_bytes=total_bytes,
    )


class _SafeArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        # Never interpolate argparse's message: it echoes offending argv tokens.
        raise VaultError("命令行参数无效或包含禁用的敏感参数；密码与恢复密钥仅接受交互式隐藏输入。")


def build_parser() -> argparse.ArgumentParser:
    parser = _SafeArgumentParser(
        prog="vault_recovery.py",
        description="MLV1 原生加密档案库独立离线恢复工具（不修改源库，不联网）",
        allow_abbrev=False,
    )
    parser.add_argument("vault", help="MLV1 加密库目录路径（非敏感）")
    parser.add_argument("output", help="不存在的全新导出目录路径（非敏感）")
    parser.add_argument(
        "--auth",
        choices=("password", "recovery"),
        default="password",
        help="解锁方式：password（默认）或 recovery；密钥本身绝不通过命令行传入",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    try:
        args = build_parser().parse_args(argv)
        if not sys.stdin.isatty():
            raise VaultError("必须在交互式终端（TTY）中运行，以便隐藏输入密码或恢复密钥；拒绝管道或重定向输入密钥。")
        if args.auth == "password":
            secret = getpass.getpass("请输入档案密码（输入不回显）：")
            password, recovery_key = secret, None
            password_bytes(secret)
        else:
            secret = getpass.getpass("请输入恢复密钥（64 位小写 hex，输入不回显）：")
            password, recovery_key = None, secret
            decode_recovery_key(secret)
        print(
            "【明文风险警告】恢复成功后，全部历史 Markdown 与附件将以未加密原始字节写入目标目录，"
            "任何能读取该目录的人都能直接阅读。请确认目标位置安全、可信且不会同步到不可信云端。",
            file=sys.stderr,
        )
        try:
            confirmation = input(f"请输入「{CONFIRM_PHRASE}」以确认导出明文（其他任意输入取消）：")
        except EOFError:
            confirmation = ""
        if confirmation != CONFIRM_PHRASE:
            raise VaultError("未收到明确确认，已取消恢复，未写入任何明文。")
        summary = recover_vault(
            args.vault,
            args.output,
            password=password,
            recovery_key=recovery_key,
        )
    except VaultError as exc:
        print(f"恢复失败：{exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\n已取消。", file=sys.stderr)
        return 130
    except Exception:
        print("恢复失败：发生未预期的本地或 I/O 错误，未确认完整导出。", file=sys.stderr)
        return 1
    print(
        f"恢复完成：导出 {summary.exported_files} 个文件"
        f"（记录版本 {summary.record_versions} 个、附件 {summary.attachments} 个、说明 1 个），"
        f"共 {summary.total_bytes} 字节原始内容。请妥善保护明文目录。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
