"""CloudBase demo entrypoint. Keep the local server's trust boundary intact."""

import multiprocessing
import os
import re
import secrets
import tempfile
import threading
import time
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from pathlib import Path

import agent
import arena
import cloud_feed
import companion
import market
import paper
import profiles
import server
import shared_ai
import telemetry
from market import SafeError

IDLE = 20 * 60
CAPACITY = 16
LOCK = threading.Lock()
SESSIONS = {}
TICKETS = {}
QWEN = shared_ai.QWEN
PUBLIC = {"/api/config"}
PRIVATE = {
    "/api/margin","/api/quantlab","/api/workspace","/api/calendar","/api/stocks","/api/benchmark","/api/mcp",
    "/api/desk","/api/risk","/api/debate","/api/automate","/api/memory",
    "/api/market", "/api/news", "/api/feed", "/api/assist",
    "/api/plan", "/api/study", "/api/task", "/api/monitor", "/api/draft",
    "/api/validate", "/api/optimize", "/api/race", "/api/arena", "/api/deploy",
    "/api/control", "/api/backtest", "/api/team", "/api/command", "/api/confirm",
    "/api/paper", "/api/import", "/api/model", "/api/ask",
}
LIMIT = threading.BoundedSemaphore(20)
# Visitors have different worker processes. Limit the memory used by native
# training across all of them, including comparisons against a saved version.
TRAINING = threading.BoundedSemaphore(1)


def prune_tickets():
    for code in list(TICKETS):
        if TICKETS[code][0] <= time.monotonic():
            del TICKETS[code]


def issue_ticket(key):
    """Only the desktop launcher posts a key. The browser gets a single-use claim."""
    if not isinstance(key, str) or not re.fullmatch(r"sk-[A-Za-z0-9_.-]{20,512}", key):
        raise SafeError("百炼密钥格式无效。")
    with LOCK:
        prune_tickets()
        if len(TICKETS) >= 32:
            raise SafeError("启动请求过多，稍后重试。")
        code = secrets.token_urlsafe(32)
        TICKETS[code] = (time.monotonic() + 90, key)
        return {"ticket": code}


def attach_model(visitor, path, body):
    # Never merge an untrusted destination, model or credential with a bound key.
    if path not in {"/api/assist", "/api/model", "/api/ask", "/api/team", "/api/command", "/api/debate",
                    "/api/plan", "/api/draft", "/api/study", "/api/benchmark"}:
        return body
    config = body if path == "/api/model" else body.get("config")
    if isinstance(config,dict) and config.get("format")=="shared":
        if not shared_ai.KEY or not visitor.ai_channel:
            raise SafeError("本站未启用共享 AI，请使用规则计算。")
        fixed = dict(format="shared",model=QWEN["model"],share=config.get("share") is True)
        return fixed if path=="/api/model" else dict(body,config=fixed)
    if not isinstance(config, dict) or config.get("format") != "presenter":
        return body
    if not visitor.presenter:
        raise SafeError("千问体验会话已过期，请重新启动个人演示。")
    fixed = dict(QWEN, key=visitor.presenter, share=config.get("share") is True)
    return fixed if path == "/api/model" else dict(body, config=fixed)


def init_visitor(folder, local=False, ai_channel=None):
    """All mutable trading, background task and telemetry state is process-local."""
    for name in ("QA_PROJECT","QA_PUBLIC","QA_GATE","QA_SHARED_QWEN_KEY"):
        os.environ.pop(name,None)
    shared_ai.CHANNEL = ai_channel
    agent.PUBLIC_DEMO = not local
    market.CACHE = Path(folder)
    market.DEMO_FEED = None if local else cloud_feed
    paper.FILE = Path(folder) / "ledger.json"
    arena.FILE = Path(folder) / "strategies.json"
    telemetry.init(Path(folder) / "research.sqlite3")
    arena.startup()
    import margin
    margin.startup()
    if local:
        companion.startup()
    threading.Thread(target=paper.run_matcher, daemon=True).start()


def run_visitor(path, body, pipe=None):
    if pipe is not None:
        lock = threading.Lock()
        def output(event):
            with lock:
                pipe.send(event)
        tok = telemetry.OUTPUT.set(output)
        try:
            return run_visitor(path,body)
        finally:
            telemetry.OUTPUT.reset(tok)
            pipe.close()
    if path == "/api/uplink":
        return companion.push(body)
    if market.DEMO_FEED:
        cloud_feed.ingest(body.pop("_feed", []))
    if path == "/api/feed":
        return {"ok": True}
    return server.handle_api(path, body)


class Visitor:
    def __init__(self, profile=None, local=False, token=""):
        self.profile = profile
        self.companion = companion.Grant() if profile and not local else None
        self.presenter = None
        self.last = time.monotonic()
        self.pending = 0
        self.folder = tempfile.TemporaryDirectory(prefix="qa-")
        if profile:
            profile.restore(Path(self.folder.name))
        self.ai_channel = None
        if not local and shared_ai.KEY:
            self.ai_channel = shared_ai.channel_for(shared_ai.caller(token,profile))
        self.worker = ProcessPoolExecutor(
            1, mp_context=multiprocessing.get_context("spawn"),
            initializer=init_visitor, initargs=(self.folder.name,local,self.ai_channel),
        )

    def run(self,path,body):
        send = telemetry.OUTPUT.get()
        if not send:
            return self.worker.submit(run_visitor,path,body).result(timeout=85)
        reader, writer = multiprocessing.Pipe(False)
        with reader,writer:
            job = self.worker.submit(run_visitor,path,body,writer)
            deadline = time.monotonic()+85
            while not job.done() or reader.poll():
                if time.monotonic() > deadline:
                    raise SafeError("分析超时。")
                if reader.poll(0.06):
                    send(reader.recv())
            return job.result()

    def close(self):
        self.presenter = None
        if self.companion:
            self.companion.clear()
        self.worker.shutdown(wait=True, cancel_futures=True)
        if self.ai_channel:
            self.ai_channel.close()
        self.folder.cleanup()


def expire():
    while True:
        time.sleep(30)
        with LOCK:
            prune_tickets()
            old = [
                k for k, v in SESSIONS.items()
                if not v.pending and time.monotonic() - v.last > IDLE
            ]
            retired = [SESSIONS.pop(k) for k in old]
        for visitor in retired:
            if visitor.profile:
                visitor.profile.sync(Path(visitor.folder.name))
            visitor.close()


def profile_request(body,token,local):
    action = body.get("action","status")
    if action in ("login","register"):
        if not local and agent.PUBLIC_DEMO and not os.getenv("QA_PROJECT"):
            raise SafeError("尚未配置云端账户库。")
        profile = profiles.authenticate(body)
        fresh = secrets.token_hex(16)
        retired = None
        with LOCK:
            if len(SESSIONS) >= CAPACITY:
                raise SafeError("演示席位已满，请稍后再试。")
            v = Visitor(profile, local)
            previous = SESSIONS.get(token)
            if previous and not previous.profile:
                v.presenter, previous.presenter = previous.presenter, None
                if not previous.pending:
                    retired = SESSIONS.pop(token)
            SESSIONS[fresh]=v
        if retired:
            retired.close()
        return dict(profile.status(),token=fresh)
    with LOCK:
        v = SESSIONS.get(token)
        if not v or not v.profile or time.monotonic()-v.last>=IDLE:
            return {"name":None}
        if action=="status":
            return v.profile.status()
        if action not in ("sync","logout","discard"):
            raise SafeError("未知账户操作。")
        if action=="discard" and (not v.profile.error or body.get("confirm") is not True):
            raise SafeError("请先尝试同步档案。")
        if action in ("logout","discard") and v.pending:
            raise SafeError("尚有请求运行，请稍后退出。")
        v.last=time.monotonic()
        if action in ("logout","discard"):
            SESSIONS.pop(token)
    if action=="discard":
        v.close()
        return {"name":None}
    try:
        v.profile.sync(Path(v.folder.name),True)
    except Exception:
        if action=="logout":
            with LOCK:
                SESSIONS[token]=v
        raise
    if action=="logout":
        v.close()
        return {"name":None}
    return v.profile.status()


def uplink(body):
    pairing = "code" in body
    allowed = {"code"} if pairing else {"token","history","quotes","funding"}
    fingerprint = companion.digest(body.get("code" if pairing else "token"))
    if not fingerprint or set(body)-allowed:
        raise SafeError("无效的行情凭证或字段。")
    with LOCK:
        for v in SESSIONS.values():
            if not v.profile or not v.companion or time.monotonic()-v.last>=IDLE:
                continue
            result = v.companion.accept(fingerprint,pairing)
            if result is None:
                continue
            if pairing:
                v.last = time.monotonic()
                return result
            if v.pending >= 5:
                raise SafeError("当前会话繁忙，请稍后再试。")
            v.pending += 1
            v.last = time.monotonic()
            break
        else:
            raise SafeError("行情配对已失效，请在登录页面重新配对。")
    try:
        payload = {k:body[k] for k in allowed-{"token"} if k in body}
        result = v.run("/api/uplink",payload)
        v.profile.sync(Path(v.folder.name))
        if v.profile.error:
            with LOCK:
                v.companion.clear()
            raise SafeError("档案同步异常，行情配对已停止。")
        return result
    finally:
        with LOCK:
            v.pending -= 1


def route(path, body, token, local=False, signed=False):
    if path=="/api/uplink" and not local:
        return uplink(body)
    if path=="/api/companion":
        with LOCK:
            v = SESSIONS.get(token)
            if local or not signed or not v or not v.profile or not v.companion or time.monotonic()-v.last>=IDLE:
                raise SafeError("请先登录云端账户，再配对行情守护。")
            v.last = time.monotonic()
            return v.companion.manage(body.get("action","status"))
    if path=="/api/profile":
        return profile_request(body,token,local)
    if path == "/api/presenter":
        return issue_ticket(body.get("key"))
    if path not in PRIVATE and path not in PUBLIC and not (local and path in ("/api/connect","/api/depth")):
        raise SafeError("公开演示未开放此功能，请在本机版使用。")
    if path in PUBLIC and not body.get("ticket") and not body.get("disconnect"):
        available = {} if local else shared_ai.info()
        with LOCK:
            current = SESSIONS.get(token)
            if current and current.presenter and time.monotonic() - current.last < IDLE:
                available["presenter"] = True
        return {**server.handle_api(path,body),**available}
    if not re.fullmatch("[a-f0-9]{32}", token):
        raise SafeError("请刷新页面以创建独立演示会话。")
    with LOCK:
        if signed and (token not in SESSIONS or not SESSIONS[token].profile
                       or time.monotonic()-SESSIONS[token].last>=IDLE):
            raise SafeError("登录已过期，请重新登录。")
        if path == "/api/config":
            if body.get("disconnect"):
                if token in SESSIONS:
                    SESSIONS[token].presenter = None
                return {"zhipu": False, **shared_ai.info()}
            prune_tickets()
            code = body.get("ticket")
            if not isinstance(code, str) or code not in TICKETS:
                raise SafeError("演示启动码已使用或过期，请重新启动个人演示。")
        if token not in SESSIONS:
            if len(SESSIONS) >= CAPACITY:
                raise SafeError("当前体验人数已满，请稍后再试。")
            SESSIONS[token] = Visitor(local=local, token=token)
        visitor = SESSIONS[token]
        if path == "/api/config":
            visitor.presenter = TICKETS.pop(code)[1]
            visitor.last = time.monotonic()
            return {"zhipu": False, "presenter": True, **shared_ai.info()}
        if time.monotonic() - visitor.last >= IDLE:
            visitor.presenter = None
        body = attach_model(visitor, path, body)
        if visitor.pending >= 5:
            raise SafeError("有多条请求正在处理，请稍后重试。")
        visitor.pending += 1
        visitor.last = time.monotonic()
    try:
        training = path == "/api/quantlab" and body.get("action", "run") in ("run","compare")
        if training and not TRAINING.acquire(timeout=8):
            raise SafeError("其他组合实验正在训练，请稍后重试。")
        try:
            result = visitor.run(path,body)
            if path=="/api/workspace" and body.get("sharedUsage") is True and visitor.ai_channel:
                try:
                    result["sharedRemaining"] = shared_ai.BUDGET.remaining(shared_ai.caller(token,visitor.profile))
                except (SafeError,ValueError,TypeError,KeyError):
                    result["sharedRemaining"] = None
        finally:
            if training:
                TRAINING.release()
        if visitor.profile:
            change = (path=="/api/study" and result.get("kind")=="experiment") or (
                path in ("/api/deploy","/api/automate","/api/debate","/api/confirm","/api/control","/api/benchmark")) or (
                path=="/api/workspace" and body.get("action")=="save") or (
                path=="/api/quantlab" and body.get("action") in ("save","forward","pause")) or (
                path=="/api/margin" and (body.get("action","view")!="view" or result.get("changed"))) or (
                path=="/api/paper" and body.get("action","view")!="view") or (
                path=="/api/task" and result.get("status") in ("已完成","完成","失败","已取消"))
            try:
                visitor.profile.sync(Path(visitor.folder.name),change)
            except SafeError:
                pass  # A mutation already took effect; never prompt a duplicate submission.
            if visitor.profile.error:
                result["syncError"]=visitor.profile.error
        return result
    except BrokenProcessPool:
        with LOCK:
            visitor.last = 0
        raise SafeError("演示会话已中断，请稍后刷新。") from None
    finally:
        with LOCK:
            visitor.pending -= 1


class CloudHandler(server.Handler):
    body_limit = 2_000_000
    extra_connections = " https://fapi.binance.com"

    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def valid(self):
        if self.command == "GET":
            return True
        origin = self.headers.get("Origin", "")
        if not re.fullmatch(r"https://[a-z0-9.-]+\.run\.tcloudbase\.com", origin):
            return False
        return origin == "https://" + self.headers.get("Host", "")

    def write(self, data, code=200, mime="application/json"):
        if mime == "text/html":
            data = data.replace(b'<html lang="zh-CN">', b'<html lang="zh-CN" data-cloud>', 1)
        super().write(data, code, mime)

    def dispatch(self, path, body):
        if not LIMIT.acquire(blocking=False):
            raise SafeError("演示服务繁忙，请稍后重试。")
        try:
            return route(path, body, self.headers.get("X-Quant-Session", ""),
                         signed=self.headers.get("X-Quant-Account")=="1")
        except SafeError:
            raise
        except Exception:
            raise SafeError("请求数据无效或演示服务暂时不可用。") from None
        finally:
            LIMIT.release()


if __name__ == "__main__":
    agent.PUBLIC_DEMO = True
    shared_ai.configure()
    threading.Thread(target=expire, daemon=True).start()
    port = int(os.getenv("PORT", "8780"))
    with server.LocalServer(("0.0.0.0", port), CloudHandler) as service:
        print(f"QuantAgent demo listening on {port}", flush=True)
        service.serve_forever()
