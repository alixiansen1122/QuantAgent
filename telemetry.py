"""Local trace journal. Never log prompts, connection strings, account data or keys."""

import contextvars
import json
import sqlite3
import time
import uuid
from contextlib import closing, contextmanager
from pathlib import Path

DB = None
RUN = contextvars.ContextVar("run_id", default="")
VERSION = contextvars.ContextVar("prompt", default="")
OUTPUT = contextvars.ContextVar("output", default=None)


def emit(kind, text):
    target = OUTPUT.get()
    if target:
        target({"type":kind, "text":str(text)})


def ms():
    return int(time.time() * 1000)


def execute(sql, args=()):
    if DB is None:
        return []
    with closing(sqlite3.connect(DB, timeout=5)) as db:
        db.row_factory = sqlite3.Row
        with db:
            cursor = db.execute(sql, args)
            return [dict(r) for r in cursor]


def init(path=None):
    global DB
    DB = path or Path(__file__).parent / ".paper" / "research.sqlite3"
    DB.parent.mkdir(exist_ok=True)
    execute("PRAGMA journal_mode=WAL")
    execute(
        "CREATE TABLE IF NOT EXISTS traces(id INTEGER PRIMARY KEY, run TEXT, title TEXT, tool TEXT, started INT, duration INT, state TEXT, input INT, output INT, version TEXT)"
    )
    execute(
        "CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, started INT, payload TEXT)"
    )
    execute("UPDATE traces SET state='中断' WHERE state='运行中'")
    for item in history(60, False):
        if item["status"] in ("运行中", "排队中", "正在取消"):
            item.update(status="中断", message="上次服务已停止，可重新创建研究。")
            persist(item)


def history(limit=30, compact=True):
    runs = [
        json.loads(r["payload"])
        for r in execute(
            "SELECT payload FROM runs ORDER BY started DESC LIMIT ?", (limit,)
        )
    ]
    if compact:
        return [
            {
                k: v
                for k, v in j.items()
                if k not in ("results", "steps", "evaluation", "config")
            }
            for j in runs
        ]
    return runs


def persist(item):
    execute(
        "INSERT OR REPLACE INTO runs VALUES(?,?,?)",
        (
            item["id"],
            item["started"],
            json.dumps(item, ensure_ascii=False, allow_nan=False),
        ),
    )
    execute(
        "DELETE FROM runs WHERE id IN (SELECT id FROM runs ORDER BY started DESC LIMIT -1 OFFSET 60)"
    )


def load(key):
    rows = execute("SELECT payload FROM runs WHERE id=?", (key,))
    return json.loads(rows[0]["payload"]) if rows else None


def journal():
    return execute("SELECT * FROM traces ORDER BY id DESC LIMIT 250")


@contextmanager
def group(key=None, version=""):
    token = RUN.set(key or uuid.uuid4().hex)
    ver = VERSION.set(version)
    try:
        yield RUN.get()
    finally:
        RUN.reset(token)
        VERSION.reset(ver)


@contextmanager
def span(title, tool):
    start = ms()
    data = {"state": "完成", "input": None, "output": None}
    row = None
    if DB is not None:
        try:
            row = execute(
                "INSERT INTO traces(run,title,tool,started,duration,state,version) VALUES(?,?,?,?,0,'运行中',?) RETURNING id",
                (RUN.get() or uuid.uuid4().hex, title, tool, start, VERSION.get()),
            )[0]["id"]
        except sqlite3.Error:
            pass
    try:
        yield data
    except BaseException:
        data["state"] = "失败"
        raise
    finally:
        if row is not None:
            try:
                execute(
                    "UPDATE traces SET duration=?,state=?,input=?,output=? WHERE id=?",
                    (
                        max(0, ms() - start),
                        data["state"],
                        data["input"],
                        data["output"],
                        row,
                    ),
                )
                if row % 50 == 0:
                    execute(
                        "DELETE FROM traces WHERE id<? AND state!='运行中'",
                        (row - 2000,),
                    )
            except sqlite3.Error:
                pass


def usage(info, reply):
    raw = reply.get("usage") or {}
    for key, alias, other in (
        ("input", "prompt_tokens", "input_tokens"),
        ("output", "completion_tokens", "output_tokens"),
    ):
        val = raw.get(alias, raw.get(other)) if isinstance(raw, dict) else None
        if isinstance(val, int) and 0 <= val < 10**9:
            info[key] = val
