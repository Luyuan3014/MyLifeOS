from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import generate_vectors as gv
import vault_recovery as vr
from argon2.low_level import Type, hash_secret_raw
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

TOOL_DIR = Path(__file__).resolve().parents[1]
VECTORS_DIR = TOOL_DIR / "vectors"
GENERATOR_SCRIPT = TOOL_DIR / "generate_vectors.py"


def independent_argon2id(password_utf8: bytes, salt: bytes) -> bytes:
    return hash_secret_raw(
        secret=password_utf8,
        salt=salt,
        time_cost=3,
        memory_cost=65536,
        parallelism=4,
        hash_len=32,
        type=Type.ID,
        version=19,
    )


def independent_id(master: bytes, path_utf8: bytes) -> bytes:
    inner_key = hmac.new(master, b"MLV1-name", hashlib.sha256).digest()
    return hmac.new(inner_key, path_utf8, hashlib.sha256).digest()


def read_tree(root: Path) -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    for current, dirs, files in os.walk(root):
        dirs.sort()
        for name in files:
            p = Path(current) / name
            out[p.relative_to(root).as_posix()] = p.read_bytes()
    return out


def expected_files_for(vault_meta: dict) -> dict[str, bytes]:
    return {
        obj["path"]: base64.b64decode(obj["content_base64"], validate=True)
        for obj in vault_meta["objects"]
    }


class InteropVectorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.manifest = json.loads((VECTORS_DIR / "manifest.json").read_text(encoding="utf-8"))
        cls.vaults = {v["id"]: v for v in cls.manifest["vaults"]}

    def test_manifest_utf8_no_bom_and_argon2_kat(self) -> None:
        raw = (VECTORS_DIR / "manifest.json").read_bytes()
        self.assertFalse(raw.startswith(b"\xef\xbb\xbf"))
        self.assertNotIn(b"\r\n", raw)
        self.assertEqual(self.manifest["schema"], "mlv1-interop-vectors-v1")
        self.assertEqual(self.manifest["unicode_version"], "15.0.0")
        self.assertEqual(
            self.manifest["argon2id"], {"version": 19, "m_kib": 65536, "t": 3, "p": 4, "hash_len": 32}
        )
        for kat in self.manifest["kdf_kat"]:
            pw = bytes.fromhex(kat["password_utf8_hex"])
            salt = bytes.fromhex(kat["salt_hex"])
            expected = bytes.fromhex(kat["k_hex"])
            self.assertEqual(independent_argon2id(pw, salt), expected)
            self.assertEqual(vr.derive_password_key(pw.decode("utf-8"), salt), expected)

    def test_manifest_conflict_key_cases(self) -> None:
        expected = {
            "ΟΣ-Α": "οσ-α",
            "İ": "i\u0307",
            "ß": "ß",
            "ss": "ss",
            "\u13a0": "\uab70",
            "cafe\u0301": "café",
            "café": "café",
            "straße": "straße",
            "ΟΣ": "οσ",
        }
        self.assertEqual(len(self.manifest["conflict_key_cases"]), len(expected))
        for item in self.manifest["conflict_key_cases"]:
            seg = item["segment"]
            key_hex = item["key_utf8_hex"]
            self.assertIn(seg, expected)
            self.assertEqual(expected[seg].encode("utf-8").hex(), key_hex)
            self.assertEqual(vr.segment_conflict_key(seg), expected[seg])

    def test_independent_binary_layout_slot_and_object_verification(self) -> None:
        self.assertEqual(set(self.vaults), {"main-vault", "new-vault"})
        for vid, meta in self.vaults.items():
            with self.subTest(vault=vid):
                raw = (VECTORS_DIR / vid / "vault.mlv").read_bytes()
                self.assertEqual(hashlib.sha256(raw).hexdigest(), meta["vault_mlv_sha256"])
                self.assertEqual(len(raw), meta["vault_mlv_size"])

                salt = bytes.fromhex(meta["salt_hex"])
                ids_hex = meta["initial_ids_hex"]
                count = len(ids_hex)
                self.assertTrue(1 <= count <= 100000)
                self.assertEqual(len(ids_hex), len(set(ids_hex)))
                raw_ids = [bytes.fromhex(h) for h in ids_hex]
                self.assertTrue(all(a < b for a, b in zip(raw_ids, raw_ids[1:])))

                expected_h = b"MLV1" + salt + count.to_bytes(4, "big") + b"".join(raw_ids)
                self.assertEqual(raw[: len(expected_h)], expected_h)
                self.assertEqual(meta["header_hex"], expected_h.hex())
                slot_p = raw[len(expected_h) : len(expected_h) + 60]
                slot_r = raw[len(expected_h) + 60 :]
                self.assertEqual(len(raw), len(expected_h) + 120)
                self.assertEqual(meta["password_slot_hex"], slot_p.hex())
                self.assertEqual(meta["recovery_slot_hex"], slot_r.hex())

                master = bytes.fromhex(meta["master_key_hex"])
                recovery = bytes.fromhex(meta["recovery_key_hex"])
                password_utf8 = bytes.fromhex(meta["password_utf8_hex"])
                self.assertEqual(password_utf8, meta["password"].encode("utf-8"))
                self.assertEqual(len(meta["password"]), meta["password_codepoints"])
                self.assertEqual(len(password_utf8), meta["password_utf8_bytes"])
                self.assertGreaterEqual(meta["password_codepoints"], 12)
                self.assertLessEqual(meta["password_utf8_bytes"], 1024)
                self.assertNotIn(b"\x00", password_utf8)

                k = independent_argon2id(password_utf8, salt)
                # Independent AESGCM unwraps (bypassing vault_recovery helpers).
                self.assertEqual(AESGCM(k).decrypt(slot_p[:12], slot_p[12:], expected_h + b"P"), master)
                self.assertEqual(AESGCM(recovery).decrypt(slot_r[:12], slot_r[12:], expected_h + b"R"), master)

                initial_set = set(raw_ids)
                expected_paths = set()
                for obj in meta["objects"]:
                    expected_paths.add(obj["path"])
                    content = base64.b64decode(obj["content_base64"], validate=True)
                    self.assertEqual(len(content), obj["content_size"])
                    self.assertEqual(hashlib.sha256(content).hexdigest(), obj["content_sha256"])

                    path_utf8 = obj["path"].encode("utf-8")
                    oid = independent_id(master, path_utf8)
                    self.assertEqual(oid.hex(), obj["id_hex"])
                    self.assertEqual(obj["filename"], oid.hex() + ".enc")
                    self.assertEqual((obj["id_hex"] in ids_hex), obj["in_initial_h"])
                    self.assertEqual(oid in initial_set, obj["in_initial_h"])

                    packet = (VECTORS_DIR / vid / obj["filename"]).read_bytes()
                    self.assertEqual(len(packet), obj["packet_size"])
                    self.assertEqual(hashlib.sha256(packet).hexdigest(), obj["packet_sha256"])
                    aad = b"MLV1" + salt + oid
                    decrypted = AESGCM(master).decrypt(packet[:12], packet[12:], aad)
                    self.assertEqual(decrypted, path_utf8 + b"\x00" + content)

                # Every file in the vault directory is accounted for in the manifest.
                actual_dir_names = {p.name for p in (VECTORS_DIR / vid).iterdir()}
                self.assertEqual(actual_dir_names, {"vault.mlv"} | {o["filename"] for o in meta["objects"]})

        main_vault = self.vaults["main-vault"]
        self.assertIn("\u0301", main_vault["password"], "中文密码包含 NFD 组合符，验证不做 NFC 归一化")
        initial_paths = {o["path"] for o in main_vault["objects"] if o["in_initial_h"]}
        appended_paths = {o["path"] for o in main_vault["objects"] if not o["in_initial_h"]}
        self.assertEqual(len(main_vault["initial_ids_hex"]), 4)
        self.assertIn(vr.GUIDE_NAME, initial_paths)
        self.assertIn("附件/原始样本/二进制 0-255.bin", initial_paths)
        self.assertEqual(appended_paths, {"0123456789abcdef.2.md", "0123456789abcdef.7.md"})

        new_vault = self.vaults["new-vault"]
        self.assertEqual(len(new_vault["initial_ids_hex"]), 1)
        self.assertEqual(initial_paths_of(new_vault), {vr.GUIDE_NAME})

    def test_committed_vectors_match_generator_and_generator_refuses_overwrite(self) -> None:
        fresh = gv.build_vectors()
        self.assertEqual(fresh, gv.build_vectors(), "生成器输出必须完全确定")
        self.assertEqual(read_tree(VECTORS_DIR), fresh, "提交的 fixtures 必须与生成器逐字节一致")

        with tempfile.TemporaryDirectory(prefix="mlv1-vec-test-") as tmp:
            out1 = Path(tmp) / "v1"
            out2 = Path(tmp) / "v2"
            for out in (out1, out2):
                proc = subprocess.run(
                    [sys.executable, str(GENERATOR_SCRIPT), "--out", str(out)],
                    capture_output=True,
                    timeout=60,
                )
                self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
            self.assertEqual(read_tree(out1), fresh)
            self.assertEqual(read_tree(out1), read_tree(out2))

            again = subprocess.run(
                [sys.executable, str(GENERATOR_SCRIPT), "--out", str(out1)], capture_output=True, timeout=60
            )
            self.assertNotEqual(again.returncode, 0, "已存在的向量目录必须拒绝覆盖")
            self.assertEqual(read_tree(out1), fresh)

            check_ok = subprocess.run(
                [sys.executable, str(GENERATOR_SCRIPT), "--check", str(VECTORS_DIR)], capture_output=True, timeout=60
            )
            self.assertEqual(check_ok.returncode, 0)

            # Tampered vector copy fails --check.
            bad = Path(tmp) / "bad"
            shutil.copytree(VECTORS_DIR, bad)
            extra = next(p for p in bad.glob("main-vault/*.enc"))
            extra.write_bytes(extra.read_bytes()[:-1] + bytes([extra.read_bytes()[-1] ^ 1]))
            check_bad = subprocess.run(
                [sys.executable, str(GENERATOR_SCRIPT), "--check", str(bad)], capture_output=True, timeout=60
            )
            self.assertNotEqual(check_bad.returncode, 0)

    def test_recover_committed_vectors_both_methods_byte_exact_and_source_unchanged(self) -> None:
        with tempfile.TemporaryDirectory(prefix="mlv1-vec-rec-") as tmp:
            base = Path(tmp)
            for vid, meta in self.vaults.items():
                vault = VECTORS_DIR / vid
                before = read_tree(vault)
                expected = expected_files_for(meta)
                password_str = bytes.fromhex(meta["password_utf8_hex"]).decode("utf-8")

                out_pw = base / f"{vid}-pw"
                out_rk = base / f"{vid}-rk"
                vr.recover_vault(vault, out_pw, password=password_str)
                vr.recover_vault(vault, out_rk, recovery_key=meta["recovery_key_hex"])
                self.assertEqual(read_tree(out_pw), expected)
                self.assertEqual(read_tree(out_rk), expected)
                self.assertEqual(read_tree(vault), before, "恢复前后源向量目录必须逐字节不变")

                # NFD password with NFC normalization would produce different UTF-8 bytes and must fail.
                if vid == "main-vault":
                    nfc_pw = unicodedata.normalize("NFC", password_str)
                    self.assertNotEqual(nfc_pw.encode("utf-8"), password_str.encode("utf-8"))
                    with self.assertRaises(vr.AuthError):
                        vr.recover_vault(vault, base / f"{vid}-nfc-wrong", password=nfc_pw)
                    self.assertFalse((base / f"{vid}-nfc-wrong").exists())

    def test_committed_vector_tamper_and_outside_h_attachment_rejected(self) -> None:
        meta = self.vaults["main-vault"]
        master = bytes.fromhex(meta["master_key_hex"])
        with tempfile.TemporaryDirectory(prefix="mlv1-vec-neg-") as tmp:
            base = Path(tmp)
            v1 = base / "tamper-appended"
            shutil.copytree(VECTORS_DIR / "main-vault", v1)
            appended_enc = next(o["filename"] for o in meta["objects"] if o["path"] == "0123456789abcdef.7.md")
            p = v1 / appended_enc
            b = bytearray(p.read_bytes())
            b[20] ^= 0x40
            p.write_bytes(bytes(b))
            for kwargs in ({"password": meta["password"]}, {"recovery_key": meta["recovery_key_hex"]}):
                out = base / ("neg-out-" + next(iter(kwargs)))
                with self.assertRaises(vr.AuthError):
                    vr.recover_vault(v1, out, **kwargs)
                self.assertFalse(out.exists())

            v2 = base / "extra-attachment"
            shutil.copytree(VECTORS_DIR / "main-vault", v2)
            salt = bytes.fromhex(meta["salt_hex"])
            oid, pkt = vr.encrypt_object_packet(master, salt, "附件/不应该出现.bin", b"unexpected")
            (v2 / (oid.hex() + ".enc")).write_bytes(pkt)
            with self.assertRaises(vr.FormatError):
                vr.recover_vault(v2, base / "neg-out-att", password=meta["password"])
            self.assertFalse((base / "neg-out-att").exists())


def initial_paths_of(meta: dict) -> set[str]:
    return {o["path"] for o in meta["objects"] if o["in_initial_h"]}


if __name__ == "__main__":
    unittest.main()
