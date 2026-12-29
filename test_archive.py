import os
import shutil
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from archive import Archive, GUIDE, PROJECT, publish


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.app = self.base / "软件"
        self.app.mkdir()
        shutil.copy(PROJECT / GUIDE, self.app)
        override = patch("archive.PROJECT", self.app)
        override.start()
        self.addCleanup(override.stop)
        self.data = self.base / "独立档案"
        self.data.mkdir()
        self.book = Archive(self.data, initialize=True)

    def test_boundaries(self):
        inside = self.app / "子目录"
        inside.mkdir()
        repo = self.base / "另一仓库"
        (repo / ".git").mkdir(parents=True)
        for folder in (self.app, inside, self.base, repo, self.base / "不存在", ""):
            with self.subTest(folder=folder), self.assertRaises((ValueError, FileNotFoundError)):
                Archive(folder, initialize=True)
        self.assertFalse(any(inside.iterdir()))
        self.assertFalse((repo / GUIDE).exists())
        other = self.base / "非空"
        other.mkdir()
        (other / "已有文档").touch()
        with self.assertRaises(ValueError):
            Archive(other, initialize=True)
        self.assertFalse((other / GUIDE).exists())
        self.data.rename(self.base / "已移走")
        with self.assertRaises(FileNotFoundError):
            self.book.save("不可回退")
        self.assertFalse(self.data.exists())

    @unittest.skipUnless(os.name == "nt" and shutil.which("pwsh"), "需要 Windows 和 PowerShell 7")
    def test_windows_junction(self):
        subprocess.run(["pwsh", "-NoProfile", "-Command",
                        "New-Item -ItemType Junction -Path aliasDir -Target (Resolve-Path ./软件).Path -ErrorAction Stop"],
                       cwd=self.base, stdout=subprocess.DEVNULL, check=True)
        with self.assertRaisesRegex(ValueError, "不能相同或互相包含"):
            Archive(self.base / "aliasDir", initialize=True)

    def test_evidence_and_revisions(self):
        event = self.book.save("虚构的交付清单被两个组采用", when="约 2025 年")
        with self.assertRaises(ValueError):
            self.book.save("无依据", kind="判断", state="已确认")
        claim = self.book.save("擅长梳理流程", kind="判断", state="已确认", links=[event.key])
        second = Archive(self.data)
        revised = self.book.save("实际只有一个组采用", previous=event)
        with self.assertRaises(ValueError):
            second.save("来自过期窗口的修改", previous=event)
        with self.assertRaises(FileExistsError):
            publish(self.data / f"{event.key}.md", "不可覆盖")
        copy = Archive(self.data)
        self.assertEqual(copy.records[event.key], event)
        self.assertTrue(copy.needs_review(claim))
        self.assertEqual(copy.search("采用"), [revised])
        withdrawn = copy.save(claim.body, kind="判断", state="已撤回",
                              previous=claim, links=[revised.key])
        self.assertFalse(copy.needs_review(withdrawn))

    def test_portable_copy(self):
        marker = uuid4().hex
        attachments = self.data / "附件"
        attachments.mkdir()
        (attachments / "笔记.txt").write_text(marker, encoding="utf-8")
        person = self.book.save("代称甲", kind="人物")
        body = f"小时候的片段 {marker}\n\n---\n[笔记](附件/笔记.txt)\n"
        event = self.book.save(body, when="小学时", links=[person.key])
        self.assertEqual(self.book.search(marker), [event])
        restored = shutil.copytree(self.data, self.base / "异地恢复")
        for file in self.app.iterdir():
            self.assertNotIn(marker, file.read_text(encoding="utf-8"))
        self.app.rename(self.base / "旧软件")
        self.data.rename(self.base / "旧档案")
        raw = (restored / f"{event.key}.md").read_text(encoding="utf-8")
        self.assertTrue(raw.endswith(body))
        self.assertIn(f"({person.key}.md)", raw)
        self.assertEqual((restored / "附件/笔记.txt").read_text(encoding="utf-8"), marker)
        self.app.mkdir()
        self.assertEqual(Archive(restored).records, self.book.records)

    def test_bad_input_never_overwrites(self):
        with self.assertRaises(ValueError):
            self.book.save("  ")
        with self.assertRaises(ValueError):
            self.book.save("虚构", links=["../../outside"])
        record = self.book.save("旧数据")
        file = self.data / f"{record.key}.md"
        file.write_text("损坏的标题", encoding="utf-8")
        with self.assertRaises(ValueError):
            self.book.save("新内容", previous=record)
        self.assertEqual(file.read_text(encoding="utf-8"), "损坏的标题")
