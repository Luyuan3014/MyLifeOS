"""Atomic no-overwrite MLV1 writer helpers for fixtures and interoperability tests.

Production application writers live in the desktop/mobile codebases; this module
provides a minimal reference publisher so deterministic vectors and tests exercise
the exact disk layout and header-last / append-only rules.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Callable, Mapping

from vault_recovery import (
    GUIDE_NAME,
    HEADER_NAME,
    MAGIC,
    MAX_CONTENT_BYTES,
    MAX_INITIAL_OBJECTS,
    MAX_RECORD_VERSIONS,
    SALT_LEN,
    ConflictError,
    FormatError,
    IoSafetyError,
    PathSafetyError,
    _scan_vault_root,
    derive_password_key,
    encrypt_object_packet,
    parse_vault_header,
    validate_path_set,
    validate_relative_path,
    wrap_master_key,
)


@dataclass(frozen=True)
class CreatedVault:
    header_file: bytes
    objects: dict[str, bytes]
    master_key: bytes
    recovery_key: bytes
    salt: bytes


def create_vault_data(
    initial_files: Mapping[str, bytes],
    *,
    password: str,
    master_key: bytes | None = None,
    recovery_key: bytes | None = None,
    salt: bytes | None = None,
    nonce_fn: Callable[[], bytes] | None = None,
) -> CreatedVault:
    if not (1 <= len(initial_files) <= MAX_INITIAL_OBJECTS):
        raise FormatError("初始文件数量 N 必须在 1 至 100000 之间。")
    if GUIDE_NAME not in initial_files:
        raise FormatError("初始清单必须包含档案格式说明。")
    validate_path_set(list(initial_files.keys()))

    nonce_fn = nonce_fn or (lambda: os.urandom(12))
    master = os.urandom(32) if master_key is None else master_key
    recovery = os.urandom(32) if recovery_key is None else recovery_key
    salt_bytes = os.urandom(SALT_LEN) if salt is None else salt
    if len(master) != 32 or len(recovery) != 32 or len(salt_bytes) != SALT_LEN:
        raise FormatError("主密钥、恢复密钥须为 32 字节，盐须为 16 字节。")
    kdf_key = derive_password_key(password, salt_bytes)

    packed: list[tuple[bytes, str, bytes]] = []
    record_count = 0
    for rel_path, content in initial_files.items():
        kind = validate_relative_path(rel_path)
        if kind == "record":
            record_count += 1
        if not isinstance(content, bytes) or len(content) > MAX_CONTENT_BYTES:
            raise FormatError("初始文件类型或大小非法。")
        object_id, packet = encrypt_object_packet(master, salt_bytes, rel_path, content, nonce_fn())
        packed.append((object_id, object_id.hex() + ".enc", packet))
    if record_count > MAX_RECORD_VERSIONS:
        raise FormatError("初始记录版本数量超过 10000 上限。")
    packed.sort(key=lambda item: item[0])

    ids = b"".join(item[0] for item in packed)
    h_bytes = MAGIC + salt_bytes + len(packed).to_bytes(4, "big") + ids
    slot_p = wrap_master_key(master, kdf_key, h_bytes + b"P", nonce_fn())
    slot_r = wrap_master_key(master, recovery, h_bytes + b"R", nonce_fn())
    objects = {item[1]: item[2] for item in packed}
    if len(objects) != len(packed):
        raise FormatError("初始对象 ID 发生冲突。")
    return CreatedVault(h_bytes + slot_p + slot_r, objects, master, recovery, salt_bytes)


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    written = 0
    while written < len(view):
        count = os.write(fd, view[written:])
        if count <= 0:
            raise OSError("short write")
        written += count
    os.fsync(fd)


def _fsync_dir(path: str) -> None:
    if os.name == "nt":
        return
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_publish_no_replace(dest: str, data: bytes) -> None:
    """Publish a complete regular file via temp fsync + hardlink, never overwriting dest."""
    parent = os.path.dirname(dest)
    tmp = os.path.join(parent, f".publish-{os.urandom(12).hex()}.tmp")
    fd = None
    tmp_created = False
    linked = False
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
        tmp_created = True
        _write_all(fd, data)
        os.close(fd)
        fd = None
        os.link(tmp, dest)
        linked = True
    except FileExistsError as exc:
        raise ConflictError("目标文件已存在，拒绝覆盖。") from exc
    except OSError as exc:
        raise IoSafetyError("原子无覆盖发布失败。") from exc
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        if tmp_created and os.path.lexists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass
    if linked:
        _fsync_dir(parent)


def publish_new_vault(vault_dir: str, created: CreatedVault) -> None:
    """Create a fresh vault directory: objects first, vault.mlv last, all no-replace."""
    os.mkdir(vault_dir, 0o700)
    published: list[str] = []
    try:
        for name in sorted(created.objects):
            dest = os.path.join(vault_dir, name)
            atomic_publish_no_replace(dest, created.objects[name])
            published.append(dest)
        header_dest = os.path.join(vault_dir, HEADER_NAME)
        atomic_publish_no_replace(header_dest, created.header_file)
        published.append(header_dest)
        _fsync_dir(vault_dir)
    except BaseException:
        for path in reversed(published):
            try:
                os.unlink(path)
            except OSError:
                pass
        try:
            os.rmdir(vault_dir)
        except OSError:
            pass
        raise


def append_vault_record(
    vault_dir: str,
    master_key: bytes,
    rel_path: str,
    content: bytes,
    nonce: bytes | None = None,
) -> str:
    """Append a new legal record version object atomically without touching vault.mlv."""
    root = os.path.normpath(os.path.abspath(vault_dir))
    header_bytes, _, _ = _scan_vault_root(root)
    header = parse_vault_header(header_bytes)
    try:
        kind = validate_relative_path(rel_path)
    except PathSafetyError as exc:
        raise FormatError("初始清单之外只允许追加合法记录。") from exc
    if kind != "record":
        raise FormatError("初始清单之外只允许追加合法记录。")
    if not isinstance(content, bytes) or len(content) > MAX_CONTENT_BYTES:
        raise FormatError("追加记录超过大小上限。")
    object_id, packet = encrypt_object_packet(master_key, header.salt, rel_path, content, nonce)
    dest = os.path.join(root, object_id.hex() + ".enc")
    atomic_publish_no_replace(dest, packet)
    return object_id.hex() + ".enc"
