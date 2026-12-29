import runpy
import tkinter as tk
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

from archive import Archive, PROJECT


class WindowTests(unittest.TestCase):
    def test_only_picker_owner_stays_on_top(self):
        with TemporaryDirectory() as folder:
            def select(parent, **options):
                self.assertTrue(parent.winfo_viewable())
                self.assertTrue(parent.attributes("-topmost"))
                return folder

            with patch("tkinter.filedialog.askdirectory", side_effect=select), \
                    patch("tkinter.messagebox.askyesno", return_value=True), \
                    patch("tkinter.Tk.mainloop"):
                root = runpy.run_path(str(PROJECT / "MyLifeOS.pyw"), run_name="__main__")["root"]
                self.addCleanup(root.destroy)
                root.update_idletasks()
                self.assertFalse(root.attributes("-topmost"))

    def test_capture_link_and_revise(self):
        app = runpy.run_path(str(PROJECT / "MyLifeOS.pyw"))
        root = tk.Tk()
        root.withdraw()
        self.addCleanup(root.destroy)
        self.addCleanup(root.update_idletasks)
        with TemporaryDirectory() as folder, patch("tkinter.filedialog.askdirectory", return_value=folder), \
                patch("tkinter.messagebox.askyesno", return_value=True), \
                patch("tkinter.messagebox.showerror", side_effect=AssertionError):
            ui = app["Library"](root, app["choose_archive"](root))
            editor = app["Editor"](ui)
            editor.body.insert("1.0", "整理了交付清单")
            editor.save()
            original = ui.current
            editor = app["Editor"](ui)
            editor.kind.set("判断")
            editor.toggle_state()
            editor.body.insert("1.0", "擅长整理流程")
            editor.refs.selection_set(0)
            editor.save()
            claim = ui.current
            self.assertEqual(claim.links, (original.key,))
            self.assertEqual(claim.state, "待确认")
            ui.query.set("交付")
            editor = app["Editor"](ui, ui.current)
            editor.body.insert("end", "，仅供组内使用")
            editor.save()
            self.assertEqual(ui.current.version, 2)
            ui.versions.current(1)
            ui.preview()
            self.assertEqual(ui.current, original)
            self.assertTrue(ui.edit.instate(["disabled"]))
            ui.query.set("判断")
            self.assertIn("待复核", ui.text.get("1.0", "end"))
            self.assertTrue(Archive(folder).needs_review(claim))
