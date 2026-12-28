"""Isolated local simulation accounts. No exchange credentials or order endpoints."""

import json
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import engine
import paper
import research
from market import SafeError

FILE = Path(__file__).parent / ".paper" / "strategies.json"
LOCK = threading.RLock()
CHECKS = {}
POOL = ThreadPoolExecutor(max_workers=6)
WAKE = threading.Event()
JOBS = {}


def now():
    return int(time.time() * 1000)


def read():
    if not FILE.exists():
        return {}
    try:
        data = json.loads(FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise SafeError("模拟账户文件结构有误。")
        return data
    except (OSError, ValueError):
        raise SafeError("策略账户读取失败。原文件保持不变。") from None


def write(data):
    FILE.parent.mkdir(exist_ok=True)
    temp = FILE.with_suffix(".tmp")
    temp.write_text(
        json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf-8"
    )
    temp.replace(FILE)


def event(r, what, detail):
    r["log"] = ([{"at": now(), "event": what, "detail": detail}] + r["log"])[:160]


def validate(raw, search=False, *, rows=None):
    p = engine.spec(raw)
    if rows is None:
        rows = research.bars(p["symbol"], p["period"], p["count"])
    if search:
        return engine.optimize(rows, p)
    result = engine.simulate(rows, p)
    proof = uuid.uuid4().hex
    with LOCK:
        for k in list(CHECKS):
            if CHECKS[k][0] < now():
                CHECKS.pop(k)
        while len(CHECKS) >= 80:
            CHECKS.pop(next(iter(CHECKS)))
        CHECKS[proof] = (now() + 1800000, p, engine.brief(result))
    result["candles"] = [b[:7] for b in rows[max(p["slow"], len(rows) - 120) :]]
    result["proof"] = proof
    return result


def race(raw):
    p = engine.spec(raw)
    rows = research.bars(p["symbol"], p["period"], p["count"])
    results = []
    for kind in engine.NAMES:
        trial = engine.simulate(rows, dict(p, kind=kind))
        step = max(len(trial["curve"]) // 150, 1)
        curve = trial["curve"][::step]
        if curve[-1][0] != trial["end"]:
            curve.append(trial["curve"][-1])
        results.append(dict(engine.brief(trial), curve=curve))
    return {"items": sorted(results, key=lambda t: t["net"], reverse=True), "spec": p}


def create(body):
    with LOCK:
        ref = CHECKS.get(body.get("proof"))
        if not ref or ref[0] < now():
            raise SafeError("请在 30 分钟内使用最新回测结果创建账户。")
        _, p, result = ref
        if engine.spec(body["spec"], True) != p:
            raise SafeError("参数变化，请重新回测。")
        name = str(body.get("name", "")).strip()[:32] or engine.NAMES[p["kind"]]
        data = read()
        if len(data) >= 24:
            raise SafeError("本机最多保存 24 个账户，请先移除已停用的空仓账户。")
        k = uuid.uuid4().hex
        r = {
            "id": k,
            "name": name,
            "p": p,
            "history": result,
            "status": "paused",
            "version": 0,
            "created": now(),
            "started": None,
            "account": engine.account(),
            "mark": None,
            "updated": None,
            "bar": None,
            "target": 0,
            "log": [],
            "orders": [],
            "curve": [],
            "error": "",
            "pending": "",
            "lastSignal": "",
        }
        event(r, "创建账户", "已回测，初始 10,000 虚拟 USDT。已暂停。")
        data[k] = r
        write(data)
        CHECKS.pop(body["proof"])
        return {"id": k}


def mark(r):
    return engine.equity(r["account"], r["mark"] or r["account"]["entry"])


def summary(r):
    r["account"]
    return {
        **{k: v for k, v in r.items() if k not in ("orders", "log", "curve")},
        "equity": mark(r),
        "net": (mark(r) / engine.START - 1) * 100,
        "curve": r["curve"][-120:],
        "last": r["log"][0],
    }


def snapshot():
    with LOCK:
        rows = read()
    return {
        "items": sorted(
            [summary(v) for v in rows.values()], key=lambda v: v["net"], reverse=True
        ),
        "asof": now(),
    }


def control(b):
    cmd = b["cmd"]
    with LOCK:
        db = read()
        if cmd == "pauseAll":
            for r in db.values():
                if r["status"] == "running":
                    r.update(status="paused", version=r["version"] + 1)
                    event(r, "全部暂停", "停止策略下单。已有仓位仍监控保护价和熔断。")
            write(db)
            return {"ok": True}
        r = db.get(b["id"])
        if not r:
            raise SafeError("该独立账户不存在。")
        if cmd == "detail":
            return r
        if r["version"] != b.get("version"):
            raise SafeError("状态已变化，请刷新。")
        a = r["account"]
        if (
            cmd == "start"
            and r["status"] == "paused"
            and not a["halt"]
            and not r["pending"]
        ):
            if sum(v["status"] == "running" for v in db.values()) >= 8:
                raise SafeError("同时最多运行 8 个策略。")
            r["status"] = "running"
            r["started"] = r["started"] or now()
            event(r, "启动模拟", "按最新已收盘 K 线决策。仅在服务运行时撮合。")
        elif cmd == "pause" and r["status"] == "running":
            r["status"] = "paused"
            event(r, "暂停", "保留已有仓位及风控。")
        elif cmd == "exit" and a["qty"]:
            r.update(status="paused", pending="手动退出")
            event(r, "请求全平", "等待可用的新鲜盘口，成交后不再开仓。")
        elif cmd == "remove" and r["status"] != "running" and not a["qty"]:
            del db[r["id"]]
        else:
            raise SafeError("当前状态不允许该操作。熔断后请复核记录并复制到新账户。")
        r["version"] += 1
        write(db)
    WAKE.set()
    return {"ok": True}


def fill(r, target, q, why):
    a = r["account"]
    side = "ask" if target - engine.direction(a) > 0 else "bid"
    t = engine.transact(
        a, r["p"], target, float(q[side]), q["time"], why, float(q[side + "Qty"])
    )
    if t:
        r["orders"] = ([t] + r["orders"])[:500]
        text = ("平" if t["exit"] is not None else "开") + (
            "多" if t["side"] == 1 else "空"
        )
        val = t["sell"] or t["buy"]
        event(r, why, f"{text} {t['qty']:.6f} @ {val:.8g}，费用 {t['fee']:.4f}。")
        r["version"] += 1


def tick(r, q, decision, ts):
    if not q or any(abs(ts - int(q[k])) > paper.LIMIT for k in ("markTime", "time")):
        raise SafeError("盘口过期或不可用，暂停撮合。")
    p, a = r["p"], r["account"]
    px = float(q["mark"])
    r["mark"] = px
    r["updated"] = ts
    engine.observe(a, p, px, ts)
    hit = engine.protective(a, p, px, px, px)
    if a["halt"] and r["status"] != "halted":
        r.update(status="halted", version=r["version"] + 1)
        event(r, "风控熔断", a["halt"] + "。停止开仓并尝试退出。")
    if a["qty"] and (a["halt"] or hit or r["pending"]):
        r["pending"] = a["halt"] or r["pending"] or hit[0]
        fill(r, 0, q, r["pending"])
        r["pending"] = ""
        r["lastSignal"] = "空仓观察"
        r["target"] = 0
        if a["halt"]:
            r["status"] = "halted"
        if decision:
            r["bar"] = decision[0]
    elif (
        r["status"] == "running"
        and decision
        and (r["bar"] is None or decision[0] > r["bar"])
    ):
        ct, target = decision
        if q["time"] < ct or not 0 < ts - ct < engine.STEPS[p["period"]] + 1:
            raise SafeError("K 线时间异常，跳过过期或未收盘信号。")
        if a["blocked"] != target:
            a["blocked"] = 0
        if a["blocked"]:
            target = 0
        if engine.direction(a) != target and a["qty"]:
            fill(r, 0, q, "信号退出")
            engine.observe(a, p, px, ts)
        if target and not a["qty"] and not a["halt"]:
            fill(r, target, q, "信号入场")
        r.update(bar=ct, target=target, lastSignal=engine.label(target))
        event(
            r,
            "收盘决策",
            engine.label(target)
            + " · "
            + engine.NAMES[p["kind"]]
            + f" {p['fast']}/{p['slow']}",
        )
    value = engine.observe(a, p, px, ts)
    if a["halt"] and r["status"] != "halted":
        r.update(status="halted", version=r["version"] + 1)
        event(r, "风控熔断", a["halt"])
        if a["qty"]:
            r["pending"] = a["halt"]
            fill(r, 0, q, a["halt"])
            r["pending"] = ""
            value = engine.observe(a, p, px, ts)
    point = [ts, round(value, 5)]
    if r["curve"] and r["curve"][-1][0] // 60000 == ts // 60000:
        r["curve"][-1] = point
    else:
        r["curve"] = (r["curve"] + [point])[-1440:]


def analyze(p):
    bars = research.bars(p["symbol"], p["period"], p["count"])
    return bars[-1][6], engine.targets(bars, p)[-1]


def step():
    with LOCK:
        db = read()
    active = [r for r in db.values() if r["status"] == "running" or r["account"]["qty"]]
    if not active:
        JOBS.clear()
        return
    requests = {}
    for r in active:
        p = r["p"]
        if r["status"] == "running" and (
            r["bar"] is None or now() >= r["bar"] + engine.STEPS[p["period"]] + 500
        ):
            key = tuple(sorted(p.items()))
            if key not in JOBS:
                JOBS[key] = POOL.submit(analyze, p)
            requests[key] = JOBS[key]
    for key in list(JOBS):
        if key not in requests or JOBS[key].done():
            JOBS.pop(key)
    books = {
        sym: POOL.submit(paper.current, sym)
        for sym in {r["p"]["symbol"] for r in active}
    }
    changes = []
    for r in active:
        p = r["p"]
        future = requests.get(tuple(sorted(p.items())))
        prior = r["version"]
        quote = books[p["symbol"]]
        err = ""
        try:
            q = quote.result()
            decision = future.result() if future and future.done() else None
        except (
            SafeError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            ArithmeticError,
            IndexError,
        ) as e:
            err = str(e) if isinstance(e, SafeError) else "行情读取失败。"
            q = None if quote.exception() else quote.result()
            decision = None
        try:
            tick(r, q, decision, now())
        except (
            SafeError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            ArithmeticError,
            IndexError,
        ) as e:
            err = err or (
                str(e) if isinstance(e, SafeError) else "模拟执行异常，等待重试。"
            )
        if r["error"] != err:
            event(r, "等待重试" if err else "恢复", err or "交易数据恢复。")
        r["error"] = err
        changes.append((prior, r))
    with LOCK:
        latest = read()
        for prior, r in changes:
            if latest.get(r["id"], {}).get("version") == prior:
                latest[r["id"]] = r
        write(latest)


def run():
    while True:
        try:
            step()
        except (
            SafeError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            ArithmeticError,
            IndexError,
        ) as e:
            print("Strategy watcher:", type(e).__name__, flush=True)
        WAKE.wait(3)
        WAKE.clear()


def startup():
    # Previous sessions require a new user gesture before resuming new entries.
    with LOCK:
        db = read()
        for r in db.values():
            if r["status"] == "running":
                r.update(status="paused", version=r["version"] + 1)
                event(r, "重启暂停", "服务重启后需手动恢复开仓，已有保护继续生效。")
        if db:
            write(db)
    threading.Thread(target=run, daemon=True, name="strategy-watcher").start()
