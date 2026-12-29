"""打开本地档案，查看并修订记录。"""

import sys
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from tkinter.scrolledtext import ScrolledText

from archive import Archive, KINDS, STATES, check_root


def choose_archive(root):
    while folder := filedialog.askdirectory(parent=root, title="选择私人档案或空文件夹", mustexist=True):
        try:
            path = check_root(folder)
            empty = not any(path.iterdir())
            if empty and not messagebox.askyesno(
                "建立私人档案", f"将在以下空文件夹写入档案格式说明\n\n{path}\n\n"
                "本地明文保存，请确保只有获准的人可以访问。", parent=root
            ):
                continue
            return Archive(path, initialize=empty)
        except (OSError, ValueError) as error:
            messagebox.showerror("无法打开档案", str(error), parent=root)


def summary(record):
    return f"{record.kind}   {record.body.strip().splitlines()[0][:45]}"


def list_box(parent, **options):
    frame = ttk.Frame(parent)
    frame.pack(fill="both", expand=True)
    box = tk.Listbox(frame, exportselection=False, relief="flat", activestyle="none",
                     selectbackground="#225c55", selectforeground="white", **options)
    bar = ttk.Scrollbar(frame, command=box.yview)
    box.configure(yscrollcommand=bar.set)
    bar.pack(side="right", fill="y")
    box.pack(fill="both", expand=True)
    return box


class Library:
    def __init__(self, root, book):
        self.root, self.book = root, book
        root.title(f"MyLifeOS    ·    {book.root}")
        root.geometry("960x620")
        root.minsize(750, 460)
        root.option_add("*Font", ("Microsoft YaHei UI", 10))
        ttk.Style().configure(".", font=("Microsoft YaHei UI", 10))
        top = ttk.Frame(root, padding=18)
        top.pack(fill="x")
        ttk.Label(top, text="我的档案", font=("Microsoft YaHei UI", 17, "bold")).pack(side="left")
        ttk.Button(top, text="＋ 新记录", command=lambda: Editor(self)).pack(side="right")
        self.edit = ttk.Button(top, text="修订", command=lambda: Editor(self, self.current))
        self.edit.pack(side="right", padx=10)
        left = ttk.Frame(root, padding=(18, 0, 8, 18))
        left.pack(side="left", fill="y")
        ttk.Label(left, text="搜索类型、时间、编号或正文").pack(anchor="w")
        self.query = tk.StringVar()
        ttk.Entry(left, textvariable=self.query).pack(fill="x", pady=(5, 12))
        self.items = list_box(left, width=33)
        self.items.bind("<<ListboxSelect>>", self.display)
        right = ttk.Frame(root, padding=(10, 0, 18, 18))
        right.pack(fill="both", expand=True)
        self.versions = ttk.Combobox(right, state="readonly")
        self.versions.pack(fill="x", pady=(0, 12))
        self.versions.bind("<<ComboboxSelected>>", self.preview)
        self.text = ScrolledText(right, wrap="char", padx=16, pady=14, relief="flat")
        self.text.pack(fill="both", expand=True)
        self.query.trace_add("write", lambda *_: self.refresh())
        self.refresh()

    def refresh(self, selected=None):
        self.rows = self.book.search(self.query.get())
        self.items.delete(0, "end")
        for record in self.rows:
            flag = "待复核 · " if self.book.needs_review(record) else ""
            self.items.insert("end", flag + summary(record))
        if self.rows:
            index = self.rows.index(selected) if selected in self.rows else 0
            self.items.selection_set(index)
            self.items.see(index)
        self.display()

    def display(self, event=None):
        selection = self.items.curselection()
        self.versions.set("")
        self.history = []
        if selection:
            uid = self.rows[selection[0]].uid
            self.history = sorted((r for r in self.book.records.values() if r.uid == uid),
                                  key=lambda r: r.version, reverse=True)
        self.versions["values"] = [f"第 {r.version} 版    ·    {r.created}" for r in self.history]
        if self.history:
            self.versions.current(0)
        self.preview()

    def preview(self, event=None):
        index = self.versions.current()
        self.edit.configure(state="normal" if index == 0 else "disabled")
        content = "没有匹配的记录。" if self.book.latest else "从「＋ 新记录」开始，写下一段经历。"
        if index >= 0:
            r = self.current = self.history[index]
            status = "待复核（关联记录有新版）" if self.book.needs_review(r) else r.state
            content = f"{r.kind}    {r.when}    {status}\n编号  {r.key}\n\n{r.body}"
            if r.links:
                content += "\n\n关联的原始版本\n" + "\n".join(
                    f"{summary(self.book.records[key])}  ·  {key}" for key in r.links
                )
        self.text.configure(state="normal")
        self.text.delete("1.0", "end")
        self.text.insert("1.0", content)
        self.text.configure(state="disabled")


class Editor(tk.Toplevel):
    def __init__(self, library, previous=None):
        super().__init__(library.root)
        self.library, self.previous = library, previous
        self.title("修订记录 · 保留旧版本" if previous else "新记录")
        self.transient(library.root)
        self.minsize(600, 470)
        self.grab_set()
        frame = ttk.Frame(self, padding=18)
        frame.pack(fill="both", expand=True)
        row = ttk.Frame(frame)
        row.pack(fill="x")
        self.kind = ttk.Combobox(row, values=KINDS, width=7, state="disabled" if previous else "readonly")
        self.kind.set(previous.kind if previous else KINDS[0])
        self.kind.pack(side="left")
        ttk.Label(row, text="发生时间（可留空）").pack(side="left", padx=(14, 0))
        self.when = ttk.Entry(row, width=18)
        self.when.pack(side="left", fill="x", expand=True)
        self.state = ttk.Combobox(row, values=STATES, width=9, state="readonly")
        self.state.set(previous.state if previous and previous.state else STATES[0])
        self.kind.bind("<<ComboboxSelected>>", self.toggle_state)
        self.toggle_state()
        ttk.Label(frame, text="正文").pack(anchor="w", pady=(14, 5))
        self.body = ScrolledText(frame, width=68, height=10, wrap="char", undo=True, padx=8, pady=8)
        self.body.pack(fill="both", expand=True)
        self.body.focus_set()
        if previous:
            self.when.insert(0, previous.when)
            self.body.insert("1.0", previous.body)
        actions = ttk.Frame(frame)
        actions.pack(side="bottom", fill="x", pady=(14, 0))
        ttk.Button(actions, text="保存", command=self.save).pack(side="right")
        ttk.Button(actions, text="取消", command=self.cancel).pack(side="right", padx=10)
        self.protocol("WM_DELETE_WINDOW", self.cancel)
        ttk.Label(frame, text="点击关联或取消，可多选。判断至少需要一条经历。").pack(anchor="w", pady=(14, 5))
        self.refs = list_box(frame, height=5, selectmode="multiple")
        self.options = library.book.search("")
        if previous:
            self.options.remove(previous)
            for key in previous.links:
                old = library.book.records[key]
                if old not in self.options:
                    self.options.append(old)
        for i, record in enumerate(self.options):
            prefix = "旧版 · " if record != library.book.latest[record.uid] else ""
            self.refs.insert("end", f"{prefix}{summary(record)}   ·   {record.key}")
            if previous and record.key in previous.links:
                self.refs.selection_set(i)
        self.initial = self.values()

    def toggle_state(self, event=None):
        if self.kind.get() == "判断":
            self.state.pack(side="right", padx=(10, 0))
        else:
            self.state.pack_forget()

    def values(self):
        kind = self.kind.get()
        return dict(kind=kind, body=self.body.get("1.0", "end-1c"), when=self.when.get(),
                    state=self.state.get() if kind == "判断" else "",
                    links=[self.options[i].key for i in self.refs.curselection()])

    def cancel(self):
        if self.values() == self.initial or messagebox.askyesno("放弃修改", "放弃未保存的内容？", parent=self):
            self.destroy()

    def save(self):
        try:
            saved = self.library.book.save(**self.values(), previous=self.previous)
        except (OSError, ValueError) as error:
            messagebox.showerror("未保存", str(error), parent=self)
            return
        self.destroy()
        self.library.query.set("")
        self.library.refresh(saved)


if __name__ == "__main__":
    root = tk.Tk()
    root.title("MyLifeOS · 打开档案")
    prompt = ttk.Label(root, text="请在弹出的窗口中选择档案文件夹。", padding=24)
    prompt.pack()
    # Windows 的原生选择框需要一个已显示的置顶父窗口。
    root.attributes("-topmost", True)
    root.wait_visibility()
    root.lift()
    if sys.stdout is not None:
        print("MyLifeOS 正在等待选择档案文件夹。", flush=True)
    book = choose_archive(root)
    if book:
        root.attributes("-topmost", False)
        prompt.destroy()
        Library(root, book)
        if sys.stdout is not None:
            print("MyLifeOS 已打开。关闭主窗口后，终端将返回命令提示符。", flush=True)
        root.mainloop()
    else:
        root.destroy()
