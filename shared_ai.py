"""Cloud-only shared model. The parent grants one call at a time to a visitor.

Quota state uses the existing compare-and-swap RPC. Only an opaque caller ID,
counts and timestamps are saved, never keys, prompts, messages or balances.
"""
import hashlib
import json
import multiprocessing
import os
import re
import threading
import time

import profiles
from market import SafeError

QWEN = dict(format="openai", model="qwen-flash",
            url="https://dashscope.aliyuncs.com/compatible-mode/v1")
# The colon makes this a separate namespace from all permitted login names.
ROW = hashlib.sha256(b"quantagent:shared-requests:v1").hexdigest()
UNAVAILABLE = "云端 AI 额度暂时无法核验，请稍后重试或切换到规则计算。"
KEY = ""
CHANNEL = None
SEND_LOCK = threading.Lock()


def caller(token, profile):
    raw = "account:"+profile.uid if profile else "session:"+token
    return hashlib.sha256(raw.encode()).hexdigest()


def limit(name, default, ceiling):
    value = os.getenv(name, str(default))
    return min(int(value), ceiling) if re.fullmatch(r"[0-9]{1,6}",value) else 0


class Allowance:
    def __init__(self):
        self.lock = threading.Lock()
        self.cache = None
        self.checked = 0
        self.daily = limit("QA_AI_SITE_DAILY", 1000, 5000)
        self.personal = limit("QA_AI_USER_DAILY", 1000, 1000)
        self.burst = 10
        self.site_burst = 30

    def _state(self, now):
        if self.cache is None:
            self.cache = profiles.store("get",ROW)
            self.checked = time.monotonic()
        data = json.loads(self.cache["data"]) if self.cache else {}
        day = (now + 8*3600)//86400
        if data and data["day"] > day:
            raise SafeError(UNAVAILABLE)
        if not data or data["day"] < day:
            data = dict(day=day, total=0, counts={}, recent=[])
        return data

    def remaining(self, who):
        with self.lock:
            if time.monotonic()-self.checked >= 5:
                self.cache = None
            state = self._state(int(time.time()))
            return max(0,min(self.daily-state["total"], self.personal-state["counts"].get(who,0)))

    def reserve(self, who):
        # Commit before release. A failed model call still costs one attempt.
        with self.lock:
            for _ in range(3):
                now = int(time.time())
                data = self._state(now)
                used = data["counts"].get(who,0)
                if data["total"] >= self.daily or used >= self.personal:
                    raise SafeError("今日共享 AI 额度已用完。北京时间零点重置，可切换到规则计算或自备密钥。")
                recent = [(t,u) for t,u in data["recent"] if now-t<60]
                if len(recent)>=self.site_burst or sum(u==who for _,u in recent)>=self.burst:
                    raise SafeError("共享 AI 请求较多，请等一分钟再试或切换到规则计算。")
                data["recent"] = recent + [(now,who)]
                data["counts"][who] = used+1
                data["total"] += 1
                version = self.cache.get("v",0)
                body = json.dumps(data,separators=(",",":"))
                self.cache = None
                row = profiles.store("save" if version else "new",ROW,version,body)
                if row and row.get("v")==version+1:
                    self.cache = dict(v=row["v"],data=body)
                    self.checked = time.monotonic()
                    return
        raise SafeError(UNAVAILABLE)


BUDGET = Allowance()


def configure():
    """Load only in the serving parent, before any child process is created."""
    global KEY
    value = os.environ.pop("QA_SHARED_QWEN_KEY","").strip()
    ready = all(os.getenv(n) for n in ("QA_PROJECT","QA_GATE","QA_PUBLIC"))
    if ready and re.fullmatch(r"sk-[A-Za-z0-9_.-]{20,512}", value) and BUDGET.daily and BUDGET.personal:
        KEY = value
    else:
        KEY = ""


def info():
    if not KEY:
        return {}
    return {"shared":{"model":QWEN["model"],"limit":BUDGET.personal,"minute":BUDGET.burst}}


def _authorize(port, who):
    # The worker cannot supply a different account, URL or budget via this pipe.
    with port:
        try:
            while port.recv_bytes(1)==b"1":
                try:
                    BUDGET.reserve(who)
                    result = {"key":KEY}
                except SafeError as error:
                    result = {"error":str(error) if str(error).startswith(("今日共享","共享 AI")) else UNAVAILABLE}
                except Exception:
                    result = {"error":UNAVAILABLE}
                port.send_bytes(json.dumps(result,ensure_ascii=False).encode())
        except (EOFError,OSError):
            pass


def channel_for(who):
    if not KEY:
        return None
    parent,worker = multiprocessing.Pipe()
    threading.Thread(target=_authorize,args=(parent,who),daemon=True).start()
    return worker


def model_for_call(messages,tools,system):
    global CHANNEL
    if len(json.dumps([system,messages,tools],ensure_ascii=False).encode())>24_000:
        raise SafeError("本次证据超过共享 AI 输入上限，请缩小分析范围。")
    with SEND_LOCK:
        if CHANNEL is None:
            raise SafeError("云端 AI 未连接，请刷新页面或使用规则计算。")
        try:
            CHANNEL.send_bytes(b"1")
            if not CHANNEL.poll(15):
                raise TimeoutError()
            result = json.loads(CHANNEL.recv_bytes(2048))
        except (OSError,EOFError,ValueError):
            CHANNEL.close()
            CHANNEL = None
            raise SafeError(UNAVAILABLE) from None
    if "error" in result:
        raise SafeError(result["error"])
    return dict(QWEN,key=result["key"])
