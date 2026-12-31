from __future__ import annotations

import atexit
import contextlib
import functools
import hashlib
import hmac
import io
import os
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import unittest
import unicodedata
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import vault_recovery as vr
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from mlv1_writer import append_vault_record, create_vault_data, publish_new_vault

PASSWORD = "虚构测试口令-松风煮茗-2026"
ALT_PASSWORD = "另一个完全错误密码甲乙丙丁戊"
MASTER_KEY = bytes.fromhex("00112233445566778899aabbccddeeff" * 2)
RECOVERY_KEY = bytes.fromhex("ffeeddccbbaa99887766554433221100" * 2)
SALT = bytes.fromhex("0123456789abcdef0f1e2d3c4b5a6978")
RECORD_A = "0123456789abcdef"
RECORD_B = "fedcba9876543210"


@functools.lru_cache(maxsize=8)
def test_kdf(password: str, salt: bytes) -> bytes:
    return vr.derive_password_key(password, salt)


def nonce_for(label: str) -> bytes:
    return hashlib.sha256(b"test-only-nonce:" + label.encode("utf-8")).digest()[:12]


def guide_bytes() -> bytes:
    return "# MyLifeOS 档案 · 第 1 版\n\n本说明为自动化测试专用虚构文本。\n".encode("utf-8")


def record_bytes(uid: str, version: int, body: str, kind: str = "经历", state: str = "", links: tuple[str, ...] = ()) -> bytes:
    link_text = " ".join(f"[{k}]({k}.md)" for k in links)
    text = (
        f"# {kind}\n\n- 记录时间：2026-03-04T05:06:07+08:00"
        f"\n- 发生时间：约 2020 年\n- 判断状态：{state}\n- 关联：{link_text}\n\n---\n{body}"
    )
    return text.encode("utf-8")


def raw_id(master: bytes, path_bytes: bytes) -> bytes:
    name_key = hmac.new(master, b"MLV1-name", hashlib.sha256).digest()
    return hmac.new(name_key, path_bytes, hashlib.sha256).digest()


def raw_packet(master: bytes, salt: bytes, path_bytes: bytes, content: bytes) -> tuple[bytes, bytes]:
    oid = raw_id(master, path_bytes)
    nonce = nonce_for(oid.hex())
    packet = nonce + AESGCM(master).encrypt(nonce, path_bytes + b"\x00" + content, b"MLV1" + salt + oid)
    return oid, packet


def build_custom_vault(
    root: Path,
    items: list[tuple[bytes, bytes, bool]],
    *,
    header_ids: list[bytes] | None = None,
    sort_header: bool = True,
    extra_files: dict[str, bytes] | None = None,
) -> Path:
    """Craft a vault with exact raw path bytes (allows malicious fixtures with valid GCM)."""
    root.mkdir(parents=True, exist_ok=False)
    ids_in_h: list[bytes] = []
    for path_bytes, content, in_h in items:
        oid, packet = raw_packet(MASTER_KEY, SALT, path_bytes, content)
        (root / (oid.hex() + ".enc")).write_bytes(packet)
        if in_h:
            ids_in_h.append(oid)
    ids = list(header_ids) if header_ids is not None else ids_in_h
    if sort_header:
        ids = sorted(ids)
    h_bytes = b"MLV1" + SALT + len(ids).to_bytes(4, "big") + b"".join(ids)
    slot_p = vr.wrap_master_key(MASTER_KEY, test_kdf(PASSWORD, SALT), h_bytes + b"P", nonce_for("hp" + h_bytes.hex()[:16]))
    slot_r = vr.wrap_master_key(MASTER_KEY, RECOVERY_KEY, h_bytes + b"R", nonce_for("hr" + h_bytes.hex()[:16]))
    (root / "vault.mlv").write_bytes(h_bytes + slot_p + slot_r)
    for name, data in (extra_files or {}).items():
        target = root / name
        if data is None:  # type: ignore[comparison-overlap]
            target.mkdir()
        else:
            target.write_bytes(data)
    return root


def remove_link(path: Path) -> None:
    if not os.path.lexists(path):
        return
    try:
        os.unlink(path)
    except (PermissionError, OSError):
        os.rmdir(path)


@functools.lru_cache(maxsize=1)
def base_expected() -> dict[str, bytes]:
    data = {p: b for p, b in initial_files().items()}
    data[f"{RECORD_A}.2.md"] = record_bytes(RECORD_A, 2, "第二版修订正文，保留原始换行。\r\n第二行虚构内容。")
    data[f"{RECORD_A}.7.md"] = record_bytes(RECORD_A, 7, "第七版（跳号追加）最终正文 🌿")
    return data


def initial_files() -> dict[str, bytes]:
    return {
        vr.GUIDE_NAME: guide_bytes(),
        f"{RECORD_A}.1.md": record_bytes(RECORD_A, 1, "第一版原始经历正文。"),
        f"{RECORD_B}.1.md": record_bytes(
            RECORD_B, 1, "虚构判断正文，引用经历一。", kind="判断", state="待确认", links=(f"{RECORD_A}.1",)
        ),
        "附件/原始 子目录/字节全集.bin": bytes(range(256)) * 3 + b"\x00\xff\r\n\xef\xbb\xbf",
    }


def make_base_vault(parent: Path, name: str = "vault") -> Path:
    vault = parent / name
    init = initial_files()
    nonce_counter = 0

    def next_nonce() -> bytes:
        nonlocal nonce_counter
        nonce_counter += 1
        return nonce_for(f"base-{nonce_counter}")

    created = create_vault_data(
        init,
        password=PASSWORD,
        master_key=MASTER_KEY,
        recovery_key=RECOVERY_KEY,
        salt=SALT,
        nonce_fn=next_nonce,
    )
    publish_new_vault(str(vault), created)
    append_vault_record(
        str(vault), MASTER_KEY, f"{RECORD_A}.2.md", base_expected()[f"{RECORD_A}.2.md"], nonce_for("app-2")
    )
    append_vault_record(
        str(vault), MASTER_KEY, f"{RECORD_A}.7.md", base_expected()[f"{RECORD_A}.7.md"], nonce_for("app-7")
    )
    return vault


def tree_files(root: Path) -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    for current, dirs, files in os.walk(root):
        dirs.sort()
        for name in files:
            p = Path(current) / name
            out[p.relative_to(root).as_posix()] = p.read_bytes()
    return out


_TEMPLATE: Path | None = None


def template_vault() -> Path:
    global _TEMPLATE
    if _TEMPLATE is None:
        root = Path(tempfile.mkdtemp(prefix="mlv1-template-"))
        _TEMPLATE = make_base_vault(root, "vault")
        atexit.register(lambda: shutil.rmtree(root, ignore_errors=True))
    return _TEMPLATE


class VaultRecoveryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="mlv1-test-")
        self.base = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def copy_base(self, label: str = "v") -> Path:
        dst = self.base / f"{label}-{os.urandom(4).hex()}"
        shutil.copytree(template_vault(), dst)
        return dst

    def assert_rejected_no_output(self, vault: Path, out: Path, **kwargs: object) -> type[Exception]:
        kwargs.setdefault("password", PASSWORD)
        before = tree_files(vault)
        with self.assertRaises(vr.VaultError) as ctx:
            vr.recover_vault(vault, out, **kwargs)  # type: ignore[arg-type]
        self.assertFalse(os.path.lexists(out), "失败时不得创建或残留目标目录")
        self.assertEqual(tree_files(vault), before, "源库必须保持不变")
        return type(ctx.exception)

    def test_password_and_recovery_key_export_byte_identical(self) -> None:
        vault = self.copy_base("ok")
        before = tree_files(vault)
        out1 = self.base / "out-password"
        out2 = self.base / "out-recovery"
        s1 = vr.recover_vault(vault, out1, password=PASSWORD)
        s2 = vr.recover_vault(vault, out2, recovery_key=RECOVERY_KEY.hex())
        self.assertEqual(tree_files(out1), base_expected())
        self.assertEqual(tree_files(out2), base_expected())
        self.assertEqual(s1, s2)
        self.assertEqual(s1.record_versions, 4)
        self.assertEqual(s1.attachments, 1)
        self.assertEqual(s1.exported_files, 6)
        self.assertEqual(s1.total_bytes, sum(len(v) for v in base_expected().values()))
        self.assertEqual(tree_files(vault), before)

    def test_offline_no_network_calls(self) -> None:
        vault = self.copy_base("offline")
        out = self.base / "offline-out"
        with mock.patch.object(socket, "socket", side_effect=AssertionError("network used")), mock.patch.object(
            socket, "create_connection", side_effect=AssertionError("network used")
        ):
            vr.recover_vault(vault, out, password=PASSWORD)
        self.assertEqual(tree_files(out), base_expected())

    def test_minimal_new_vault_n1_and_version_upper_bound(self) -> None:
        created = create_vault_data({vr.GUIDE_NAME: guide_bytes()}, password=PASSWORD)
        vault = self.base / "new-n1"
        publish_new_vault(str(vault), created)
        self.assertEqual(len(vr.parse_vault_header(created.header_file).initial_ids), 1)
        out = self.base / "new-n1-out"
        summary = vr.recover_vault(vault, out, recovery_key=created.recovery_key.hex())
        self.assertEqual(summary.exported_files, 1)
        self.assertEqual(tree_files(out), {vr.GUIDE_NAME: guide_bytes()})

        max_ver = vr.MAX_RECORD_VERSION
        ok_name = f"{RECORD_A}.{max_ver}.md"
        items = [(vr.GUIDE_NAME.encode(), guide_bytes(), True), (ok_name.encode(), b"max-version-ok", True)]
        custom = build_custom_vault(self.base / "maxver", items)
        out2 = self.base / "maxver-out"
        vr.recover_vault(custom, out2, password=PASSWORD)
        self.assertEqual(tree_files(out2), {vr.GUIDE_NAME: guide_bytes(), ok_name: b"max-version-ok"})

        bad_name = f"{RECORD_A}.{max_ver + 1}.md".encode()
        bad_vault = build_custom_vault(
            self.base / "overflow", [(vr.GUIDE_NAME.encode(), guide_bytes(), True), (bad_name, b"bad", False)]
        )
        self.assertEqual(
            self.assert_rejected_no_output(bad_vault, self.base / "overflow-out", password=None, recovery_key=RECOVERY_KEY.hex()),
            vr.PathSafetyError,
        )

    def test_wrong_password_and_unicode_normalization_not_applied(self) -> None:
        vault = self.copy_base("wrong")
        self.assertEqual(
            self.assert_rejected_no_output(vault, self.base / "o1", password=ALT_PASSWORD), vr.AuthError
        )
        self.assertEqual(
            self.assert_rejected_no_output(vault, self.base / "o2", password=PASSWORD + " "), vr.AuthError
        )
        self.assertEqual(
            self.assert_rejected_no_output(vault, self.base / "o3", password=" " + PASSWORD),
            vr.AuthError,
        )

        nfd_password = "密码测试甲乙丙丁戊己庚辛-e\u0301"
        nfc_password = "密码测试甲乙丙丁戊己庚辛-é"
        self.assertEqual(unicodedata.normalize("NFC", nfd_password), nfc_password)
        self.assertNotEqual(nfd_password.encode("utf-8"), nfc_password.encode("utf-8"))
        created = create_vault_data({vr.GUIDE_NAME: guide_bytes()}, password=nfd_password)
        nfd_vault = self.base / "nfd-vault"
        publish_new_vault(str(nfd_vault), created)
        self.assertEqual(
            self.assert_rejected_no_output(nfd_vault, self.base / "nfd-wrong", password=nfc_password), vr.AuthError
        )
        out_ok = self.base / "nfd-ok"
        vr.recover_vault(nfd_vault, out_ok, password=nfd_password)
        self.assertEqual(tree_files(out_ok), {vr.GUIDE_NAME: guide_bytes()})

    def test_recovery_key_strict_format_and_wrong_key(self) -> None:
        vault = self.copy_base("rk")
        wrong_hex = "00" * 32
        self.assertEqual(
            self.assert_rejected_no_output(vault, self.base / "rk-wrong", password=None, recovery_key=wrong_hex),
            vr.AuthError,
        )
        good_hex = RECOVERY_KEY.hex()
        bad_inputs = [
            good_hex.upper(),
            " " + good_hex,
            good_hex + " ",
            good_hex[:-1],
            good_hex + "0",
            "0x" + good_hex,
            "\ufeff" + good_hex,
            "zz" * 32,
        ]
        for i, bad in enumerate(bad_inputs):
            with self.subTest(kind=i):
                self.assertEqual(
                    self.assert_rejected_no_output(vault, self.base / f"rk-bad-{i}", password=None, recovery_key=bad),
                    vr.FormatError,
                )
        self.assertEqual(
            self.assert_rejected_no_output(vault, self.base / "both", password=PASSWORD, recovery_key=good_hex),
            vr.FormatError,
        )
        with self.assertRaises(vr.FormatError):
            vr.recover_vault(vault, self.base / "neither")

    def test_password_policy_codepoints_bytes_nul(self) -> None:
        vr.password_bytes("汉" * 12)
        vr.password_bytes("汉" * 11 + "🔐")
        vr.password_bytes("汉" * 341)  # 1023 UTF-8 bytes
        vr.password_bytes("  " + "汉" * 12 + " ")
        for bad in ("汉" * 11, "汉" * 342, "汉" * 12 + "\x00", "a" * 1024 + "\x00"):
            with self.subTest(case=len(bad)):
                with self.assertRaises(vr.FormatError):
                    vr.password_bytes(bad)
        with self.assertRaises(vr.FormatError):
            vr.password_bytes("a" * 12 + "é" * 513)

    def test_windows_console_utf16_surrogate_pair_password_rejoined(self) -> None:
        scalar_pw = "密码口令-🌱测试-甲乙丙丁戊己"
        utf16_units_pw = "密码口令-\ud83c\udf31测试-甲乙丙丁戊己"
        self.assertEqual(len(utf16_units_pw), len(scalar_pw) + 1)
        self.assertEqual(utf16_units_pw.encode("utf-16-le", errors="surrogatepass"), scalar_pw.encode("utf-16-le"))
        self.assertEqual(vr.password_bytes(utf16_units_pw), scalar_pw.encode("utf-8"))
        # After merging surrogate halves, codepoint count equals scalar form (>=12).
        self.assertGreaterEqual(len(scalar_pw), vr.MIN_PASSWORD_CHARS)

        # Boundary: 11 BMP codepoints + 1 emoji given as surrogate pair = exactly 12 codepoints.
        eleven_plus_emoji_units = "汉" * 11 + "\ud83d\udd10"
        self.assertEqual(vr.password_bytes(eleven_plus_emoji_units), ("汉" * 11 + "🔐").encode("utf-8"))

        # Unpaired or reversed surrogates must fail cleanly with FormatError (never surrogatepass encoding).
        for bad in ("\ud83c" + "测试口令甲乙丙丁戊己", "\udf31\ud83c" + "测试口令甲乙丙丁戊己", "测试口令甲乙丙丁戊己\ud83c"):
            with self.assertRaises(vr.FormatError):
                vr.password_bytes(bad)

        # End-to-end: vault created with scalar emoji password recovers via surrogate-unit getpass string.
        created = create_vault_data({vr.GUIDE_NAME: guide_bytes()}, password=scalar_pw)
        vault = self.base / "emoji-pw-vault"
        publish_new_vault(str(vault), created)
        out = self.base / "emoji-pw-out"
        summary = vr.recover_vault(vault, out, password=utf16_units_pw)
        self.assertEqual(summary.exported_files, 1)
        self.assertEqual(tree_files(out), {vr.GUIDE_NAME: guide_bytes()})

        # Also through interactive CLI main() where getpass returns surrogate-unit string.
        cli_out = self.base / "emoji-pw-cli-out"
        rc, _, err_text, _ = self._run_main_interactive([str(vault), str(cli_out)], utf16_units_pw, vr.CONFIRM_PHRASE)
        self.assertEqual(rc, 0, err_text)
        self.assertEqual(tree_files(cli_out), {vr.GUIDE_NAME: guide_bytes()})

    def test_argon2id_fixed_parameter_kat(self) -> None:
        digest = vr.derive_password_key(PASSWORD, bytes(16)).hex()
        self.assertEqual(digest, "dc55e54c89f35279d5a48006fec7f696d8afce5c31bc2e1f8823c6c2277481fd")

    def test_header_truncation_tamper_and_unsorted_ids(self) -> None:
        cases: dict[str, bytes] = {}
        template = template_vault().joinpath("vault.mlv").read_bytes()
        cases["trunc-1"] = template[:-1]
        cases["trunc-slot"] = template[:-61]
        cases["trailing-byte"] = template + b"\x00"
        bad_magic = bytearray(template)
        bad_magic[3] = ord("2")
        cases["bad-magic"] = bytes(bad_magic)
        bad_n = bytearray(template)
        bad_n[20:24] = (0).to_bytes(4, "big")
        cases["n-zero"] = bytes(bad_n)
        big_n = bytearray(template)
        big_n[20:24] = (100001).to_bytes(4, "big")
        cases["n-too-big"] = bytes(big_n)
        unsorted = bytearray(template)
        first, second = bytes(unsorted[24:56]), bytes(unsorted[56:88])
        unsorted[24:56], unsorted[56:88] = second, first
        cases["unsorted-ids"] = bytes(unsorted)
        swap_trailing = bytearray(template)
        swap_trailing[24 + 32 * 3 - 1] ^= 0x01
        cases["id-bitflip"] = bytes(swap_trailing)

        for name, blob in cases.items():
            with self.subTest(case=name):
                vault = self.copy_base(name)
                (vault / "vault.mlv").write_bytes(blob)
                self.assert_rejected_no_output(vault, self.base / f"out-{name}")

    def test_object_bitflip_and_truncation_initial_and_appended(self) -> None:
        init_name = vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.1.md").hex() + ".enc"
        app_name = vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.7.md").hex() + ".enc"
        guide_name = vr.compute_object_id(MASTER_KEY, vr.GUIDE_NAME).hex() + ".enc"
        mutations = {
            "init-body-flip": lambda b: b[:20] + bytes([b[20] ^ 0x80]) + b[21:],
            "init-tag-flip": lambda b: b[:-1] + bytes([b[-1] ^ 0x01]),
            "init-nonce-flip": lambda b: bytes([b[0] ^ 1]) + b[1:],
            "init-trunc-1": lambda b: b[:-1],
            "app-body-flip": lambda b: b[:-10] + bytes([b[-10] ^ 0x40]) + b[-9:],
            "app-trunc-20": lambda b: b[:-20],
            "app-trailing-garbage": lambda b: b + b"\x00",
            "guide-flip": lambda b: b[:30] + bytes([b[30] ^ 1]) + b[31:],
        }
        for label, fn in mutations.items():
            with self.subTest(case=label):
                target_name = guide_name if label == "guide-flip" else (init_name if label.startswith("init") else app_name)
                vault = self.copy_base(label)
                p = vault / target_name
                p.write_bytes(fn(p.read_bytes()))
                err = self.assert_rejected_no_output(vault, self.base / f"out-{label}")
                self.assertIn(err, (vr.AuthError, vr.FormatError))

    def test_oversize_sparse_object_rejected_before_read(self) -> None:
        vault = self.copy_base("sparse")
        name = vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.2.md").hex() + ".enc"
        with open(vault / name, "r+b") as f:
            f.truncate(vr.MAX_PACKET_BYTES + 1)
        self.assert_rejected_no_output(vault, self.base / "sparse-out")

    def test_missing_files_unknown_items_and_deletion_boundary(self) -> None:
        init_name = vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.1.md").hex() + ".enc"
        app_name = vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.7.md").hex() + ".enc"

        v1 = self.copy_base("miss-init")
        (v1 / init_name).unlink()
        self.assert_rejected_no_output(v1, self.base / "miss-init-out")

        v2 = self.copy_base("miss-hdr")
        (v2 / "vault.mlv").unlink()
        self.assert_rejected_no_output(v2, self.base / "miss-hdr-out")

        # Protocol boundary: H does not commit to later appended files, so deleting an appended object is undetectable.
        v3 = self.copy_base("miss-app")
        (v3 / app_name).unlink()
        out3 = self.base / "miss-app-out"
        vr.recover_vault(v3, out3, password=PASSWORD)
        expected = dict(base_expected())
        del expected[f"{RECORD_A}.7.md"]
        self.assertEqual(tree_files(out3), expected)

        # Whole-directory rollback to a pre-append snapshot is likewise accepted (documented limitation).
        v4 = self.copy_base("rollback")
        (v4 / (vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.2.md").hex() + ".enc")).unlink()
        (v4 / app_name).unlink()
        out4 = self.base / "rollback-out"
        vr.recover_vault(v4, out4, password=PASSWORD)
        self.assertNotIn(f"{RECORD_A}.7.md", tree_files(out4))

        bad_names = ["notes.txt", ".DS_Store", "vault.mlv.bak", "ab12.enc", ("A" * 64) + ".enc", "subdir"]
        for i, bad_name in enumerate(bad_names):
            with self.subTest(bad_name=bad_name):
                v = self.copy_base(f"unk-{i}")
                target = v / bad_name
                if bad_name == "subdir":
                    target.mkdir()
                else:
                    target.write_bytes(b"unexpected")
                self.assert_rejected_no_output(v, self.base / f"unk-out-{i}")

    def test_hardlinks_rejected_for_objects_and_header(self) -> None:
        vault = self.copy_base("hard")
        extra_hardlink = self.base / "external-hardlink.enc"
        header_path = vault / "vault.mlv"
        os.link(header_path, extra_hardlink)
        try:
            self.assert_rejected_no_output(vault, self.base / "hard-out-h")
        finally:
            extra_hardlink.unlink()
        vr.recover_vault(vault, self.base / "hard-ok-after", password=PASSWORD)

        vault2 = self.copy_base("hard2")
        some_enc = next(vault2.glob("*.enc"))
        link_name = vault2 / ("0" * 63 + "1.enc")
        os.link(some_enc, link_name)
        self.assert_rejected_no_output(vault2, self.base / "hard-out-o")

    def test_symlinks_junctions_and_linked_roots_rejected(self) -> None:
        real_target = self.base / "real-target"
        real_target.write_bytes(b"outside")
        vault = self.copy_base("sym")
        guide_name = vr.compute_object_id(MASTER_KEY, vr.GUIDE_NAME).hex() + ".enc"
        obj = vault / guide_name
        saved = obj.read_bytes()
        obj.unlink()
        try:
            obj.symlink_to(real_target)
            self.assert_rejected_no_output(vault, self.base / "sym-out-obj")
        finally:
            remove_link(obj)
            obj.write_bytes(saved)

        sym_root = self.base / "sym-root"
        sym_root.symlink_to(vault, target_is_directory=True)
        try:
            self.assert_rejected_no_output(sym_root, self.base / "sym-out-root")
        finally:
            remove_link(sym_root)

        if os.name == "nt":
            junction = vault / (("1" * 64) + ".enc")
            subprocess.run(["cmd", "/c", "mklink", "/J", str(junction), str(self.base)], check=True, capture_output=True)
            try:
                self.assert_rejected_no_output(vault, self.base / "junc-out-entry")
            finally:
                remove_link(junction)
            junc_root = self.base / "junc-root"
            subprocess.run(["cmd", "/c", "mklink", "/J", str(junc_root), str(vault)], check=True, capture_output=True)
            try:
                self.assert_rejected_no_output(junc_root, self.base / "junc-out-root")
            finally:
                remove_link(junc_root)

        dangling_out = self.base / "dangling-out"
        dangling_out.symlink_to(self.base / "nonexistent-target", target_is_directory=True)
        try:
            with self.assertRaises(vr.ConflictError):
                vr.recover_vault(vault, dangling_out, password=PASSWORD)
            self.assertTrue(os.path.islink(dangling_out))
        finally:
            remove_link(dangling_out)

    def test_append_rules_and_atomic_no_overwrite_writer(self) -> None:
        vault = self.copy_base("append")
        header_before = (vault / "vault.mlv").read_bytes()
        name_v3 = append_vault_record(
            str(vault), MASTER_KEY, f"{RECORD_A}.3.md", b"version three", nonce_for("v3")
        )
        self.assertTrue((vault / name_v3).is_file())
        self.assertEqual((vault / "vault.mlv").read_bytes(), header_before)

        with self.assertRaises(vr.ConflictError):
            append_vault_record(str(vault), MASTER_KEY, f"{RECORD_A}.3.md", b"DIFFERENT", nonce_for("v3b"))
        self.assertEqual((vault / "vault.mlv").read_bytes(), header_before)

        for bad_rel in (f"{RECORD_A}.4.md".replace(".md", ".txt"), "附件/late.bin", vr.GUIDE_NAME):
            with self.subTest(rel=bad_rel):
                with self.assertRaises(vr.FormatError):
                    append_vault_record(str(vault), MASTER_KEY, bad_rel, b"x")
        self.assertEqual((vault / "vault.mlv").read_bytes(), header_before)

        # Pre-existing foreign file at the deterministic object filename must not be overwritten.
        victim_rel = "aaaaaaaaaaaaaaaa.1.md"
        oid, _ = vr.encrypt_object_packet(MASTER_KEY, SALT, victim_rel, b"victim", nonce_for("victim"))
        victim_path = vault / (oid.hex() + ".enc")
        victim_blob = b"PRE-EXISTING" * 4
        victim_path.write_bytes(victim_blob)
        with self.assertRaises(vr.ConflictError):
            append_vault_record(str(vault), MASTER_KEY, victim_rel, b"NEW", nonce_for("v3c"))
        self.assertEqual(victim_path.read_bytes(), victim_blob)
        victim_path.unlink()

        out = self.base / "append-out"
        vr.recover_vault(vault, out, password=PASSWORD)
        exported = tree_files(out)
        self.assertEqual(exported[f"{RECORD_A}.3.md"], b"version three")
        for rel, data in base_expected().items():
            self.assertEqual(exported[rel], data)
        self.assertEqual(len(exported), len(base_expected()) + 1)

    def test_crafted_outside_h_nonrecord_and_id_mismatch_rejected(self) -> None:
        guide = (vr.GUIDE_NAME.encode(), guide_bytes(), True)
        rec = (f"{RECORD_A}.1.md".encode(), b"r1", True)
        extra_att = (f"附件/late.bin".encode(), b"late attachment", False)
        v1 = build_custom_vault(self.base / "late-att", [guide, rec, extra_att])
        self.assertEqual(self.assert_rejected_no_output(v1, self.base / "late-att-out"), vr.FormatError)

        # Initial H lists a random ID whose .enc file was never written: slots are valid for that H, still rejected.
        ghost_id = b"\xaa" * 32
        v2 = build_custom_vault(
            self.base / "ghost",
            [guide, rec],
            header_ids=[ghost_id] + [raw_id(MASTER_KEY, guide[0]), raw_id(MASTER_KEY, rec[0])],
        )
        self.assertEqual(self.assert_rejected_no_output(v2, self.base / "ghost-out"), vr.FormatError)

        # Valid GCM tag under filename ID, but plaintext path hashes to a different ID.
        v3 = build_custom_vault(self.base / "id-mismatch", [guide, rec])
        claimed_path = b"0123456789abcdef.9.md"
        actual_path_id = raw_id(MASTER_KEY, claimed_path)
        filename_id = b"\x11" * 32
        while filename_id == actual_path_id:
            filename_id = bytes([filename_id[0] + 1]) + filename_id[1:]
        nonce = nonce_for("mismatch")
        pt = claimed_path + b"\x00payload"
        pkt = nonce + AESGCM(MASTER_KEY).encrypt(nonce, pt, b"MLV1" + SALT + filename_id)
        (v3 / (filename_id.hex() + ".enc")).write_bytes(pkt)
        self.assertEqual(self.assert_rejected_no_output(v3, self.base / "id-mismatch-out"), vr.FormatError)

    def test_path_grammar_attacks_rejected_with_valid_crypto(self) -> None:
        bad_strings = [
            "../escape.md",
            "附件/../../escape.md",
            "/abs/path.md",
            "附件\\backslash.bin",
            "附件//empty-segment",
            "附件/endslash/",
            "附件",
            ".",
            "..",
            "附件/.",
            "附件/..",
            "附件/CON",
            "附件/con.txt",
            "附件/NUL.md",
            "附件/aux.data",
            "附件/COM1.log",
            "附件/lpt9.txt",
            "附件/CONIN$",
            "附件/conin$",
            "附件/CONOUT$",
            "附件/conout$.txt",
            "附件/CONIN$ .dat",
            "附件/CONIN$.dat",
            "附件/CON .txt",
            "附件/com¹.txt",
            "附件/LPT³",
            "附件/trailingdot.",
            "附件/trailing-dot-and-space. ",
            "附件/ leading-space.bin",
            "附件/trailing-space ",
            "附件/tab\there.bin",
            "附件/del\x7fhere.bin",
            "附件/c1\x85here.bin",
            "附件/c0\x1fhere.bin",
            "附件/a<b.bin",
            "附件/a>b.bin",
            "附件/a:b.bin",
            '附件/a"b.bin',
            "附件/a|b.bin",
            "附件/a?b.bin",
            "附件/a*b.bin",
            "0123456789ABCDEF.1.md",
            f"{RECORD_A}.01.md",
            f"{RECORD_A}.0.md",
            f"{RECORD_A}.-1.md",
            f"{RECORD_A}.1.MD",
            "0123456789abcde.1.md",
            "0123456789abcdef0.1.md",
            f"sub/{RECORD_A}.1.md",
            "notes.txt",
            "档案格式.md.bak",
            "附件/" + "x" * 256,
            "附件/" + ("汉" * 86),  # 258 UTF-8 bytes in one segment
        ]
        long_path_4097 = self._attachment_path_of_bytes(4097)
        bad_strings.append(long_path_4097)

        for idx, rel in enumerate(bad_strings):
            with self.subTest(path=rel[:40]):
                path_bytes = rel.encode("utf-8")
                items = [(vr.GUIDE_NAME.encode(), guide_bytes(), True), (path_bytes, b"payload", False)]
                # Try outside H first (record-looking bad names or non-records both forbidden unless legal record).
                vault = build_custom_vault(self.base / f"badpath-{idx}", items)
                self.assert_rejected_no_output(
                    vault, self.base / f"badpath-out-{idx}", password=None, recovery_key=RECOVERY_KEY.hex()
                )

        # Also test inside H (so H membership is not what rejects them, only path grammar).
        for idx, rel in enumerate(bad_strings):
            with self.subTest(in_h=rel[:40]):
                path_bytes = rel.encode("utf-8")
                oid = raw_id(MASTER_KEY, path_bytes)
                items = [
                    (vr.GUIDE_NAME.encode(), guide_bytes(), True),
                    (path_bytes, b"payload", True),
                ]
                vault = build_custom_vault(self.base / f"badpath-h-{idx}", items)
                self.assert_rejected_no_output(
                    vault, self.base / f"badpath-h-out-{idx}", password=None, recovery_key=RECOVERY_KEY.hex()
                )

        # Direct NUL-in-string check (NUL byte in packet is the delimiter by definition).
        with self.assertRaises(vr.PathSafetyError):
            vr.validate_relative_path("附件/a\x00b")
        self.assertEqual(vr.validate_relative_path("附件/mid\ufeffmark.bin"), "attachment")
        # Device names: only ASCII case folding and COM/LPT 1..9 (or superscripts); non-ASCII letters never fold.
        self.assertEqual(vr.validate_relative_path("附件/COM10.txt"), "attachment")
        self.assertEqual(vr.validate_relative_path("附件/LPT0"), "attachment")
        self.assertEqual(vr.validate_relative_path("附件/CON\u0131N$.txt"), "attachment")

    def test_zero_byte_attachment_and_shortest_attachment_path(self) -> None:
        shortest = "附件/a"  # 8 UTF-8 bytes: shortest legal attachment path
        self.assertEqual(len(shortest.encode("utf-8")), 8)
        items = [(vr.GUIDE_NAME.encode(), guide_bytes(), True), (shortest.encode(), b"", True)]
        vault = build_custom_vault(self.base / "empty-att", items)
        out = self.base / "empty-att-out"
        summary = vr.recover_vault(vault, out, password=None, recovery_key=RECOVERY_KEY.hex())
        self.assertEqual(summary.attachments, 1)
        exported = tree_files(out)
        self.assertEqual(exported[shortest], b"")
        self.assertTrue((out / "附件" / "a").is_file())

    def _attachment_path_of_bytes(self, total_bytes: int) -> str:
        prefix = "附件/"
        overhead = len(prefix.encode("utf-8"))  # 7
        # 16 segments -> 15 separating slashes: 7 + sum(len) + 15 = total_bytes
        lengths = []
        left = total_bytes - overhead - 15
        for _ in range(15):
            lengths.append(min(255, left - 15))  # reserve at least 1 byte per remaining segment
            left -= lengths[-1]
        lengths.append(left)
        assert sum(lengths) == total_bytes - overhead - 15
        assert all(1 <= n <= 255 for n in lengths)
        path = prefix + "/".join("x" * n for n in lengths)
        assert len(path.encode("utf-8")) == total_bytes
        return path

    def test_raw_non_utf8_overlong_and_bom_paths_rejected(self) -> None:
        guide_b = vr.GUIDE_NAME.encode("utf-8")
        bad_raw = [
            b"\xff\xfe invalid utf8",
            b"\xe9\x99\x84\xe4\xbb\xb6/\xc0\xae",  # overlong dot
            b"\xe9\x99\x84\xe4\xbb\xb6/\xc0\xaf",  # overlong slash
            b"\xed\xa0\x80",  # encoded surrogate
            b"\xef\xbb\xbf" + guide_b,  # BOM prefix
            b"",
        ]
        for i, pb in enumerate(bad_raw):
            with self.subTest(i=i):
                vault = build_custom_vault(
                    self.base / f"rawbad-{i}", [(guide_b, guide_bytes(), True), (pb, b"x", True)]
                )
                self.assert_rejected_no_output(
                    vault, self.base / f"rawbad-out-{i}", password=None, recovery_key=RECOVERY_KEY.hex()
                )

    def test_path_conflicts_nfc_lower_file_dir_and_non_nfc_allowed(self) -> None:
        cases = [
            ["附件/ReadMe.txt", "附件/readme.txt"],
            ["附件/café.txt", "附件/cafe\u0301.txt"],
            ["附件/straße", "附件/STRAßE"],
            ["附件/a", "附件/a/b"],
            ["附件/A", "附件/a/b"],
            ["附件/目录", "附件/目录/子"],
        ]
        for idx, pair in enumerate(cases):
            with self.subTest(pair=pair):
                # Unit check and full on-disk crafted check (both in H as legal attachment paths).
                with self.assertRaises(vr.PathSafetyError):
                    vr.validate_path_set([vr.GUIDE_NAME, pair[0], pair[1]])
                items = [(vr.GUIDE_NAME.encode(), guide_bytes(), True)] + [
                    (p.encode("utf-8"), b"data", True) for p in pair
                ]
                vault = build_custom_vault(self.base / f"conflict-{idx}", items)
                self.assert_rejected_no_output(vault, self.base / f"conflict-out-{idx}")

        # 'ß' and 'ss' must NOT conflict (lower, not full casefold).
        vr.validate_path_set(["附件/ß", "附件/ss", "附件/straße.txt", "附件/strasse.txt"])

        # Single non-NFC path is legal and exported with exact original path string.
        non_nfc = "附件/cafe\u0301-原样.txt"
        items = [(vr.GUIDE_NAME.encode(), guide_bytes(), True), (non_nfc.encode("utf-8"), b"raw-nfc", True)]
        vault = build_custom_vault(self.base / "non-nfc-ok", items)
        out = self.base / "non-nfc-out"
        vr.recover_vault(vault, out, password=PASSWORD)
        self.assertEqual(tree_files(out), {vr.GUIDE_NAME: guide_bytes(), non_nfc: b"raw-nfc"})

        # Exact path byte length 4096 and segment byte length 255 boundaries are accepted.
        max_path = self._attachment_path_of_bytes(4096)
        self.assertEqual(vr.validate_relative_path("附件/" + "y" * 255), "attachment")
        self.assertEqual(vr.validate_relative_path(max_path), "attachment")
        seg_bytes = "附件/" + "x" * 255
        vault2 = build_custom_vault(
            self.base / "maxpath-v",
            [(vr.GUIDE_NAME.encode(), guide_bytes(), True), (max_path.encode(), b"m" * 1000, True)],
        )
        out2 = self.base / "maxpath-out"
        vr.recover_vault(vault2, out2, password=PASSWORD)
        self.assertEqual(tree_files(out2)[max_path], b"m" * 1000)
        self.assertIn(vr.GUIDE_NAME, tree_files(out2))

    def test_record_version_total_limit_10000_attachments_excluded(self) -> None:
        # Build 10001 legal record packets + guide + 20 attachments in memory and mock disk reads only.
        packets: dict[str, bytes] = {}
        ids: list[bytes] = []
        drop_name = ""
        for i in range(10001):
            rel = f"{i:016x}.1.md"
            oid, pkt = vr.encrypt_object_packet(MASTER_KEY, SALT, rel, b"v", nonce_for(f"rl-{i}"))
            name = oid.hex() + ".enc"
            packets[name] = pkt
            ids.append(oid)
            if i == 10000:
                drop_name = name
        guide_id, guide_pkt = vr.encrypt_object_packet(MASTER_KEY, SALT, vr.GUIDE_NAME, guide_bytes(), nonce_for("rl-g"))
        packets[guide_id.hex() + ".enc"] = guide_pkt
        ids.append(guide_id)
        for i in range(20):
            rel = f"附件/att-{i}.bin"
            oid, pkt = vr.encrypt_object_packet(MASTER_KEY, SALT, rel, b"a", nonce_for(f"rl-a-{i}"))
            packets[oid.hex() + ".enc"] = pkt
            ids.append(oid)

        drop_oid = bytes.fromhex(drop_name[:-4])
        ids_sorted = sorted(oid for oid in ids if oid != drop_oid)
        h_bytes = b"MLV1" + SALT + len(ids_sorted).to_bytes(4, "big") + b"".join(ids_sorted)
        header = vr.VaultHeader(SALT, tuple(ids_sorted), h_bytes, b"" * 60, b"" * 60)

        def fake_read(path: str, *args: object, **kwargs: object) -> bytes:
            return packets[os.path.basename(path)]

        with mock.patch.object(vr, "_read_verified_file", side_effect=fake_read):
            objects_10000 = {name: mock.Mock() for name in packets if name != drop_name}
            entries = vr._verify_pass1("unused", header, MASTER_KEY, objects_10000)
            self.assertEqual(len(entries), 1 + 20 + 10000)

            # Keep H unchanged (10021 initial IDs) and append the 10001st record outside H: 10001 total -> reject.
            objects_10001 = {name: mock.Mock() for name in packets}
            with self.assertRaises(vr.FormatError):
                vr._verify_pass1("unused", header, MASTER_KEY, objects_10001)

    def test_overwrite_refusal_and_target_containment(self) -> None:
        vault = self.copy_base("overwrite")
        existing_empty = self.base / "already-empty"
        existing_empty.mkdir()
        with self.assertRaises(vr.ConflictError):
            vr.recover_vault(vault, existing_empty, password=PASSWORD)
        self.assertEqual(list(existing_empty.iterdir()), [])

        existing_nonempty = self.base / "already-full"
        existing_nonempty.mkdir()
        (existing_nonempty / "keep.txt").write_bytes(b"KEEP-ME")
        with self.assertRaises(vr.ConflictError):
            vr.recover_vault(vault, existing_nonempty, password=PASSWORD)
        self.assertEqual((existing_nonempty / "keep.txt").read_bytes(), b"KEEP-ME")

        existing_file = self.base / "plain-file"
        existing_file.write_bytes(b"file-bytes")
        with self.assertRaises(vr.ConflictError):
            vr.recover_vault(vault, existing_file, password=PASSWORD)
        self.assertEqual(existing_file.read_bytes(), b"file-bytes")

        for bad_out in (vault, vault / "inner-out"):
            with self.subTest(out=str(bad_out)):
                with self.assertRaises(vr.ConflictError):
                    vr.recover_vault(vault, bad_out, password=PASSWORD)
        self.assertFalse((vault / "inner-out").exists())

        # Sibling whose name shares a string prefix with the source must NOT be mistaken for nested.
        sibling = self.base / (vault.name + "-sibling-out")
        vr.recover_vault(vault, sibling, password=PASSWORD)
        first_snapshot = tree_files(sibling)
        self.assertEqual(first_snapshot, base_expected())

        # Second export to the same target is refused and never overwrites.
        (sibling / "added-later.txt").write_bytes(b"user-added")
        with self.assertRaises(vr.ConflictError):
            vr.recover_vault(vault, sibling, password=PASSWORD)
        self.assertEqual((sibling / "added-later.txt").read_bytes(), b"user-added")
        for rel, data in first_snapshot.items():
            self.assertEqual((sibling / rel).read_bytes(), data)

    def test_source_changes_between_passes_rejected_before_writing(self) -> None:
        vault = self.copy_base("race-pre")
        out = self.base / "race-pre-out"
        real_prepare = vr._prepare_target

        def tamper_after_pass1(vdir: str, od: str) -> object:
            result = real_prepare(vdir, od)
            name = vr.compute_object_id(MASTER_KEY, f"{RECORD_A}.2.md").hex() + ".enc"
            (Path(vdir) / name).write_bytes(b"corrupted-between-passes")
            return result

        with mock.patch.object(vr, "_prepare_target", side_effect=tamper_after_pass1):
            with self.assertRaises(vr.VaultError):
                vr.recover_vault(vault, out, password=PASSWORD)
        self.assertFalse(out.exists())

        vault2 = self.copy_base("race-entry")
        out2 = self.base / "race-entry-out"
        (vault2 / "unknown-added.tmp").write_bytes(b"x")
        # Added between pass1 and pass2 via prepare hook so initial scan was clean.
        (vault2 / "unknown-added.tmp").unlink()

        def add_unknown(vdir: str, od: str) -> object:
            result = real_prepare(vdir, od)
            (Path(vdir) / "unknown-added.tmp").write_bytes(b"x")
            return result

        with mock.patch.object(vr, "_prepare_target", side_effect=add_unknown):
            with self.assertRaises(vr.VaultError):
                vr.recover_vault(vault2, out2, password=PASSWORD)
        self.assertFalse(out2.exists())

    def test_source_mutation_mid_pass2_cleans_all_written_plaintext(self) -> None:
        vault = self.copy_base("mid-pass2")
        out = self.base / "mid-pass2-out"
        real_write = vr._write_new_file
        last_rel = sorted(base_expected(), reverse=True)[0]
        last_enc = vault / (vr.compute_object_id(MASTER_KEY, last_rel).hex() + ".enc")
        calls = 0

        def write_then_tamper(*args: object, **kwargs: object) -> None:
            nonlocal calls
            real_write(*args, **kwargs)  # type: ignore[arg-type]
            calls += 1
            if calls == 1:
                with open(last_enc, "ab") as f:
                    f.write(b"tampered")
                    f.flush()
                    os.fsync(f.fileno())

        with mock.patch.object(vr, "_write_new_file", side_effect=write_then_tamper):
            with self.assertRaises(vr.VaultError):
                vr.recover_vault(vault, out, password=PASSWORD)
        self.assertFalse(os.path.lexists(out), "第二遍中途失败必须清除全部已写入明文与空目录")

    def test_partial_write_fsync_error_cleanup_and_cleanup_failure_warning(self) -> None:
        vault = self.copy_base("fsync-fail")
        out = self.base / "fsync-fail-out"
        real_fsync = os.fsync
        state = {"count": 0}

        def flaky_fsync(fd: int) -> None:
            state["count"] += 1
            if state["count"] == 2:
                raise OSError("simulated disk full / fsync error")
            real_fsync(fd)

        with mock.patch.object(os, "fsync", side_effect=flaky_fsync):
            with self.assertRaises(vr.IoSafetyError):
                vr.recover_vault(vault, out, password=PASSWORD)
        self.assertFalse(os.path.lexists(out))

        # Now make cleanup itself fail: tool must raise CleanupError explicitly warning about residual plaintext.
        state["count"] = 0
        with mock.patch.object(os, "fsync", side_effect=flaky_fsync), mock.patch.object(
            os, "unlink", side_effect=PermissionError("simulated lock")
        ):
            with self.assertRaises(vr.CleanupError) as ctx:
                vr.recover_vault(vault, out, password=PASSWORD)
        self.assertIn("残留", str(ctx.exception))
        self.assertIn("明文", str(ctx.exception))
        self.assertTrue(out.exists(), "清理失败时测试文件确实存在，工具不得谎报已删除")

    def test_writer_header_last_and_failed_creation_leaves_nothing(self) -> None:
        import mlv1_writer as w

        created = create_vault_data(
            {vr.GUIDE_NAME: guide_bytes(), f"{RECORD_A}.1.md": record_bytes(RECORD_A, 1, "b")}, password=PASSWORD
        )
        vault_dir = self.base / "writer-order"
        order: list[str] = []
        real_pub = w.atomic_publish_no_replace

        def record_pub(dest: str, data: bytes) -> None:
            order.append(os.path.basename(dest))
            real_pub(dest, data)

        with mock.patch.object(w, "atomic_publish_no_replace", side_effect=record_pub):
            w.publish_new_vault(str(vault_dir), created)
        self.assertEqual(order[-1], "vault.mlv")
        self.assertEqual(len(order), 3)
        self.assertFalse(any(name.startswith(".publish-") for name in os.listdir(vault_dir)))

        failing_dir = self.base / "writer-fail"

        def fail_on_header(dest: str, data: bytes) -> None:
            if os.path.basename(dest) == "vault.mlv":
                raise OSError("simulated header publish failure")
            real_pub(dest, data)

        with mock.patch.object(w, "atomic_publish_no_replace", side_effect=fail_on_header):
            with self.assertRaises(OSError):
                w.publish_new_vault(str(failing_dir), created)
        self.assertFalse(failing_dir.exists(), "头发布失败不得残留部分对象或头文件")

    def test_unicode15_conflict_key_fixed_vectors_and_table(self) -> None:
        self.assertEqual(vr.segment_conflict_key("ΟΣ-Α"), "οσ-α")
        self.assertNotEqual("ΟΣ-Α".lower(), "οσ-α")  # whole-string lower uses context final sigma
        self.assertEqual(vr.segment_conflict_key("İ"), "i\u0307")
        self.assertEqual([ord(c) for c in vr.segment_conflict_key("İ")], [0x69, 0x307])
        self.assertEqual(vr.segment_conflict_key("ß"), "ß")
        self.assertEqual(vr.segment_conflict_key("\u13a0"), "\uab70")
        self.assertEqual(vr.segment_conflict_key("U+13A0"), "u+13a0")

        vr.validate_path_set(["附件/ß", "附件/ss", "附件/straße.txt", "附件/strasse.txt"])
        vr.validate_path_set(["附件/ΟΣ-Α", "附件/ος-α"])
        with self.assertRaises(vr.PathSafetyError):
            vr.validate_path_set(["附件/ΟΣ-Α", "附件/οσ-α"])
        with self.assertRaises(vr.PathSafetyError):
            vr.validate_path_set(["附件/\u13a0x", "附件/\uab70X"])
        with self.assertRaises(vr.PathSafetyError):
            vr.validate_path_set(["附件/İ", "附件/i\u0307"])

        # On any Unicode 15.0 runtime, the frozen table must equal per-codepoint chr(cp).lower() everywhere.
        if unicodedata.unidata_version == "15.0.0":
            for cp in range(0x110000):
                if not (0xD800 <= cp <= 0xDFFF):
                    ch = chr(cp)
                    self.assertEqual(vr._u15_lower_char(ch), ch.lower(), f"U+{cp:04X}")

    def test_cli_subprocess_rejects_sensitive_args_and_piped_stdin(self) -> None:
        script = str(Path(__file__).resolve().parents[1] / "vault_recovery.py")
        vault = self.copy_base("cli")
        canary = "S3cr3t-Canary-DoNotEcho-778899"
        env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8", MLV1_PASSWORD=PASSWORD)

        for i, argv in enumerate(
            [
                ["--password", canary],
                ["--recovery-key", canary],
                ["--key=" + canary],
                ["--pass", canary],
                [str(vault), str(self.base / "cli-o5"), "--unknown-flag", canary],
            ]
        ):
            out = self.base / f"cli-o{i}"
            cmd = [sys.executable, script] + (argv if i < 4 else argv[:1] + argv[1:2] + argv[2:])
            if i < 4:
                cmd += [str(vault), str(out)]
            proc = subprocess.run(cmd, capture_output=True, input=b"", env=env, timeout=60)
            combined = proc.stdout + proc.stderr
            self.assertNotEqual(proc.returncode, 0)
            self.assertNotIn(canary.encode(), combined, "敏感参数值绝不能出现在输出中")
            self.assertNotIn(PASSWORD.encode(), combined)
            self.assertFalse(os.path.lexists(out))

        piped_out = self.base / "cli-piped-out"
        proc = subprocess.run(
            [sys.executable, script, str(vault), str(piped_out)],
            input=(PASSWORD + "\n" + vr.CONFIRM_PHRASE + "\n").encode("utf-8"),
            capture_output=True,
            env=env,
            timeout=60,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertNotIn(PASSWORD.encode(), proc.stdout + proc.stderr)
        self.assertFalse(piped_out.exists())

    def _run_main_interactive(self, argv: list[str], secret: str, confirmation: str | object) -> tuple[int, str, str, list[str]]:
        events: list[str] = []

        class FakeTty(io.StringIO):
            def isatty(self) -> bool:
                return True

        stdout, stderr = io.StringIO(), io.StringIO()
        real_pass1 = vr._verify_pass1

        def spy_pass1(*args: object, **kwargs: object) -> object:
            events.append("pass1")
            return real_pass1(*args, **kwargs)  # type: ignore[arg-type]

        def fake_getpass(prompt: str = "") -> str:
            self.assertNotIn(secret, prompt)
            events.append("getpass")
            return secret

        def fake_input(prompt: str = "") -> str:
            events.append("confirm")
            if confirmation is EOFError:
                raise EOFError()
            return confirmation  # type: ignore[return-value]

        with mock.patch.object(sys, "stdin", FakeTty()), mock.patch.object(
            vr.getpass, "getpass", side_effect=fake_getpass
        ), mock.patch("builtins.input", side_effect=fake_input), mock.patch.object(
            vr, "_verify_pass1", side_effect=spy_pass1
        ), contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            rc = vr.main(argv)
        return rc, stdout.getvalue(), stderr.getvalue(), events

    def test_cli_interactive_confirmation_order_and_no_secret_output(self) -> None:
        vault = self.copy_base("cli-ok")
        out = self.base / "cli-ok-out"
        rc, out_text, err_text, events = self._run_main_interactive([str(vault), str(out)], PASSWORD, vr.CONFIRM_PHRASE)
        self.assertEqual(rc, 0, err_text)
        self.assertEqual(events[:3], ["getpass", "confirm", "pass1"])
        self.assertIn("明文风险警告", err_text)
        self.assertNotIn(PASSWORD, out_text + err_text)
        self.assertEqual(tree_files(out), base_expected())

        rk_out = self.base / "cli-rk-out"
        rk_hex = RECOVERY_KEY.hex()
        rc, out_text, err_text, _ = self._run_main_interactive(
            [str(vault), str(rk_out), "--auth", "recovery"], rk_hex, vr.CONFIRM_PHRASE
        )
        self.assertEqual(rc, 0, err_text)
        self.assertNotIn(rk_hex, out_text + err_text)
        self.assertEqual(tree_files(rk_out), base_expected())

    def test_cli_decline_confirmation_aborts_before_decrypting_objects(self) -> None:
        for idx, answer in enumerate(["yes", "y", "确认导出", vr.CONFIRM_PHRASE + " ", "", EOFError]):
            with self.subTest(answer=answer):
                vault = self.copy_base(f"decline-{idx}")
                out = self.base / f"decline-out-{idx}"
                rc, out_text, err_text, events = self._run_main_interactive([str(vault), str(out)], PASSWORD, answer)
                self.assertEqual(rc, 1)
                self.assertIn("明文风险警告", err_text)
                self.assertNotIn("pass1", events)
                self.assertFalse(out.exists())
                self.assertNotIn(PASSWORD, out_text + err_text)

        # Malformed recovery key is rejected before confirmation prompt.
        out = self.base / "bad-rk-cli-out"
        with mock.patch.object(sys, "stdin", mock.Mock(isatty=lambda: True)), mock.patch.object(
            vr.getpass, "getpass", return_value="ABCD"
        ), mock.patch("builtins.input") as inp, contextlib.redirect_stderr(io.StringIO()):
            rc = vr.main([str(template_vault()), str(out), "--auth", "recovery"])
        self.assertEqual(rc, 1)
        inp.assert_not_called()
        self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
