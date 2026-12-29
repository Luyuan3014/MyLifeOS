"""MyLifeOS · Windows WebView2 入口。"""
import sys
from dataclasses import asdict
from threading import Lock

from archive import Archive, PROJECT, KINDS, STATES, check_root

sys.path.insert(0, str(PROJECT / ".runtime"))


class Desktop:
    def __init__(self, window):
        self.window = window
        self.book = None
        self.lock = Lock()

    def _snapshot(self, selected=None):
        book = self.book
        return dict(folder=book.root.name, kinds=KINDS, states=STATES,
                    records=[dict(asdict(r), key=r.key, review=book.needs_review(r))
                             for r in book.records.values()],
                    latest=[r.key for r in book.search("")], selected=selected)

    def choose(self):
        import webview
        with self.lock:
            try:
                folders = self.window.create_file_dialog(webview.FileDialog.FOLDER)
                if not folders:
                    return None
                path = check_root(folders[0])
                empty = not any(path.iterdir())
                if empty and not self.window.create_confirmation_dialog(
                    "建立私人档案", f"在空文件夹中写入档案说明？\n{path}\n\n记录将以本地明文保存。"
                ):
                    return None
                self.book = Archive(path, initialize=empty)
                return self._snapshot()
            except (OSError, ValueError) as error:
                return {"error": str(error)}

    def save(self, values, previous):
        with self.lock:
            if not self.book or (previous is not None and previous not in self.book.records):
                return {"error": "档案已变更，请重新打开。"}
            try:
                record = self.book.save(values["body"], kind=values["kind"], when=values["when"],
                                        state=values["state"], links=values["links"],
                                        previous=self.book.records.get(previous))
                return self._snapshot(record.key)
            except (OSError, ValueError) as error:
                return {"error": str(error)}


def page():
    dist = PROJECT / "ui" / "dist"
    css = (dist / "style.css").read_text(encoding="utf-8")
    js = (dist / "app.js").read_text(encoding="utf-8")
    return f"""<!doctype html><html lang="zh-CN" data-theme="halo" data-mode="dark">
    <head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
    <style>{css}</style></head><body><div id="root"></div><script>{js}</script></body></html>"""


def create_window(webview):
    webview.settings["ALLOW_FILE_URLS"] = False
    window = webview.create_window("MyLifeOS  ·  Pulse", html=page(), width=1260, height=820,
                                   min_size=(780, 560), background_color="#020511")
    api = Desktop(window)
    window.expose(api.choose, api.save)

    def restrict_view():
        # Only the bundled document may access the archive bridge.
        view = window.native.webview
        view.AllowExternalDrop = False

        def block_navigation(sender, args):
            if window.events.loaded.is_set():
                args.Cancel = True

        view.NavigationStarting += block_navigation

    window.events.before_show += restrict_view
    return window


if __name__ == "__main__":
    try:
        import webview
        create_window(webview)
        if sys.stdout is not None:
            print("MyLifeOS · Pulse 正在运行。关闭窗口后终端将返回提示符。", flush=True)
        webview.start(gui="edgechromium", private_mode=True)
    except Exception as error:
        from ctypes import windll
        windll.user32.MessageBoxW(0, f"{error}\n\n请按 README 的安装步骤检查依赖和前端构建。",
                                  "MyLifeOS 启动失败", 0x10)
        raise
