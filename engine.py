"""Closed-candle strategies and accounting shared between replay and forward simulation."""

import math
from statistics import mean, pstdev

from market import SafeError, validate

NAMES = {
    "ma": "双均线趋势",
    "breakout": "通道突破",
    "macd": "MACD 趋势",
    "rsi": "RSI 回归",
    "boll": "布林带回归",
    "combo": "MACD + RSI + 量能",
    "factor": "动量因子回归",
}
DEFAULT = {
    "symbol": "BTCUSDT",
    "period": "15m",
    "kind": "ma",
    "fast": 7,
    "slow": 25,
    "count": 300,
    "fee": 5,
    "slip": 2,
    "size": 100,
    "stop": 0,
    "take": 0,
    "maxDD": 0,
    "dayLoss": 0,
    "side": "long",
    "regime": "any",
}
START = 10000.0
STEPS = {
    "1m": 60000,
    "5m": 300000,
    "15m": 900000,
    "1h": 3600000,
    "4h": 14400000,
    "1d": 86400000,
}


def spec(raw, deploy=False):
    if not isinstance(raw, dict):
        raise SafeError("策略格式无效。")
    p = {k: raw.get(k, v) for k, v in DEFAULT.items()}
    validate(p["symbol"], p["period"])
    if p["regime"] not in ("any", "trend", "range", "adaptive"):
        raise SafeError("不支持该环境过滤。")
    if p["kind"] not in NAMES or p["side"] not in ("long", "short", "both"):
        raise SafeError("未知策略类型或方向。")
    for k in (
        "fast",
        "slow",
        "count",
        "fee",
        "slip",
        "size",
        "stop",
        "take",
        "maxDD",
        "dayLoss",
    ):
        if isinstance(p[k], bool) or p[k] is None:
            raise SafeError("策略参数缺失或格式不正确。")
        n = float(p[k])
        if (
            not math.isfinite(n)
            or n < 0
            or (k not in ("count", "fast", "slow") and n > 100)
        ):
            raise SafeError("百分比及成本参数应在 0 到 100 之间。")
        if k in ("fast", "slow", "count") and not n.is_integer():
            raise SafeError("窗口和样本数量必须为整数。")
        p[k] = int(n) if n.is_integer() else n
    if (
        not 2 <= p["fast"] < p["slow"] <= 120
        or not 120 <= p["count"] <= 10000
        or p["slow"] + 6 >= p["count"]
    ):
        raise SafeError(
            "要求 2 ≤ 短窗口 < 长窗口 ≤ 120，样本数为 120 至 10000 且需留出预热期。"
        )
    if p["size"] < 1:
        raise SafeError("仓位需在 1% 至 100% 之间。")
    if deploy and (not p["dayLoss"] or not p["maxDD"]):
        raise SafeError("自动模拟前需设置最大回撤与单日亏损上限。")
    return p


def side(p, value):
    return (
        0
        if (value == 1 and p["side"] == "short")
        or (value == -1 and p["side"] == "long")
        else value
    )


def regimes(rows):
    # Twenty closed returns. No future data or fitted thresholds.
    prices = [float(b[4]) for b in rows]
    flags = []
    for i in range(len(prices)):
        if i < 20:
            flags.append("pending")
            continue
        distance = sum(abs(prices[j] - prices[j - 1]) for j in range(i - 19, i + 1))
        ratio = abs(prices[i] - prices[i - 20]) / distance if distance else 0
        flags.append("trend" if ratio >= 0.35 else "range")
    return flags


def targets(rows, p):
    mode = p.get("regime", "any")
    if mode == "any":
        return signals(rows, p)
    flags = regimes(rows)
    trend = signals(rows, p)
    reverse = signals(rows, dict(p, kind="rsi")) if mode == "adaptive" else None
    return [
        trend[i]
        if (flag == mode or (mode == "adaptive" and flag == "trend"))
        else reverse[i]
        if reverse and flag == "range"
        else 0
        for i, flag in enumerate(flags)
    ]


def signals(rows, p):
    """Index i contains desired position after close i. No reads beyond i."""
    f, s, k = p["fast"], p["slow"], p["kind"]
    c = [float(b[4]) for b in rows]
    v = [float(b[5]) for b in rows]
    if any(not math.isfinite(x) or x <= 0 for x in c):
        raise SafeError("价格数据异常。")
    out = [0] * len(c)
    ema1 = ema2 = c[0]
    dea = 0.0
    signal = 0
    for i, x in enumerate(c):
        ema1 += (x - ema1) * 2 / (f + 1)
        ema2 += (x - ema2) * 2 / (s + 1)
        diff = ema1 - ema2
        dea += (diff - dea) * 0.2
        if i < s - 1:
            continue
        w = c[i + 1 - s : i + 1]
        mid = sum(w) / s
        if k == "ma":
            d = sum(w[-f:]) / f - mid
            signal = 1 if d > 0 else -1 if d < 0 else 0
        elif k == "breakout":
            if x > max(w[:-1]):
                signal = 1
            elif x < min(w[:-1]):
                signal = -1
            elif (signal == 1 and x < min(w[-f:-1])) or (
                signal == -1 and x > max(w[-f:-1])
            ):
                signal = 0
        elif k == "boll":
            std = math.sqrt(sum((a - mid) ** 2 for a in w) / s)
            # Fast moving average confirms a return towards the centre.
            recent = sum(w[-f:]) / f
            if x < mid - 2 * std:
                signal = 1
            elif x > mid + 2 * std:
                signal = -1
            elif (signal == 1 and x >= recent) or (signal == -1 and x <= recent):
                signal = 0
        elif k == "macd":
            signal = 1 if diff > dea else -1 if diff < dea else 0
        elif k == "factor":
            # Rolling least squares. Last label is return from i-1 to i.
            if i >= s - 1 + f:
                history = range(i - s + 1, i)
                xs = [c[j] / c[j - f] - 1 for j in history]
                ys = [c[j + 1] / c[j] - 1 for j in history]
                a, b = sum(xs) / len(xs), sum(ys) / len(ys)
                variance = sum((t - a) ** 2 for t in xs)
                beta = (
                    sum((t - a) * (y - b) for t, y in zip(xs, ys)) / variance
                    if variance > 1e-15
                    else 0
                )
                model = b + beta * (x / c[i - f] - 1 - a)
                cost = 2 * (p["fee"] + p["slip"]) / 10000
                signal = 1 if model > cost else -1 if model < -cost else 0
        else:
            changes = [c[j] - c[j - 1] for j in range(i - f + 1, i + 1)]
            total = sum(abs(a) for a in changes)
            rsi = 100 * sum(max(a, 0) for a in changes) / total if total else 50
            if k == "rsi":
                if rsi < 30 and x < mid:
                    signal = 1
                elif rsi > 70 and x > mid:
                    signal = -1
                elif (signal == 1 and rsi >= 50) or (signal == -1 and rsi <= 50):
                    signal = 0
            else:
                strong = v[i] > sum(v[i + 1 - s : i]) / (s - 1)
                if diff > dea and 50 <= rsi < 75 and strong:
                    signal = 1
                elif diff < dea and 25 < rsi <= 50 and strong:
                    signal = -1
                elif signal * (diff - dea) <= 0:
                    signal = 0
        out[i] = side(p, signal)
    return out


def account():
    return {
        "wallet": START,
        "qty": 0.0,
        "entry": 0.0,
        "entered": 0,
        "entryFee": 0.0,
        "peak": START,
        "day": None,
        "dayOpen": START,
        "dd": 0.0,
        "fees": 0.0,
        "wins": 0,
        "total": 0,
        "halt": "",
        "blocked": 0,
    }


def equity(a, price):
    return a["wallet"] + a["qty"] * (price - a["entry"])


def direction(a):
    return 1 if a["qty"] > 0 else -1 if a["qty"] < 0 else 0


def observe(a, p, price, ts):
    value = equity(a, price)
    day = (ts + 28800000) // 86400000
    if a["day"] != day:
        a.update(day=day, dayOpen=value)
    a["peak"] = max(a["peak"], value)
    dd = 100 * (1 - value / a["peak"])
    a["dd"] = max(a["dd"], dd)
    if not a["halt"]:
        if value <= 0:
            a["halt"] = "权益耗尽"
        elif p["maxDD"] and dd >= p["maxDD"]:
            a["halt"] = "最大回撤熔断"
        elif p["dayLoss"] and value <= a["dayOpen"] * (1 - p["dayLoss"] / 100):
            a["halt"] = "单日亏损熔断"
    return value


def protective(a, p, low, high, op):
    d = direction(a)
    if not d:
        return None
    stop = a["entry"] * (1 - d * p["stop"] / 100)
    take = a["entry"] * (1 + d * p["take"] / 100)
    # Stop first if the intrabar order is unknown. Gaps fill at opening price.
    if p["stop"] and (low <= stop if d > 0 else high >= stop):
        return "止损", min(op, stop) if d > 0 else max(op, stop)
    if p["take"] and (high >= take if d > 0 else low <= take):
        return "止盈", max(op, take) if d > 0 else min(op, take)
    return None


def transact(a, p, target, price, ts, reason, depth=None):
    """Move one step (close or enter). Timestamp and liquidity come from the caller."""
    d = direction(a)
    if d == target or (not d and a["halt"]):
        return None
    closing = bool(d)
    order = -d if closing else target
    rate = p["fee"] / 10000
    px = price * (1 + order * p["slip"] / 10000)
    if not math.isfinite(px) or px <= 0:
        raise SafeError("成交价格无效。")
    qty = (
        abs(a["qty"]) if closing else a["wallet"] * p["size"] / 100 / (px * (1 + rate))
    )
    if qty <= 0 or (depth is not None and qty > depth):
        raise SafeError("盘口深度不足，等待下一次有效报价。")
    fee = px * qty * rate
    a["fees"] += fee
    if closing:
        gross = (px - a["entry"]) * a["qty"]
        net = gross - fee - a["entryFee"]
        capital = a["entry"] * qty + a["entryFee"]
        info = {
            "entry": a["entered"],
            "exit": ts,
            "buy": a["entry"],
            "sell": px,
            "side": d,
            "qty": qty,
            "net": round(net, 6),
            "pct": round(net / capital * 100, 4),
            "reason": reason,
            "fee": fee + a["entryFee"],
        }
        a.update(
            qty=0.0,
            entry=0.0,
            wallet=a["wallet"] + gross - fee,
            entryFee=0.0,
            entered=0,
        )
        a["total"] += 1
        a["wins"] += int(net > 0)
        if reason in ("止损", "止盈"):
            a["blocked"] = d
    else:
        a.update(
            qty=qty * target,
            entry=px,
            entered=ts,
            entryFee=fee,
            wallet=a["wallet"] - fee,
        )
        info = {
            "entry": ts,
            "exit": None,
            "buy": px,
            "sell": None,
            "side": target,
            "qty": qty,
            "fee": fee,
            "net": None,
            "reason": reason,
        }
    return info


def label(value):
    return {1: "持有多头", -1: "持有空头", 0: "空仓观察"}[value]


def simulate(rows, p, first=None, end=None):
    end = end or len(rows)
    first = first or p["slow"]
    if (
        not 2 <= p["fast"] < p["slow"] <= 120
        or first < p["slow"]
        or first >= end
        or p["kind"] not in NAMES
        or not (0 <= p["fee"] <= 100 and 0 <= p["slip"] <= 100)
    ):
        raise SafeError("策略参数或区间无效。")
    signals = targets(rows[:end], p)
    a = account()
    trades = []
    curve = []
    r = p["fee"] / 10000
    sl = p["slip"] / 10000
    hold = START / (float(rows[first][1]) * (1 + sl) * (1 + r))

    def move(to, price, ts, why):
        t = transact(a, p, to, price, ts, why)
        if t and t["exit"] is not None:
            trades.append(t)

    prev = START
    returns = []
    for i in range(first, end):
        row = rows[i]
        ts, op, hi, lo, cl, _, ct = row[:7]
        op, hi, lo, cl = map(float, (op, hi, lo, cl))
        if not 0 < lo <= min(op, cl) <= max(op, cl) <= hi or not math.isfinite(hi):
            raise SafeError("K 线价格异常。")
        desired = signals[i - 1]
        observe(a, p, op, ts)
        if desired != a["blocked"]:
            a["blocked"] = 0
        gap = protective(a, p, op, op, op)
        if direction(a) and (gap or a["halt"] or direction(a) != desired):
            move(0, op, ts, a["halt"] or (gap[0] if gap else "信号退出"))
        observe(a, p, op, ts)
        if desired and not a["qty"] and not a["blocked"] and not a["halt"]:
            move(desired, op, ts, "信号入场")
        hit = protective(a, p, lo, hi, op)
        if hit:
            move(0, hit[1], ct, hit[0])
        observe(a, p, cl, ct)
        final = i == end - 1
        if a["qty"] and (final or a["halt"]):
            move(0, cl, ct, a["halt"] or "期末结算")
        value = observe(a, p, cl, ct)
        baseline = hold * cl * ((1 - sl) * (1 - r) if final else 1)
        matched = START + (baseline - START) * p["size"] / 100
        curve.append(
            [ct, round(value, 4), round(baseline, 4), round(matched, 4), START]
        )
        returns.append(value / prev - 1 if prev > 0 else 0)
        prev = value
    wins = sum(max(t["net"], 0) for t in trades)
    losses = sum(max(-t["net"], 0) for t in trades)
    run = worst = 0
    for t in trades:
        run = run + 1 if t["net"] < 0 else 0
        worst = max(run, worst)
    vol = pstdev(returns)
    downside = math.sqrt(sum(min(x, 0) ** 2 for x in returns) / len(returns))
    avg = mean(returns)
    factor = math.sqrt(365 * 86400000 / STEPS[p["period"]])

    def ratio(div):
        return (
            round(avg / div * factor, 2)
            if div > 1e-12
            and len(returns) >= 30
            and end - first >= 86400000 * 7 / STEPS[p["period"]]
            else None
        )

    return {
        **p,
        "start": rows[first][0],
        "end": rows[end - 1][6],
        "net": round((prev / START - 1) * 100, 4),
        "baseline": round((curve[-1][2] / START - 1) * 100, 4),
        "draw": round(a["dd"], 4),
        "hit": round(100 * a["wins"] / len(trades), 2) if trades else None,
        "total": len(trades),
        "fees": round(a["fees"], 4),
        "curve": curve,
        "trades": trades,
        "rawSignal": label(signals[-1]),
        "signal": label(0 if a["halt"] or a["blocked"] == signals[-1] else signals[-1]),
        "riskState": a["halt"]
        or (
            "保护退出后等待方向变化"
            if a["blocked"] and a["blocked"] == signals[-1]
            else "未阻断"
        ),
        "matched": round((curve[-1][3] / START - 1) * 100, 4),
        "cash": 0,
        "reason": a["halt"],
        "sharpe": ratio(vol),
        "sortino": ratio(downside),
        "profitFactor": round(wins / losses, 3) if losses else None,
        "lossStreak": worst,
        "warmup": first,
    }


def brief(out):
    return {k: v for k, v in out.items() if k not in ("curve", "trades")}


def optimize(rows, p):
    """Choose a window pair on earlier bars only. Open the holdout just once."""
    split = int(len(rows) * 0.7)

    def window(n, bound):
        return sorted({max(2, min(bound, round(n * z))) for z in (0.7, 1, 1.3)})

    pairs = [
        (f, s)
        for f in window(p["fast"], 119)
        for s in window(p["slow"], 120)
        if f < s and s + 15 < split
    ]
    if len(pairs) < 2 or (p["fast"], p["slow"]) not in pairs:
        raise SafeError("样本不足，建议增大样本数或缩短窗口。")
    start = max(s for f, s in pairs)
    ranked = []
    for f, s in pairs:
        cfg = dict(p, fast=f, slow=s)
        r = brief(simulate(rows, cfg, start, split))
        r["score"] = round(r["net"] - 0.5 * r["draw"], 4)
        ranked.append(r)
    ranked.sort(
        key=lambda x: (x["total"] >= 3, x["total"] > 0, x["score"]), reverse=True
    )
    winner = ranked[0]
    best = dict(p, fast=winner["fast"], slow=winner["slow"])
    return {
        "ranked": ranked,
        "split": rows[split][0],
        "choice": best,
        "validation": brief(simulate(rows, best, split)),
        "control": brief(simulate(rows, p, split)),
    }
