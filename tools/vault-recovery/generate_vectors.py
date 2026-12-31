#!/usr/bin/env python3
"""Generate small deterministic, public, fictional MLV1 interoperability vectors.

WARNING: This generator uses a fixed public seed and deterministic nonces ONLY to
produce reproducible test vectors with public test keys. Never use deterministic
nonces or published keys for real archives. Does not read MyLifeOS source files and
does not use the network.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
from mlv1_writer import atomic_publish_no_replace, create_vault_data
from vault_recovery import (
    GUIDE_NAME,
    ConflictError,
    VaultError,
    compute_object_id,
    derive_password_key,
    encrypt_object_packet,
    parse_vault_header,
    segment_conflict_key,
    validate_relative_path,
)

SEED = hashlib.sha256(b"MyLifeOS MLV1 public fictional interop vectors v1 (Unicode 15.0.0)").digest()

MAIN_PASSWORD = "虚构互通口令-松风煮茗-临渊羡鱼-e\u0301-🔐2026"
NEW_PASSWORD = "纯中文虚构恢复口令甲乙丙丁戊己庚辛壬癸"


class SeedStream:
    """Deterministic SHA-256 counter stream for public test fixtures only."""

    def __init__(self, domain: str) -> None:
        self.prefix = hashlib.sha256(SEED + b":" + domain.encode("utf-8")).digest()
        self.counter = 0
        self.buffer = bytearray()

    def bytes(self, count: int) -> bytes:
        while len(self.buffer) < count:
            block = hashlib.sha256(self.prefix + self.counter.to_bytes(4, "big")).digest()
            self.counter += 1
            self.buffer.extend(block)
        out = bytes(self.buffer[:count])
        del self.buffer[:count]
        return out

    def nonce(self) -> bytes:
        return self.bytes(12)


def guide_text(tag: str) -> bytes:
    text = (
        "# MyLifeOS 档案 · 第 1 版\n\n"
        f"本文件是公开虚构的 MLV1 互通测试说明（{tag}），不属于任何真实个人档案。\n"
        "每条记录文件名为 编号.版本.md，附件位于 附件/ 下；正文中的链接不会被恢复工具打开。\n"
    )
    return text.encode("utf-8")


def record_md(
    kind: str,
    body: str,
    *,
    state: str = "",
    links: tuple[str, ...] = (),
    created: str = "2026-03-01T12:00:00+08:00",
    when: str = "约 2020 年春",
) -> bytes:
    link_text = " ".join(f"[{key}]({key}.md)" for key in links)
    text = (
        f"# {kind}\n\n- 记录时间：{created}\n- 发生时间：{when}\n- 判断状态：{state}\n- 关联：{link_text}\n\n---\n{body}"
    )
    return text.encode("utf-8")


def main_initial_files() -> dict[str, bytes]:
    binary = (
        bytes(range(256)) * 4
        + b"\x00\xff\xfeBOM\xff\r\n\x00\x80"
        + bytes(range(255, -1, -1))
    )
    return {
        GUIDE_NAME: guide_text("main-vault 迁移型初始清单"),
        "0123456789abcdef.1.md": record_md(
            "经历", "虚构经历第一版原文：春水初生，春林初盛。\n第二行保留原文标点与空格。", created="2026-03-01T12:00:00+08:00"
        ),
        "fedcba9876543210.1.md": record_md(
            "判断",
            "虚构判断正文：认为做事踏实可靠（仅测试数据）。",
            state="待确认",
            links=("0123456789abcdef.1",),
            created="2026-03-02T09:30:00+08:00",
            when="2026 年春",
        ),
        "附件/原始样本/二进制 0-255.bin": binary,
    }


def main_appended_files() -> dict[str, bytes]:
    return {
        "0123456789abcdef.2.md": record_md(
            "经历",
            "虚构经历第二版修订：加入了 CRLF 原始字节测试。\r\n上一行与本行之间是真实 CRLF 字节，历史 v1 也完整保留。",
            created="2026-03-03T08:00:00+08:00",
        ),
        "0123456789abcdef.7.md": record_md(
            "经历",
            "虚构经历第七版：协议允许版本跳号（3 至 6 从未写入或不在此库），所有现存版本均须导出。🔐",
            created="2026-03-10T18:45:00+08:00",
        ),
    }


def _build_one_vault(
    vault_id: str,
    password: str,
    initial: dict[str, bytes],
    appended: dict[str, bytes],
    description: str,
) -> tuple[dict[str, bytes], dict[str, object]]:
    stream = SeedStream(vault_id)
    master = stream.bytes(32)
    recovery = stream.bytes(32)
    salt = stream.bytes(16)
    created = create_vault_data(
        initial,
        password=password,
        master_key=master,
        recovery_key=recovery,
        salt=salt,
        nonce_fn=stream.nonce,
    )
    header = parse_vault_header(created.header_file)

    packets = dict(created.objects)
    raw_contents: dict[str, tuple[bytes, bytes, bytes]] = {}
    for rel, content in initial.items():
        oid = compute_object_id(master, rel)
        raw_contents[rel] = (oid, packets[oid.hex() + ".enc"], content)
    for rel in sorted(appended):
        oid, pkt = encrypt_object_packet(master, salt, rel, appended[rel], stream.nonce())
        name = oid.hex() + ".enc"
        if name in packets:
            raise VaultError("追加对象与初始对象文件名冲突。")
        packets[name] = pkt
        raw_contents[rel] = (oid, pkt, appended[rel])

    objects_meta: list[dict[str, object]] = []
    disk_files: dict[str, bytes] = {f"{vault_id}/vault.mlv": created.header_file}
    for name, pkt in packets.items():
        disk_files[f"{vault_id}/{name}"] = pkt

    for rel in sorted(raw_contents):
        oid, pkt, content = raw_contents[rel]
        objects_meta.append(
            {
                "path": rel,
                "kind": validate_relative_path(rel),
                "in_initial_h": oid in header.initial_ids,
                "id_hex": oid.hex(),
                "filename": oid.hex() + ".enc",
                "packet_size": len(pkt),
                "packet_sha256": hashlib.sha256(pkt).hexdigest(),
                "content_size": len(content),
                "content_sha256": hashlib.sha256(content).hexdigest(),
                "content_base64": base64.b64encode(content).decode("ascii"),
            }
        )

    pw_bytes = password.encode("utf-8")
    meta = {
        "id": vault_id,
        "directory": vault_id,
        "description": description,
        "password": password,
        "password_utf8_hex": pw_bytes.hex(),
        "password_codepoints": len(password),
        "password_utf8_bytes": len(pw_bytes),
        "recovery_key_hex": recovery.hex(),
        "master_key_hex": master.hex(),
        "salt_hex": salt.hex(),
        "header_hex": header.h_bytes.hex(),
        "initial_ids_hex": [oid.hex() for oid in header.initial_ids],
        "password_slot_hex": header.password_slot.hex(),
        "recovery_slot_hex": header.recovery_slot.hex(),
        "vault_mlv_size": len(created.header_file),
        "vault_mlv_sha256": hashlib.sha256(created.header_file).hexdigest(),
        "objects": objects_meta,
    }
    return disk_files, meta


def build_vectors() -> dict[str, bytes]:
    """Return every fixture file (POSIX relative path -> exact bytes) deterministically."""
    all_files: dict[str, bytes] = {}
    vaults_meta: list[dict[str, object]] = []
    specs = [
        (
            "main-vault",
            MAIN_PASSWORD,
            main_initial_files(),
            main_appended_files(),
            "初始 H（N=4）含说明、2 条不同 UID 记录版本与嵌套二进制附件；H 外追加 .2 与跳号 .7 记录版本。",
        ),
        (
            "new-vault",
            NEW_PASSWORD,
            {GUIDE_NAME: guide_text("new-vault 新建空库 N=1")},
            {},
            "新建空加密库：初始 H 仅含唯一 档案格式.md（N=1）。",
        ),
    ]
    for vault_id, password, initial, appended, description in specs:
        files, meta = _build_one_vault(vault_id, password, initial, appended, description)
        all_files.update(files)
        vaults_meta.append(meta)

    kat_specs = [
        (MAIN_PASSWORD, bytes.fromhex("000102030405060708090a0b0c0d0e0f")),
        ("虚构测试口令-松风煮茗-2026", bytes(16)),
    ]
    kats = []
    for pw, salt in kat_specs:
        k = derive_password_key(pw, salt)
        if salt == bytes(16):
            expected_fixed = "dc55e54c89f35279d5a48006fec7f696d8afce5c31bc2e1f8823c6c2277481fd"
            if k.hex() != expected_fixed:
                raise VaultError("固定 KDF 已知答案校验失败。")
        kats.append(
            {"password_utf8_hex": pw.encode("utf-8").hex(), "salt_hex": salt.hex(), "k_hex": k.hex()}
        )

    conflict_segments = ["ΟΣ-Α", "İ", "ß", "ss", "\u13a0", "cafe\u0301", "café", "straße", "ΟΣ"]
    manifest = {
        "schema": "mlv1-interop-vectors-v1",
        "unicode_version": "15.0.0",
        "warning": "全部数据公开虚构，使用固定测试密钥与确定性测试 nonce；严禁用于真实档案。生产 nonce 必须每次由安全随机源生成。",
        "argon2id": {"version": 19, "m_kib": 65536, "t": 3, "p": 4, "hash_len": 32},
        "kdf_kat": kats,
        "conflict_key_cases": [
            {"segment": s, "key_utf8_hex": segment_conflict_key(s).encode("utf-8").hex()}
            for s in conflict_segments
        ],
        "vaults": vaults_meta,
    }
    manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    all_files["manifest.json"] = manifest_bytes
    return all_files


def _read_tree(root: str) -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    for current, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            p = os.path.join(current, name)
            with open(p, "rb") as f:
                out[os.path.relpath(p, root).replace(os.sep, "/")] = f.read()
    return out


def write_vector_tree(out_dir: str, files: dict[str, bytes]) -> None:
    out_abs = os.path.normpath(os.path.abspath(out_dir))
    if os.path.lexists(out_abs):
        raise ConflictError("向量输出目录已存在，拒绝覆盖。")
    os.mkdir(out_abs, 0o700)
    made_dirs: list[str] = [out_abs]
    made_files: list[str] = []
    known_dirs = {out_abs}
    try:
        for rel in sorted(files):
            parts = rel.split("/")
            cur = out_abs
            for seg in parts[:-1]:
                cur = os.path.join(cur, seg)
                if cur not in known_dirs:
                    os.mkdir(cur, 0o700)
                    made_dirs.append(cur)
                    known_dirs.add(cur)
            dest = os.path.join(cur, parts[-1])
            atomic_publish_no_replace(dest, files[rel])
            made_files.append(dest)
    except BaseException:
        for p in reversed(made_files):
            try:
                os.unlink(p)
            except OSError:
                pass
        for d in sorted(made_dirs, key=lambda x: x.count(os.sep), reverse=True):
            try:
                os.rmdir(d)
            except OSError:
                pass
        raise


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="生成或核对公开虚构 MLV1 确定性互通测试向量")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--out", help="全新不存在的输出目录（已存在则拒绝）")
    group.add_argument("--check", help="只读核对现有目录是否与生成器逐字节一致")
    args = parser.parse_args(argv)
    try:
        expected = build_vectors()
        if args.check is not None:
            if not os.path.isdir(args.check) or _read_tree(args.check) != expected:
                raise VaultError("现有测试向量目录与生成器输出不一致（存在差异或多余文件）。")
            print(f"向量一致性核对通过：{len(expected)} 个文件。")
            return 0
        write_vector_tree(args.out, expected)
    except VaultError as exc:
        print(f"失败：{exc}", file=sys.stderr)
        return 1
    digest = hashlib.sha256(expected["manifest.json"]).hexdigest()
    print(f"已写入 {len(expected)} 个公开虚构测试向量文件；manifest.json sha256={digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
