"""Paper ledger. Never accepts credentials and never submits an exchange order."""

import json
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D
from pathlib import Path

from analysis_tools import stats
from market import SYMBOLS, SafeError, amount, load_market, public, validate

FILE = Path(__file__).parent / ".paper" / "ledger.json"
LOCK = threading.Lock()
POOL = ThreadPoolExecutor(max_workers=4)
FEE = D("0.0005")
START = D(10000)
LIMIT = 15000


def clock():
    return int(time.time() * 1000)


def fresh_quotes(sym):
    validate(sym, "15m")
    book_fut = POOL.submit(public, "ticker/bookTicker", symbol=sym)
    mark = public("premiumIndex", symbol=sym)
    book = book_fut.result()
    if (
        mark["symbol"] != sym
        or book["symbol"] != sym
        or any(abs(clock() - int(t["time"])) > LIMIT for t in (book, mark))
    ):
        raise SafeError("报价超过 15 秒或不匹配，已暂停模拟成交。")
    bid, ask, mp = [
        D(x) for x in (book["bidPrice"], book["askPrice"], mark["markPrice"])
    ]
    if not 0 < bid <= ask or mp <= 0:
        raise SafeError("盘口异常，已暂停模拟成交。")
    return {
        "bid": str(bid),
        "ask": str(ask),
        "mark": str(mp),
        "time": int(book["time"]),
        "markTime": int(mark["time"]),
        "askQty": book["askQty"],
        "bidQty": book["bidQty"],
    }


def upgrade(s):
    """Migrate v1 lazily. Keep fill and price evidence unchanged."""
    if "positions" not in s:
        s["positions"] = {s["symbol"]: s["pos"]} if s.get("pos") else {}
    s.pop("pos", None)
    s.setdefault("orders", [])
    s.setdefault("journal", [])
    return s


def budget(s):
    invested = sum((D(p["qty"]) * D(p["entry"]) for p in s["positions"].values()), D(0))
    reserved = sum(
        (D(o["stake"]) * (1 + FEE) for o in s["orders"] if o["action"] != "close"), D(0)
    )
    return D(s["wallet"]) - invested - reserved, reserved


def record(s, event, sym, detail):
    s["journal"] = (
        s["journal"]
        + [{"time": clock(), "event": event, "symbol": sym, "detail": detail}]
    )[-120:]
    s["version"] = uuid.uuid4().hex


def percent(value):
    n = D(amount(value, "平仓比例", True))
    if n > 100:
        raise SafeError("平仓比例不能超过 100%。")
    return n


def trade(
    state,
    action,
    price,
    ts,
    stake,
    evidence,
    available=None,
    *,
    pct=100,
    symbol=None,
    reason="手动市价",
):
    upgrade(state)
    sym = symbol or state["symbol"]
    pos = state["positions"].get(sym)
    if len(state["rows"]) >= 5000:
        raise SafeError("成交记录已满，请导出并重置。")
    price = D(price)
    if not price.is_finite() or price <= 0:
        raise SafeError("成交价格无效。")
    if action == "close":
        if not pos:
            raise SafeError("该合约没有可平仓位。")
        rate = percent(pct)
        qty = (
            D(pos["qty"])
            if rate == 100
            else (D(pos["qty"]) * rate / 100).quantize(
                D("0.000001"), rounding="ROUND_DOWN"
            )
        )
        pnl = (price - D(pos["entry"])) * qty * (1 if pos["dir"] == "long" else -1)
        side = "SELL" if pos["dir"] == "long" else "BUY"
    else:
        if action not in ("long", "short") or (pos and pos["dir"] != action):
            raise SafeError("同一合约仅允许单向持仓，请先平仓再反向开仓。")
        val = D(amount(stake, "模拟金额", True))
        if val < 10 or val * (1 + FEE) > budget(state)[0]:
            raise SafeError("至少 10 USDT，金额与手续费之和不能超过可用资金。")
        qty = (val / price).quantize(D("0.000001"), rounding="ROUND_DOWN")
        pnl = D(0)
        side = "BUY" if action == "long" else "SELL"
    if qty <= 0 or (available is not None and qty > D(available)):
        raise SafeError("数量低于最小精度或盘口数量不足。请调整数量。")
    fee = (price * qty * FEE).quantize(D("0.00000001"))
    pnl = pnl.quantize(D("0.00000001"))
    state["wallet"] = str(D(state["wallet"]) + pnl - fee)
    if action == "close":
        remain = D(pos["qty"]) - qty
        if remain:
            pos["qty"] = str(remain)
        else:
            del state["positions"][sym]
            state["orders"] = [
                o
                for o in state["orders"]
                if o["symbol"] != sym or o["action"] != "close"
            ]
    elif pos:
        old = D(pos["qty"])
        pos["entry"] = str((D(pos["entry"]) * old + price * qty) / (old + qty))
        pos["qty"] = str(qty + old)
    else:
        state["positions"][sym] = {
            "dir": action,
            "entry": str(price),
            "qty": str(qty),
            "time": ts,
        }
    state["rows"].append(
        {
            "symbol": sym,
            "time": ts,
            "side": side,
            "price": str(price),
            "qty": str(qty),
            "action": action,
            "commission": str(fee),
            "commissionAsset": "USDT",
            "realizedPnl": str(pnl),
            "evidence": evidence,
            "wallet": state["wallet"],
            "reason": reason,
        }
    )
    record(state, reason, sym, f"{side} {qty} @ {price}")


def initial(replay=True):
    s = {
        "symbol": "BTCUSDT",
        "pos": None,
        "wallet": str(START),
        "version": uuid.uuid4().hex,
        "rows": [],
    }
    if replay:
        data = load_market("BTCUSDT", "15m")
        bars = [b for b in data["bars"] if b[6] < data["received"]]
        if len(bars) < 49:
            raise SafeError("完整历史 K 线不足，无法创建回放。")
        # Fixed offsets from the last closed bar. No selection by performance.
        for offset, side in (
            (-49, "long"),
            (-39, "close"),
            (-31, "short"),
            (-21, "close"),
            (-9, "long"),
        ):
            b = bars[offset]
            trade(
                s,
                side,
                b[4],
                b[6],
                "1500",
                {
                    "source": "15m 已收盘",
                    "openTime": b[0],
                    "closeTime": b[6],
                    "close": b[4],
                },
                reason="历史回放",
            )
    return upgrade(s)


def read_state():
    if not FILE.exists():
        state = initial()
        save(state)
        return state
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        raise SafeError("本机模拟账本无法读取，未覆盖原文件。") from None


def save(state):
    FILE.parent.mkdir(exist_ok=True)
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    tmp.replace(FILE)


def fee_cases(rows):
    """Reprice the same fills. This does not change the simulation or its position."""
    gross = sum((D(r["realizedPnl"]) for r in rows), D(0))
    cases = []
    for bps in (0, 2, 5, 10):
        cost = sum(
            (
                (D(r["price"]) * D(r["qty"]) * bps / 10000).quantize(D("0.00000001"))
                for r in rows
            ),
            D(0),
        )
        cases.append({"bps": bps, "cost": str(cost), "net": str(gross - cost)})
    return cases


QUOTE_POOL = ThreadPoolExecutor(max_workers=8)
_cache = {}
_cache_locks = {s: threading.Lock() for s in SYMBOLS}


def current(sym, force=False):
    with _cache_locks[sym]:
        t, q = _cache.get(sym, (0, None))
        if (
            not force
            and time.monotonic() - t < 0.65
            and q
            and abs(clock() - q["time"]) < LIMIT
        ):
            return q
        q = fresh_quotes(sym)
        if force:
            _cache.pop(sym, None)
        else:
            _cache[sym] = (time.monotonic(), q)
        return q


def get_quotes(s, sym, force=False):
    keys = set(s["positions"]) | {sym} | {o["symbol"] for o in s["orders"]}
    tasks = {k: QUOTE_POOL.submit(current, k, force and k == sym) for k in keys}
    quotes = {}
    for key, future in tasks.items():
        try:
            quotes[key] = future.result()
        except (ValueError, TypeError, KeyError, OSError, SafeError, ArithmeticError):
            pass
    return {
        k: q
        for k, q in quotes.items()
        if all(abs(clock() - q[t]) <= LIMIT for t in ("time", "markTime"))
    }


def side_for(s, sym, action):
    if action == "close":
        p = s["positions"].get(sym)
        if not p:
            raise SafeError("没有可平仓位。")
        return "bid" if p["dir"] == "long" else "ask"
    return "ask" if action == "long" else "bid"


def execute(s, sym, cmd, q, reason):
    side = side_for(s, sym, cmd["action"])
    trade(
        s,
        cmd["action"],
        q[side],
        q["time"],
        cmd.get("stake"),
        dict(source="实时盘口", **q),
        q[side + "Qty"],
        pct=cmd.get("pct", 100),
        symbol=sym,
        reason=reason,
    )


def trigger(s, quotes):
    # Mark-price triggers close at the executable side, never the requested stop price.
    used = set()
    for sym, pos in list(s["positions"].items()):
        if sym not in quotes:
            continue
        q = quotes[sym]
        sign = 1 if pos["dir"] == "long" else -1
        for k, label, orient in (("stop", "止损触发", -1), ("take", "止盈触发", 1)):
            if pos.get(k) and (D(q["mark"]) - D(pos[k])) * sign * orient >= 0:
                try:
                    execute(s, sym, {"action": "close"}, q, label)
                except SafeError:
                    continue
                used.add(sym)
                break
    for o in list(s["orders"]):
        sym = o["symbol"]
        if sym not in quotes or sym in used:
            continue
        q = quotes[sym]
        pos = s["positions"].get(sym)
        if (o["action"] == "close" and not pos) or (
            o["action"] != "close" and pos and pos["dir"] != o["action"]
        ):
            s["orders"].remove(o)
            record(s, "委托失效", sym, "持仓方向已变化")
            continue
        side = side_for(s, sym, o["action"])
        if (D(q[side]) - D(o["limit"])) * (1 if side == "ask" else -1) > 0:
            continue
        idx = s["orders"].index(o)
        s["orders"].remove(o)
        try:
            execute(s, sym, o, q, "限价成交")
        except SafeError:
            s["orders"].insert(idx, o)
            continue
        used.add(sym)


def perform(s, b, sym, q):
    action = b["action"]
    if action == "cancel":
        order = next((o for o in s["orders"] if o["id"] == b.get("id")), None)
        if not order:
            raise SafeError("委托已失效，请刷新。")
        s["orders"].remove(order)
        record(s, "撤单", order["symbol"], order["id"])
        return
    if not q:
        raise SafeError("暂无有效报价，已暂停模拟成交。")
    pos = s["positions"].get(sym)
    if action == "protect":
        if not pos:
            raise SafeError("请先持仓。")
        sign = 1 if pos["dir"] == "long" else -1
        updates = {}
        for k, label, orient in (("stop", "止损", -1), ("take", "止盈", 1)):
            raw = b.get(k)
            v = amount(raw, label, True) if raw not in ("", None) else None
            if v and (D(v) - D(q["mark"])) * sign * orient <= 0:
                raise SafeError(label + "价格方向错误，请按当前标记价重新设置。")
            updates[k] = v
        pos.update(updates)
        record(
            s,
            "保护设置",
            sym,
            f"止损 {updates['stop'] or '关闭'} / 止盈 {updates['take'] or '关闭'}",
        )
        return
    if action not in ("long", "short", "close"):
        raise SafeError("不支持的模拟操作。")
    if b.get("limit") not in (None, ""):
        if len(s["orders"]) >= 30:
            raise SafeError("最多同时保留 30 笔委托。")
        side = side_for(s, sym, action)
        limit = amount(b["limit"], "限价", True)
        if action != "close":
            stake = amount(b.get("stake"), "委托金额", True)
            if pos and pos["dir"] != action:
                raise SafeError("反向开仓前请先平仓。")
            if D(stake) < 10 or D(stake) * (1 + FEE) > budget(s)[0]:
                raise SafeError("请检查可用资金及最小交易金额。")
        else:
            stake = "0"
        pct = str(percent(b.get("pct", 100)))
        if (D(q[side]) - D(limit)) * (1 if side == "ask" else -1) <= 0:
            execute(s, sym, b, q, "限价成交")
            return
        ident = uuid.uuid4().hex[:12]
        s["orders"].append(
            {
                "id": ident,
                "action": action,
                "side": "BUY" if side == "ask" else "SELL",
                "symbol": sym,
                "limit": limit,
                "stake": stake,
                "pct": pct,
                "created": clock(),
            }
        )
        record(s, "限价挂单", sym, f"{ident} @ {limit}")
    else:
        execute(s, sym, b, q, "助手确认" if b.get("via") == "assistant" else "手动市价")


def snapshot(s, sym, quotes):
    positions = {}
    total = D(0)
    for key, p in s["positions"].items():
        q = quotes.get(key)
        floating = (
            (
                (D(q["mark"]) - D(p["entry"]))
                * D(p["qty"])
                * (1 if p["dir"] == "long" else -1)
            ).quantize(D("0.00000001"))
            if q
            else None
        )
        if floating is not None:
            total += floating
        positions[key] = dict(
            p, mark=q["mark"] if q else None, floating=str(floating) if q else None
        )
    full = all(k in quotes for k in positions)
    q = quotes.get(sym)
    free, reserved = budget(s)
    return dict(
        **{k: v for k, v in s.items() if k not in ("symbol", "positions")},
        symbol=sym,
        positions=positions,
        pos=positions.get(sym),
        initial=str(START),
        quote=q,
        scenarios=fee_cases(s["rows"]),
        available=str(max(D(0), free)),
        reserved=str(reserved),
        floating=str(total) if full else None,
        equity=str(D(s["wallet"]) + total) if full else None,
        stats=stats(s["rows"]),
        asof=q["markTime"] if q else clock(),
    )


def handle(body):
    action = body.get("action", "view")
    with LOCK:
        s = upgrade(read_state())
        sym = body.get("symbol") or s["symbol"]
        validate(sym, "15m")
        if action != "view" and s["version"] != body.get("version"):
            raise SafeError("账本已变化，已阻止重复提交。请刷新后重试。")
        if action in ("reset", "replay"):
            s = initial(action == "replay")
            sym = s["symbol"]
            save(s)
    quotes = get_quotes(s, sym, action in ("long", "short", "close", "protect"))
    with LOCK:
        latest = upgrade(read_state())
        if latest["version"] != s["version"]:
            if action != "view":
                raise SafeError("账本已变化，操作未提交。请刷新。")
            s = latest
        if action not in ("view", "reset", "replay"):
            q = quotes.get(sym)
            if q and body.get("anchor"):
                reference = D(amount(body["anchor"], "参考价", True))
                if abs(D(q["mark"]) / reference - 1) > D("0.005"):
                    raise SafeError("标记价偏离建议超过 0.5%，请重新分析。")
            perform(s, body, sym, q)
            if (
                body.get("via") == "assistant"
                and s["journal"][-1]["event"] != "助手确认"
            ):
                s["journal"][-1]["event"] = "助手确认 · " + s["journal"][-1]["event"]
            s["symbol"] = sym
            save(s)
        return snapshot(s, sym, quotes)


def match_once():
    if not FILE.exists():
        return
    with LOCK:
        s = upgrade(read_state())
        symbols = {o["symbol"] for o in s["orders"]} | {
            k for k, v in s["positions"].items() if v.get("stop") or v.get("take")
        }
        if not symbols:
            return
        version = s["version"]
    quotes = get_quotes(s, next(iter(symbols)))
    with LOCK:
        if read_state()["version"] != version:
            return
        trigger(s, quotes)
        if s["version"] != version:
            save(s)


def run_matcher():
    while True:
        try:
            match_once()
        except (OSError, ValueError, SafeError, KeyError, ArithmeticError):
            pass
        time.sleep(1)


def summary(version, symbol=None):
    state = handle({"symbol": symbol})
    if version != state["version"]:
        raise SafeError("账本已更新，请重新分析。")
    out = state["stats"]
    out.pop("curve")
    out.update(
        {
            "模拟账户": True,
            "期初资金": state["initial"],
            "余额": state["wallet"],
            "模拟权益": state["equity"],
            "浮动盈亏": state["floating"],
            "当前仓位": state["pos"],
            "合约": state["symbol"],
            "所有模拟持仓": state["positions"],
            "委托数": len(state["orders"]),
            "可用资金": state["available"],
            "手续费对照": state["scenarios"],
            "说明": "虚拟成交，账户浮盈为所有持仓合计。单边费用 0.05%，不含资金费与强平。",
        }
    )
    return out
