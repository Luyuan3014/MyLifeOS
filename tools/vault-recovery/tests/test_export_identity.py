"""Deterministic replacement and identity-verification tests for MLV1 export.

All data is synthetic fiction in per-test temporary directories. No real archives
are read, and no tests rely on timing races: replacements happen synchronously
inside mocked write hooks.
"""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import vault_recovery as vr
from mlv1_writer import create_vault_data, publish_new_vault

PASSWORD = "虚构导出身份测试密码甲乙丙丁戊己"
GUIDE = vr.GUIDE_NAME
ROOT_REC = "0123456789abcdef.1.md"
FATT_A = "附件/子目录/a.bin"
FATT_B = "附件/子目录/b.bin"
FATT_C = "附件/子目录/deep/c.bin"

ALL_CONTENT: dict[str, bytes] = {
    GUIDE: "# MyLifeOS 档案 · 第 1 版\n\n本说明仅用于虚构导出身份测试。\n".encode("utf-8"),
    ROOT_REC: b"# fictional root record\nversion one bytes\n",
    FATT_A: b"fictional-alpha-bytes-\x00\xff-001",
    FATT_B: b"fictional-bravo-bytes-\x00\xfe-002",
    FATT_C: b"fictional-charlie-bytes-\x00\xfd-003",
}


def make_vault(parent: Path, name: str = "vault") -> Path:
    created = create_vault_data(dict(ALL_CONTENT), password=PASSWORD)
    vault = parent / name
    publish_new_vault(str(vault), created)
    return vault


def read_tree(root: Path) -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    for current, dirs, files in os.walk(root):
        dirs.sort()
        for name in files:
            p = Path(current) / name
            out[p.relative_to(root).as_posix()] = p.read_bytes()
    return out


def remove_link(path: Path) -> None:
    if not os.path.lexists(path):
        return
    try:
        os.unlink(path)
    except OSError:
        os.rmdir(path)


def is_reparse_or_link(path: Path) -> bool:
    st = os.lstat(path)
    attrs = getattr(st, "st_file_attributes", 0) or 0
    return stat.S_ISLNK(st.st_mode) or bool(attrs & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0))


class ExportIdentityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="mlv1-id-test-")
        self.base = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)

    def test_normal_export_reuses_subdirs_and_releases_handles(self) -> None:
        vault = make_vault(self.base)
        before_src = read_tree(vault)
        out = self.base / "out"
        summary = vr.recover_vault(vault, out, password=PASSWORD)
        self.assertEqual(read_tree(out), ALL_CONTENT)
        self.assertEqual(summary.exported_files, 5)
        self.assertEqual(summary.record_versions, 1)
        self.assertEqual(summary.attachments, 3)
        self.assertEqual(read_tree(vault), before_src)

        # If any directory handle/fd leaked (or remained locked against delete/rename), rename/rmtree would fail on Windows.
        moved = self.base / "out-renamed-check"
        os.rename(out, moved)
        self.assertEqual(read_tree(moved), ALL_CONTENT)
        shutil.rmtree(moved)
        self.assertFalse(moved.exists())

    def test_reuse_replaced_subdir_aborts_and_never_writes_or_deletes_impostor(self) -> None:
        vault = make_vault(self.base)
        out = self.base / "out"
        subdir = out / "附件" / "子目录"
        moved_sub = self.base / "moved-original-subdir"
        real_write = vr._write_new_file
        replaced = False

        def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
            nonlocal replaced
            real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
            if rel_path == FATT_A and not replaced:
                replaced = True
                # Move the directory our tool created (containing a.bin) aside and plant an impostor at its name.
                os.rename(subdir, moved_sub)
                subdir.mkdir()
                (subdir / "foreign.txt").write_bytes(b"FOREIGN-KEEP-123")

        # Disable lock-holding handles to simulate platforms/modes where path replacement can occur;
        # identity verification in _verify_dir_chain must still catch and reject it deterministically.
        with mock.patch.object(vr, "_open_dir_handle", return_value=None), mock.patch.object(
            vr, "_write_new_file", side_effect=hook
        ):
            with self.assertRaises(vr.CleanupError) as ctx:
                vr.recover_vault(vault, out, password=PASSWORD)

        self.assertTrue(replaced)
        msg = str(ctx.exception)
        for phrase in ("不能证明", "拒绝删除", "残留", "明文", "独占"):
            self.assertIn(phrase, msg)

        # Impostor directory and its foreign file must NOT be deleted.
        self.assertTrue(subdir.is_dir())
        self.assertEqual((subdir / "foreign.txt").read_bytes(), b"FOREIGN-KEEP-123")
        # Subsequent plaintext (b.bin, c.bin) must NEVER be written into the impostor directory.
        self.assertFalse((subdir / "b.bin").exists())
        self.assertFalse((subdir / "c.bin").exists())
        # Moved original directory was outside verified chain: rollback must not follow/delete through wrong paths.
        self.assertTrue(moved_sub.is_dir())
        self.assertEqual((moved_sub / "a.bin").read_bytes(), ALL_CONTENT[FATT_A])
        self.assertFalse((moved_sub / "b.bin").exists())

        # Prove b.bin / c.bin plaintext bytes were never written anywhere on disk under our workspace.
        for cur, dirs, files in os.walk(self.base):
            if Path(cur) == vault or vault in Path(cur).parents:
                continue
            for name in files:
                blob = (Path(cur) / name).read_bytes()
                self.assertNotIn(ALL_CONTENT[FATT_B], blob)
                self.assertNotIn(ALL_CONTENT[FATT_C], blob)

    def test_subdir_replaced_by_link_or_reparse_blocks_escape(self) -> None:
        kinds = ["symlink", "junction"] if os.name == "nt" else ["symlink"]
        for kind in kinds:
            with self.subTest(kind=kind):
                case_dir = self.base / kind
                case_dir.mkdir()
                vault = make_vault(case_dir, "vault")
                out = case_dir / "out"
                subdir = out / "附件" / "子目录"
                foreign_dir = case_dir / f"external-foreign-{kind}"
                foreign_dir.mkdir()
                (foreign_dir / "keep.bin").write_bytes(b"EXTERNAL-VICTIM-DATA")
                moved_sub = case_dir / "moved-sub"
                real_write = vr._write_new_file
                replaced = False

                def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
                    nonlocal replaced
                    real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
                    if rel_path == FATT_A and not replaced:
                        replaced = True
                        os.rename(subdir, moved_sub)
                        if kind == "symlink":
                            subdir.symlink_to(foreign_dir, target_is_directory=True)
                        else:
                            subprocess.run(
                                ["cmd", "/c", "mklink", "/J", str(subdir), str(foreign_dir)],
                                check=True, capture_output=True,
                            )

                try:
                    with mock.patch.object(vr, "_open_dir_handle", return_value=None), mock.patch.object(
                        vr, "_write_new_file", side_effect=hook
                    ):
                        with self.assertRaises(vr.CleanupError):
                            vr.recover_vault(vault, out, password=PASSWORD)

                    # Zero plaintext escaped into external target directory.
                    self.assertEqual(read_tree(foreign_dir), {"keep.bin": b"EXTERNAL-VICTIM-DATA"})
                    # Symlink / junction itself was not followed or removed by cleanup.
                    self.assertTrue(is_reparse_or_link(subdir))
                    self.assertFalse((foreign_dir / "b.bin").exists())
                finally:
                    remove_link(subdir)

    def test_rollback_preserves_replaced_file_and_deletes_only_proven_files(self) -> None:
        vault = make_vault(self.base)
        out = self.base / "out"
        rec_path = out / ROOT_REC
        moved_file = self.base / "moved-original-rec.md"
        real_write = vr._write_new_file
        state = {"stage": 0}

        def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
            state["stage"] += 1
            if rel_path == "附件/子目录/a.bin":
                raise OSError("injected write failure after file replacement")
            real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
            if rel_path == GUIDE and state["stage"] == 2:
                # Replace already-written first file with a brand-new foreign inode.
                os.rename(rec_path, moved_file)
                rec_path.write_bytes(b"FOREIGN-REPLACEMENT-CONTENT")

        with mock.patch.object(vr, "_write_new_file", side_effect=hook):
            with self.assertRaises(vr.CleanupError) as ctx:
                vr.recover_vault(vault, out, password=PASSWORD)

        # Replaced foreign file at target path must NOT be deleted.
        self.assertEqual(rec_path.read_bytes(), b"FOREIGN-REPLACEMENT-CONTENT")
        # Our other proven-created file (GUIDE) WAS cleaned up even though another item failed.
        self.assertFalse((out / GUIDE).exists(), "未被替换的本次创建文件仍应正常清理")
        # Original file moved elsewhere by simulated attacker remains (warning reports possible residual plaintext).
        self.assertEqual(moved_file.read_bytes(), ALL_CONTENT[ROOT_REC])
        self.assertIn("残留", str(ctx.exception))
        self.assertIn("不能证明", str(ctx.exception))

    def test_rollback_refuses_hardlink_on_created_file(self) -> None:
        vault = make_vault(self.base)
        out = self.base / "out"
        rec_path = out / ROOT_REC
        extra_link = self.base / "external-hardlink.bin"
        real_write = vr._write_new_file

        def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
            if rel_path == "附件/子目录/a.bin":
                raise OSError("injected failure after hardlinking")
            real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
            if rel_path == GUIDE:
                # Link already-written first file -> st_nlink becomes 2 (inode unchanged!).
                os.link(rec_path, extra_link)

        with mock.patch.object(vr, "_write_new_file", side_effect=hook):
            with self.assertRaises(vr.CleanupError):
                vr.recover_vault(vault, out, password=PASSWORD)

        # Hardlinked file must NOT be unlinked by rollback (nlink != 1 rejected).
        self.assertTrue(rec_path.exists())
        self.assertTrue(extra_link.exists())
        st1, st2 = os.lstat(rec_path), os.lstat(extra_link)
        self.assertEqual((st1.st_dev, st1.st_ino), (st2.st_dev, st2.st_ino))
        self.assertEqual(st1.st_nlink, 2)
        self.assertEqual(rec_path.read_bytes(), ALL_CONTENT[ROOT_REC])
        # Un-touched proven file still cleaned.
        self.assertFalse((out / GUIDE).exists())

    def test_rollback_refuses_symlink_replacement_of_written_file(self) -> None:
        vault = make_vault(self.base)
        victim = self.base / "victim-sentinel.bin"
        victim.write_bytes(b"VICTIM-CONTENT-DO-NOT-TOUCH")
        probe_link = self.base / "capability-probe-link"
        try:
            probe_link.symlink_to(victim)
        except OSError as exc:
            self.skipTest(f"symlink creation not permitted: {exc}")
        remove_link(probe_link)
        out = self.base / "out"
        rec_path = out / ROOT_REC
        real_write = vr._write_new_file

        def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
            if rel_path == "附件/子目录/a.bin":
                raise OSError("injected failure after symlink swap")
            real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
            if rel_path == GUIDE:
                os.unlink(rec_path)
                rec_path.symlink_to(victim)

        try:
            with mock.patch.object(vr, "_write_new_file", side_effect=hook):
                with self.assertRaises(vr.CleanupError):
                    vr.recover_vault(vault, out, password=PASSWORD)
            self.assertTrue(os.path.islink(rec_path), "回滚不得把符号链接当成本次文件删除")
            self.assertEqual(victim.read_bytes(), b"VICTIM-CONTENT-DO-NOT-TOUCH")
            self.assertFalse((out / GUIDE).exists())
        finally:
            remove_link(rec_path)

    def test_external_target_parent_replaced_preserves_impostor_tree(self) -> None:
        holder = self.base / "trusted-holder"
        holder.mkdir()
        vault = make_vault(self.base, "src-vault")
        out = holder / "out"
        moved_holder = self.base / "holder-moved-original"
        real_write = vr._write_new_file
        replaced = False

        def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
            nonlocal replaced
            real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
            if not replaced:
                replaced = True
                # Rename the external parent itself and plant an impostor parent + impostor out with same file names.
                os.rename(holder, moved_holder)
                holder.mkdir()
                (holder / "out").mkdir()
                (holder / "out" / ROOT_REC).write_bytes(b"IMPOSTOR-RECORD-KEEP")
                (holder / "out" / "sentinel.txt").write_bytes(b"IMPOSTOR-SENTINEL-KEEP")

        with mock.patch.object(vr, "_open_dir_handle", return_value=None), mock.patch.object(
            vr, "_write_new_file", side_effect=hook
        ):
            with self.assertRaises(vr.CleanupError) as ctx:
                vr.recover_vault(vault, out, password=PASSWORD)

        self.assertTrue(replaced)
        # Impostor tree and impostor files with identical relative names must remain 100% untouched.
        self.assertEqual((holder / "out" / ROOT_REC).read_bytes(), b"IMPOSTOR-RECORD-KEEP")
        self.assertEqual((holder / "out" / "sentinel.txt").read_bytes(), b"IMPOSTOR-SENTINEL-KEEP")
        self.assertFalse((holder / "out" / GUIDE).exists(), "外部父目录被替换后不得把后续明文写进新目录")
        self.assertFalse((holder / "out" / "附件").exists())
        # Original moved tree is not reachable through verified chain: left untouched with explicit warning.
        self.assertEqual((moved_holder / "out" / ROOT_REC).read_bytes(), ALL_CONTENT[ROOT_REC])
        msg = str(ctx.exception)
        self.assertIn("独占", msg)
        self.assertIn("残留", msg)
        self.assertIn("明文", msg)

    @unittest.skipUnless(os.name == "nt", "Windows directory handle sharing lock semantics")
    def test_windows_live_directory_handles_block_rename_and_are_released(self) -> None:
        vault = make_vault(self.base)
        out = self.base / "out"
        real_write = vr._write_new_file
        checked = False

        def hook(created_files, created_dirs, parent_index, rel_path, data, *rest):
            nonlocal checked
            real_write(created_files, created_dirs, parent_index, rel_path, data, *rest)
            if rel_path == FATT_B and not checked:
                checked = True
                # Directories created so far must be OS-locked against rename while export holds handles.
                subdir = out / "附件" / "子目录"
                with self.assertRaises(PermissionError):
                    os.rename(subdir, str(subdir) + "-blocked")
                with self.assertRaises(PermissionError):
                    os.rename(out, str(out) + "-blocked")
                self.assertFalse((Path(str(subdir) + "-blocked")).exists())

        with mock.patch.object(vr, "_write_new_file", side_effect=hook):
            summary = vr.recover_vault(vault, out, password=PASSWORD)
        self.assertTrue(checked)
        self.assertEqual(summary.exported_files, 5)
        self.assertEqual(read_tree(out), ALL_CONTENT)

        # Handles released after successful return: directory rename now succeeds immediately.
        renamed_after = self.base / "out-renamed-after"
        os.rename(out, renamed_after)
        self.assertTrue(renamed_after.is_dir())

    def test_cleanup_direct_unit_unrecorded_replaced_and_missing_items(self) -> None:
        unit_root = self.base / "unit-root"
        unit_root.mkdir()
        sub = unit_root / "s"
        sub.mkdir()
        for name in ("keep.bin", "replace.bin", "unknown.bin"):
            (unit_root / name).write_bytes(("content-" + name).encode())
        (sub / "missing.bin").write_bytes(b"missing-later")

        def dkey(p: Path) -> tuple[int, int]:
            st = os.lstat(p)
            return (st.st_dev, st.st_ino)

        dirs = [
            vr._CreatedDir("", "unit-root", None, str(unit_root), str(self.base), dkey(unit_root)),
            vr._CreatedDir("s", "s", 0, str(sub), str(unit_root), dkey(sub)),
        ]
        files = [
            vr._CreatedFile("keep.bin", "keep.bin", 0, str(unit_root / "keep.bin"), dkey(unit_root / "keep.bin")),
            vr._CreatedFile("replace.bin", "replace.bin", 0, str(unit_root / "replace.bin"), dkey(unit_root / "replace.bin")),
            vr._CreatedFile("unknown.bin", "unknown.bin", 0, str(unit_root / "unknown.bin"), None),
            vr._CreatedFile("s/missing.bin", "missing.bin", 1, str(sub / "missing.bin"), dkey(sub / "missing.bin")),
        ]

        # Tamper after identity capture: replace one file with a new inode, delete another, leave identity-None unrecorded.
        (unit_root / "replace.bin").unlink()
        (unit_root / "replace.bin").write_bytes(b"FOREIGN-REPLACED-INODE")
        (sub / "missing.bin").unlink()

        failed = vr._cleanup_created(files, dirs, dkey(self.base), str(self.base))
        failed_set = set(failed)

        self.assertFalse((unit_root / "keep.bin").exists(), "身份吻合的本次文件必须被删除")
        self.assertEqual((unit_root / "replace.bin").read_bytes(), b"FOREIGN-REPLACED-INODE")
        self.assertIn(str(unit_root / "replace.bin"), failed_set)
        self.assertTrue((unit_root / "unknown.bin").exists(), "未记录身份的对象不得被删除")
        self.assertIn(str(unit_root / "unknown.bin"), failed_set)
        self.assertIn(str(sub / "missing.bin"), failed_set, "原创建文件已不在原路径时不得静默声称清理完成")
        # Empty subdir that was ours got removed cleanly; unit_root retained foreign files and must report failure.
        self.assertFalse(sub.exists())
        self.assertNotIn(str(sub), failed_set)
        self.assertIn(str(unit_root), failed_set)


if __name__ == "__main__":
    unittest.main()
