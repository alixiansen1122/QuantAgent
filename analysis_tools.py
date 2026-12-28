"""Deterministic calculations. All account amounts stay decimal until the UI."""

from datetime import datetime
from decimal import Decimal as D

from market import CST


def fmt(n, digits=2):
    return f"{n:,.{digits}f}"


def money(n):
    return f"{n:.8f}".rstrip("0").rstrip(".")


def stamp(ms):
    return datetime.fromtimestamp(ms / 1000, CST).strftime("%m-%d %H:%M:%S")


def stats(rows):
    gross, high, draw, running = [D(0)] * 4
    costs = {}
    curve = []
    worst = None
    flips = 0
    for i, r in enumerate(rows):
        asset = r["commissionAsset"]
        fee, pnl = D(r["commission"]), D(r["realizedPnl"])
        costs[asset] = costs.get(asset, D(0)) + fee
        gross += pnl
        net = pnl - (fee if asset == "USDT" else D(0))
        running += net
        curve.append(str(running))
        high = max(high, running)
        draw = max(draw, high - running)
        if pnl > 0 and net < 0:
            flips += 1
        if net < 0 and (not worst or net < D(worst["net"])):
            worst = {
                "index": i + 1,
                "symbol": r["symbol"],
                "time": stamp(r["time"]),
                "net": str(net),
            }
    return {
        "count": len(rows),
        "gross": str(gross),
        "net": str(running),
        "draw": str(draw),
        "fees": {a: str(v) for a, v in costs.items()},
        "worst": worst,
        "flips": flips,
        "curve": curve,
    }


def quote(m):
    return {
        "合约": m["symbol"],
        "行情时间": stamp(m["ts"]),
        "最新价": m["price"],
        "24h变化%": m["pct"],
        "24h最高": m["high"],
        "24h最低": m["low"],
        "24h成交额": m["turnover"],
        "标记价": m["mark"],
        "最近资金费率%": str(D(m["funding"]) * 100),
    }


def trend(m):
    bars = [b for b in m["bars"] if b[6] < m["received"]]
    if len(bars) < 25:
        raise ValueError("缺少完整 K 线")
    closes = [D(b[4]) for b in bars]
    ma7, ma25 = (sum(closes[-n:]) / n for n in (7, 25))
    peak, dd = closes[0], D(0)
    for p in closes:
        peak = max(peak, p)
        dd = max(dd, (peak - p) / peak * 100)
    return {
        "周期": m["period"],
        "已收盘根数": len(bars),
        "首根收盘": stamp(bars[0][6]),
        "末根收盘": stamp(bars[-1][6]),
        "末收盘价": money(closes[-1]),
        "MA7": money(ma7),
        "MA25": money(ma25),
        "区间变化%": str(round((closes[-1] / closes[0] - 1) * 100, 3)),
        "收盘价最大回撤%": str(round(dd, 3)),
    }


def flow(m):
    tape = m["tape"]
    buy = sum((D(t[5]) for t in tape if t[4] == "BUY"), D(0))
    total = sum(D(t[5]) for t in tape)
    return {
        "成交笔数": len(tape),
        "开始时间": stamp(tape[-1][1]),
        "结束时间": stamp(tape[0][1]),
        "主动买入额": money(buy),
        "主动卖出额": money(total - buy),
        "买入额占比%": str(round(buy / total * 100, 2)) if total else None,
    }


def local_answer(name, f):
    if name == "market_quote":
        return (
            f"{f['合约']} 报 {money(D(f['最新价']))} USDT，24 小时涨跌 {D(f['24h变化%']):+.2f}%。"
            f"区间为 {money(D(f['24h最低']))} 至 {money(D(f['24h最高']))} USDT。"
            f"标记价 {money(D(f['标记价']))}，最近资金费率 {money(D(f['最近资金费率%']))}%。"
        )
    if name == "price_trend":
        gap = (
            "高于"
            if D(f["MA7"]) > D(f["MA25"])
            else "低于"
            if D(f["MA7"]) < D(f["MA25"])
            else "等于"
        )
        return (
            f"最近 {f['已收盘根数']} 根 {f['周期']} 已收盘 K 线，首尾收盘价变化 {D(f['区间变化%']):+.2f}%，"
            f"最大回撤 {f['收盘价最大回撤%']}%。短均线 MA7 {gap} MA25，分别为 {money(round(D(f['MA7']), 5))} 和 {money(round(D(f['MA25']), 5))}。"
        )
    if name == "trade_flow":
        ratio = f["买入额占比%"]
        if not ratio:
            return "成交总额为零，无法计算占比。"
        return (
            f"最近 {f['成交笔数']} 笔市场成交中，主动买入金额占 {ratio}%。"
            f"买入 {f['主动买入额']}，卖出 {f['主动卖出额']} USDT。这个窗口只反映近期成交，不代表全天。"
        )
    if f.get("模拟账户"):
        pos = f["当前仓位"]
        label = ("模拟多仓" if pos["dir"] == "long" else "模拟空头仓位") if pos else ""
        line = (
            f"{f['合约']} {label}，数量 {pos['qty']}，开仓价 {pos['entry']}。"
            if pos
            else "所选合约没有持仓。"
        )
        floating = f["浮动盈亏"]
        line += (
            "报价已过期，浮盈和权益暂停计算。"
            if floating is None
            else f"共 {len(f.get('所有模拟持仓', {}))} 个持仓，账户浮动盈亏 {money(D(floating))} USDT，模拟权益 {money(D(f['模拟权益']))} USDT。"
        )
        return (
            "模拟账户共 "
            + str(f["count"])
            + " 笔虚拟成交。"
            + line
            + f"\n已实现盈亏 {money(D(f['gross']))}，累计手续费 {money(D(f['fees'].get('USDT', 0)))}，扣费后损益 {money(D(f['net']))} USDT。未计资金费。"
        )
    if not f.get("count"):
        return "暂无个人成交可供复盘。请连接只读账户或导入成交 CSV，市场成交不会被当作你的交易。"
    worst = f.get("worst")
    other = "、".join(v + " " + k for k, v in f["fees"].items() if k != "USDT")
    return (
        f"所选 {f['count']} 笔成交，已实现盈亏 {f['gross']} USDT，USDT 手续费 {f['fees'].get('USDT', '0')}，"
        f"扣费后 {f['net']} USDT。累计损益最大回落 {f['draw']} USDT。"
        + (
            f"单笔成交亏损最大为 {worst['symbol']}（{worst['time']}），扣费后 {worst['net']} USDT。"
            if worst
            else "没有扣费后亏损的成交。"
        )
        + (f"另有 {other} 手续费未折算。" if other else "")
        + (f"其中 {f['flips']} 笔正收益成交扣费后转亏。" if f["flips"] else "")
        + "未计资金费与浮盈亏，成交明细不等同于完整开平仓。"
    )


DESCRIPTIONS = {
    "market_quote": "最新价格、24 小时涨跌、最高最低、标记价和资金费率",
    "price_trend": "指定周期已收盘 K 线、均线、区间涨跌和价格回撤",
    "trade_flow": "最近 100 笔公开市场成交的主动买卖金额及占比",
    "account_review": "用户个人成交的已实现盈亏、手续费、最差成交与累计损益回落",
}
FUNCS = {"market_quote": quote, "price_trend": trend, "trade_flow": flow}
