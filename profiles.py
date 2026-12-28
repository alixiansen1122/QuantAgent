"""Account boundary: local SQLite or a gated, versioned Postgres RPC. No model secrets."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.request
import zlib
from contextlib import closing
from pathlib import Path

from market import NoRedirect, SafeError

DB = Path(__file__).parent / ".paper" / "profiles.sqlite3"
GUARD = threading.Lock()
ATTEMPTS = []
AUTH_SLOTS = threading.BoundedSemaphore(2)
FILES = ("ledger.json", "strategies.json", "memories.json","margin.json","quantlab.json","workspace.json")


def store(op, uid, expected=0, body=""):
    project = os.getenv("QA_PROJECT", "")
    if len(body) > 4_000_000:
        raise SafeError("档案超过容量，请精简模拟策略和成交记录后再保存。")
    if project:
        if not re.fullmatch("[a-z0-9-]+", project):
            raise SafeError("云数据库配置无效。")
        req = urllib.request.Request(
            f"https://{project}.api.tcloudbasegateway.com/v1/rdb/rest/rpc/qa_state_v1",
            data=json.dumps(dict(gate=os.getenv("QA_GATE"), op=op, uid_key=uid,
                                 expected=expected, body=body)).encode(),
            headers={"Authorization": "Bearer " + os.getenv("QA_PUBLIC", ""),
                     "Content-Type": "application/json"},
        )
        try:
            with urllib.request.build_opener(NoRedirect).open(req, timeout=8) as reply:
                result = json.load(reply)
            if isinstance(result, dict) and (not result or "v" in result):
                return result
        except (OSError, ValueError):
            pass
        raise SafeError("云端档案暂时无法同步，请稍后重试。")
    DB.parent.mkdir(exist_ok=True)
    with closing(sqlite3.connect(DB)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS profiles(uid TEXT PRIMARY KEY,v INTEGER,data TEXT)")
        if op == "get":
            row = db.execute("SELECT v,data FROM profiles WHERE uid=?", (uid,)).fetchone()
            return dict(v=row[0], data=row[1]) if row else {}
        if op == "new":
            c = db.execute("INSERT OR IGNORE INTO profiles VALUES(?,1,?)", (uid, body))
            return {"v": 1} if c.rowcount else {}
        c = db.execute("UPDATE profiles SET v=v+1,data=? WHERE uid=? AND v=?",
                       (body, uid, expected))
        return {"v": expected+1} if c.rowcount else {}


def authenticate(body):
    name = str(body.get("name","")).strip().lower()
    password = body.get("password")
    if not re.fullmatch(r"[\w-]{3,30}", name) or not isinstance(password,str) or not 10 <= len(password) <= 128:
        raise SafeError("账号为 3–30 位字母、汉字、数字、下划线或短横线，密码为 10–128 位。")
    now = time.monotonic()
    with GUARD:
        ATTEMPTS[:] = [(t,n) for t,n in ATTEMPTS if now-t < 60]
        if len(ATTEMPTS) >= 60 or sum(n == name for _,n in ATTEMPTS) >= 8:
            raise SafeError("登录尝试频繁，请稍后再试。")
        ATTEMPTS.append((now,name))
    if not AUTH_SLOTS.acquire(False):
        raise SafeError("当前有其他用户登录，请稍后重试。")
    try:
        uid = hashlib.sha256(name.encode()).hexdigest()
        row = store("get", uid)
        info = json.loads(row["data"]) if row else {"salt":secrets.token_hex(16)}
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(info["salt"]),
                                n=2**17, r=8, p=1, maxmem=200*1024*1024).hex()
        if body.get("action") == "register":
            if row:
                raise SafeError("账号已使用，请登录或换一个账号。")
            info["digest"] = digest
            row = store("new", uid, body=json.dumps(info))
            if not row:
                raise SafeError("此账号已注册。")
        elif not row or not hmac.compare_digest(info["digest"], digest):
            raise SafeError("账号或密码错误。")
        return Profile(name,uid,row["v"],info)
    finally:
        AUTH_SLOTS.release()


def read_state(folder):
    data = {f: (folder / f).read_text(encoding="utf8") for f in FILES if (folder/f).exists()}
    dbfile = folder / "research.sqlite3"
    if dbfile.exists():
        with closing(sqlite3.connect(dbfile)) as db:
            data["runs"] = db.execute("SELECT id,started,payload FROM runs ORDER BY started DESC LIMIT 24").fetchall()
    return data


class Profile:
    def __init__(self,name,uid,version,info):
        self.name, self.uid, self.version, self.info = name,uid,version,info
        self.lock = threading.Lock()
        self.synced = 0
        self.error = ""

    def restore(self, folder):
        if "saved" not in self.info:
            return
        state = json.loads(zlib.decompress(base64.b64decode(self.info["saved"])))
        for f in FILES:
            if f in state:
                if f=="quantlab.json":
                    cfg=json.loads(state[f])
                    if cfg.get("forward"):
                        cfg["forward"]["paused"]=True
                    state[f]=json.dumps(cfg,ensure_ascii=False)
                (folder/f).write_text(state[f],encoding="utf8")
        with closing(sqlite3.connect(folder/"research.sqlite3")) as db,db:
            db.execute("CREATE TABLE runs(id TEXT PRIMARY KEY, started INT, payload TEXT)")
            db.executemany("INSERT INTO runs VALUES(?,?,?)",state.get("runs",[]))

    def status(self):
        return dict(name=self.name,synced=self.synced,error=self.error)

    def sync(self,folder,force=False):
        with self.lock:
            if not force and time.time()*1000 - self.synced < 25000:
                return
            try:
                raw = json.dumps(read_state(folder), ensure_ascii=False, separators=(',',':')).encode()
                saved = base64.b64encode(zlib.compress(raw,3)).decode()
                if saved != self.info.get("saved"):
                    data = dict(self.info,saved=saved)
                    result = store("save",self.uid,self.version,json.dumps(data))
                    if not result:
                        raise SafeError("另一个会话已更新档案，本页已停止覆盖，请重新登录。")
                    self.info = data
                    self.version = result["v"]
                self.error = ""
                self.synced = int(time.time()*1000)
            except (OSError, ValueError, sqlite3.Error, SafeError) as exc:
                self.error = str(exc) if isinstance(exc,SafeError) else "档案同步失败，请重试。"
                if force:
                    raise SafeError(self.error) from None
