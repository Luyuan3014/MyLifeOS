import runpy
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from archive import Archive, PROJECT

Desktop = runpy.run_path(str(PROJECT / "MyLifeOS.pyw"))["Desktop"]


class DesktopTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.window = Mock()
        self.window.create_file_dialog.return_value = [folder.name]
        self.window.create_confirmation_dialog.return_value = True
        self.api = Desktop(self.window)

    def test_choose_requires_confirmation_and_keeps_previous_on_cancel(self):
        self.window.create_confirmation_dialog.return_value = False
        self.assertIsNone(self.api.choose())
        self.assertFalse(any(self.root.iterdir()))
        self.window.create_confirmation_dialog.return_value = True
        self.assertEqual(self.api.choose()["latest"], [])
        book = self.api.book
        self.window.create_file_dialog.return_value = None
        self.assertIsNone(self.api.choose())
        self.window.create_file_dialog.return_value = [str(PROJECT)]
        self.assertIn("error", self.api.choose())
        self.assertIs(self.api.book, book)

    def test_link_revise_and_read_history(self):
        self.api.choose()
        event = dict(body="整理了交付清单", kind="经历", links=[], when="去年", state="")
        key = self.api.save(event, None)["selected"]
        claim = dict(body="擅长整理流程", kind="判断", links=[], when="", state="待确认")
        self.assertIn("error", self.api.save(claim, None))
        claim["links"] = [key]
        claim_id = self.api.save(claim, None)["selected"]
        data = self.api.save(dict(event, body="修订版"), key)
        records = {r["key"]: r for r in data["records"]}
        self.assertTrue(records[claim_id]["review"])
        self.assertEqual(records[key]["body"], event["body"])
        self.assertNotIn(key, data["latest"])
        self.assertIn("error", self.api.save(event, key))
        self.assertEqual(len(Archive(self.root).records), 3)
