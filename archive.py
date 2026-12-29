"""MyLifeOS 的离线 Markdown 档案。"""

import os
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4


PROJECT = Path(__file__).resolve().parent
GUIDE = "档案格式.md"
KINDS = ("经历", "人物", "项目", "求职", "判断", "目标", "决策")
STATES = ("待确认", "已确认", "已撤回")
FILENAME = re.compile(r"([0-9a-f]{16})\.([1-9][0-9]*)\.md")


def check_root(path):
    if not path:
        raise ValueError("请选择已有的档案文件夹。")
    selected = Path(path).absolute()
    root = selected.resolve(strict=True)
    if not root.is_dir():
        raise ValueError("档案路径必须是文件夹。")
    for directory in (selected, root):
        if directory.is_relative_to(PROJECT) or PROJECT.is_relative_to(directory):
            raise ValueError("档案与软件目录不能相同或互相包含。")
        if any((folder / ".git").exists() for folder in (directory, *directory.parents)):
            raise ValueError("请选择 Git 仓库之外的档案目录。")
    return root


def publish(path, text):
    # 先写完再发布。两个窗口同时修订时，后写者不能覆盖已有版本。
    with TemporaryDirectory(dir=path.parent) as staging:
        tmp = Path(staging) / path.name
        tmp.write_text(text, encoding="utf-8", newline="\n")
        if os.name == "nt":
            tmp.rename(path)
        else:
            os.link(tmp, path)


def read_markdown(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError(f"拒绝读取链接或非普通文件 {path.name}")
    return path.read_text(encoding="utf-8")


@dataclass(frozen=True)
class Record:
    uid: str
    version: int
    kind: str
    created: str
    when: str
    state: str
    links: tuple[str, ...]
    body: str

    @property
    def key(self):
        return f"{self.uid}.{self.version}"

    def markdown(self):
        refs = " ".join(f"[{key}]({key}.md)" for key in self.links)
        return (f"# {self.kind}\n\n- 记录时间：{self.created}\n- 发生时间：{self.when}\n"
                f"- 判断状态：{self.state}\n- 关联：{refs}\n\n---\n{self.body}")

    @classmethod
    def read(cls, path, uid, version):
        text = read_markdown(path)
        header, _, body = text.partition("\n\n---\n")
        fields = header.split("\n")
        if len(fields) == 6:
            created, when, state, refs = (line.partition("：")[2] for line in fields[2:])
            links = tuple(re.findall(r"\[([0-9a-f]{16}\.\d+)\]", refs))
            record = cls(uid, version, fields[0][2:], created, when, state, links, body)
            if record.markdown() == text:
                return record
        raise ValueError(f"{path.name} 格式有误，请核对原件。")

    def validate(self, records):
        if self.kind not in KINDS or not self.body.strip():
            raise ValueError("请选择有效类型并填写正文。")
        if "\n" in self.when or "\r" in self.when:
            raise ValueError("发生时间只允许一行。")
        if any(key not in records or records[key].uid == self.uid for key in self.links):
            raise ValueError(f"{self.key} 引用了不存在的记录或自身。")
        if self.kind == "判断":
            if self.state not in STATES or not any(records[k].kind == "经历" for k in self.links):
                raise ValueError("判断需要确认状态和至少一条经历作为依据。")
        elif self.state:
            raise ValueError("只有判断需要确认状态。")


class Archive:
    def __init__(self, path, *, initialize=False):
        self.root = check_root(path)
        guide = self.root / GUIDE
        if initialize and not any(self.root.iterdir()):
            publish(guide, (PROJECT / GUIDE).read_text(encoding="utf-8"))
        self.reload()

    def reload(self):
        if check_root(self.root) != self.root:
            raise ValueError("档案目录已改变，请重新打开。")
        guide = self.root / GUIDE
        if not guide.exists() or not read_markdown(guide).startswith("# MyLifeOS 档案 · 第 1 版\n"):
            raise ValueError("未找到兼容的档案说明。请选择已有档案或空文件夹。")
        records = {}
        latest = {}
        for path in self.root.iterdir():
            match = FILENAME.fullmatch(path.name)
            if not match:
                continue
            uid, version = match.groups()
            record = Record.read(path, uid, int(version))
            records[record.key] = record
            if uid not in latest or record.version > latest[uid].version:
                latest[uid] = record
        for record in records.values():
            record.validate(records)
        self.records, self.latest = records, latest

    def save(self, body, *, kind="经历", when="", state="", links=(), previous=None):
        self.reload()
        if previous is not None:
            if previous != self.latest.get(previous.uid) or previous.kind != kind:
                raise ValueError("只能修订同类型的最新版本。请重新打开档案。")
            uid, version = previous.uid, previous.version + 1
        else:
            uid, version = uuid4().hex[:16], 1
        record = Record(uid, version, kind, datetime.now().astimezone().isoformat(timespec="seconds"),
                        when, state, tuple(links), body)
        record.validate(self.records)
        publish(self.root / f"{record.key}.md", record.markdown())
        self.records[record.key] = self.latest[uid] = record
        return record

    def needs_review(self, record):
        return record.kind == "判断" and record.state != "已撤回" and any(
            self.latest[self.records[key].uid].key != key for key in record.links
        )

    def search(self, query):
        query = query.strip().casefold()
        return sorted((r for r in self.latest.values() if query in
                       f"{r.key} {r.kind} {r.when} {r.body}".casefold()),
                      key=lambda r: r.created, reverse=True)
