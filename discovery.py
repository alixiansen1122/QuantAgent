"""Bounded local experiments. Only a user can promote a report to a paper account."""

import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import designer
import engine
import research
import telemetry as log
import workspace
from market import SYMBOLS, SafeError

WORKERS = ThreadPoolExecutor(max_workers=2)
LOCK = threading.RLock()
ACTIVE = {}


class Stopped(Exception):
    pass


def selected(values, allowed):
    if (
        not isinstance(values, list)
        or not values
        or len(values) > len(allowed)
        or not all(isinstance(s, str) and s in allowed for s in values)
    ):
        raise SafeError("请至少选择一个有效的研究对象。")
    return list(dict.fromkeys(values))


def plan(body):
    q = str(body["text"]).strip()
    if not 1 <= len(q) <= 500:
        raise SafeError("请输入 1 到 500 字的研究目标。")
    raw = designer.normalize(q)
    pairs = designer.symbols(q)
    if re.search(r"全部合约|所有合约|全市场|六个合约|全部币种", q):
        pairs = list(SYMBOLS)
    if not pairs:
        pairs = selected(body.get("symbols"), SYMBOLS)
    tickers = re.findall(r"(?<![A-Z])([A-Z]{2,10})(?:/)?USDT(?![A-Z])", raw)
    if any(t + "USDT" not in SYMBOLS for t in tickers):
        raise SafeError("存在未支持的合约，当前仅能扫描六个内置合约。")
    cleaned = raw
    for sym in SYMBOLS:
        cleaned = re.sub(
            r"(?<![A-Z])" + sym[:-4] + r"(?:/?USDT)?(?![A-Z])", "", cleaned
        )
    base = engine.spec({**body["spec"], "symbol": pairs[0]})
    # An explicit list is a request to compare templates, not a composite order.
    tags = [k for k, v in designer.TAGS.items() if re.search(v, cleaned)]
    comparing = (
        len(tags) > 1
        and re.search("对比|比较|分别|各自", cleaned)
        and not re.search(designer.NEG, cleaned)
    )
    template = cleaned
    if comparing:
        for tag in designer.TAGS.values():
            template = re.sub(tag, "", template)
    with log.group(version="B"), log.span("研究规划", "plan") as event:
        draft = designer.draft(
            {
                "spec": base,
                "text": template.strip() or "研究",
                "config": body.get("config"),
            }
        )
        if body.get("config") and draft["mode"] == "本地规则":
            event["state"] = "降级"
    p = dict(draft["spec"], symbol=pairs[0])
    kinds = tags if comparing else list(engine.NAMES)
    if not comparing:
        kind, excluded = designer.indicators(cleaned)
        if (
            kind and body.get("targeted") is True and len(tags)==1
        ) or (
            kind
            and re.search("只|仅|单独|限定", cleaned)
            and re.search(
                r"(只|仅|单独|限定)(?:使用|用|研究|测试|回测|考虑)?\s*(?:MACD|RSI|布林|均线|通道|双均线|动量)",
                cleaned,
            )
        ):
            kinds = [kind]
        kinds = [
            k
            for k in kinds
            if k not in excluded
            and not (k == "combo" and excluded.intersection({"rsi", "macd", "volume"}))
        ]
    if p["regime"] == "adaptive":
        kinds = [k for k in kinds if k not in ("rsi", "boll")]
    chosen = selected(kinds, engine.NAMES)
    return {
        "symbols": pairs,
        "spec": p,
        "kinds": chosen,
        "mode": draft["mode"],
        "warnings": [m for m in draft["warnings"] if "保留当前模板" not in m],
        "changes": {k: [base[k], p[k]] for k in base if base[k] != p[k]},
    }


def check_plan(body):
    pairs = selected(body["symbols"], SYMBOLS)
    p = engine.spec({**body["spec"], "symbol": pairs[0]})
    if p["count"] * 0.3 < 30 or int(p["count"] * 0.7) <= p["slow"] + 15:
        raise SafeError("训练段过短，请增加样本或缩短慢窗口。")
    kinds = selected(body["kinds"], engine.NAMES)
    return {
        "symbols": pairs,
        "spec": p,
        "kinds": kinds,
        "news": body.get("news") is True,
    }


CASES = [
    ("只做多，不做空", {"side": "long"}),
    ("不要做多，只做空", {"side": "short"}),
    ("不要止损，只设止盈5%", {"stop": 0, "take": 5}),
    ("只用MACD，不考虑RSI和成交量", {"kind": "macd"}),
    ("仓位从30%改到10%", {"size": 10}),
    (
        "BTC 15分钟，双向，快线12慢线26",
        {"symbol": "BTCUSDT", "period": "15m", "side": "both", "fast": 12, "slow": 26},
    ),
    (
        "ETH 最近7天，1小时，滑点3bp",
        {"symbol": "ETHUSDT", "period": "1h", "count": 168, "slip": 3},
    ),
    ("关闭止盈，止损2%", {"take": 0, "stop": 2}),
    ("手续费0.04%，最大回撤8%", {"fee": 4, "maxDD": 8}),
    (
        "SOL 5分钟 RSI 仓位15%",
        {"symbol": "SOLUSDT", "period": "5m", "kind": "rsi", "size": 15},
    ),
    ("只做多，同时只做空", None),
    ("仓位10%，仓位50%", None),
    ("不做多也不做空", None),
    ("仓位101%", None),
]


def check_cancel(key):
    if ACTIVE[key]["stop"].is_set():
        raise Stopped()


def update(key, **data):
    with LOCK:
        item = ACTIVE[key]["data"]
        item.update(data)
        item["updated"] = log.ms()
        log.persist(item)


def stage(key, title, tool, fn, *args, retry=False):
    check_cancel(key)
    row = {"title": title, "tool": tool, "start": log.ms(), "state": "运行中", "ms": 0}
    with LOCK:
        ACTIVE[key]["data"]["steps"].append(row)
        update(key, message=title)
    try:
        for attempt in range(2 if retry else 1):
            try:
                with log.span(title, tool):
                    result = fn(*args)
                check_cancel(key)
                row["state"] = "重试成功" if attempt else "完成"
                return result
            except (SafeError, TimeoutError, OSError) as exc:
                if not retry or attempt:
                    raise
                row["retryCause"] = str(exc)[:100] if isinstance(exc,SafeError) else "行情读取超时"
                row["state"] = "重试中"
                update(key)
                time.sleep(0.3)
                check_cancel(key)
    except Stopped:
        row["state"] = "已取消"
        raise
    except (
        SafeError,
        ValueError,
        KeyError,
        TimeoutError,
        TypeError,
        ArithmeticError,
        OSError,
    ):
        row["state"] = "失败"
        raise
    finally:
        row["ms"] = log.ms() - row["start"]
        update(key)


def evaluate(key, config):
    base = dict(engine.DEFAULT, period="1h", size=30, stop=3, take=6, side="both")
    records = []

    def test(i, rule, q, expect):
        out = None
        invalid = False
        unavailable = False
        try:
            if rule == "local":
                out = designer.draft({"spec": base, "text": q})["spec"]
            else:
                with log.group(key, rule):
                    out = designer.model_fields(config, base, q, rule)
        except (
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            SafeError,
            OverflowError,
        ) as exc:
            if rule != "local" and isinstance(exc, SafeError):
                unavailable = True
            else:
                invalid = True
        wanted = {**base, **(expect or {})}
        match = (
            (out == wanted if expect is not None else out is None)
            and not unavailable
            and not (rule != "local" and invalid)
        )
        observed = (
            {k: out[k] for k in out if k in (expect or {}) or out[k] != base[k]}
            if out
            else None
        )
        records.append(
            {
                "index": i + 1,
                "method": rule,
                "question": q,
                "wanted": expect,
                "actual": observed,
                "match": match,
                "unavailable": unavailable,
                "invalid": invalid and rule != "local",
            }
        )
        update(key, evaluation=records)
        return unavailable

    for i, (q, expect) in enumerate(CASES):
        stage(
            key,
            "本地规则 · 用例 " + str(i + 1),
            "intent_eval",
            test,
            i,
            "local",
            q,
            expect,
        )
    if config:
        for i in (0, 2, 3, 4):
            for rule in ("A", "B"):
                q, expect = CASES[i]
                failed = stage(
                    key,
                    "提示词 " + rule + " · 用例 " + str(i + 1),
                    "prompt_eval",
                    test,
                    i,
                    rule,
                    q,
                    expect,
                )
                if failed:
                    return "模型连接失败，已停止后续请求，保留已完成结果。"
    return "评测完成。仅统计固定测试集，不代表真实交易能力。"


def compact(r):
    return {
        k: r[k]
        for k in (
            "kind",
            "fast",
            "slow",
            "start",
            "end",
            "net",
            "matched",
            "baseline",
            "cash",
            "draw",
            "hit",
            "total",
            "fees",
            "reason",
            "riskState",
            "signal",
            "rawSignal",
            "fee",
            "slip",
            "sharpe",
        )
    }


def screen(key, rows, p, kinds, split):
    # Only training data is passed into both rounds, including window selection.
    training = rows[:split]
    warmup = min(split - 10, max(p["slow"], min(120, round(p["slow"] * 1.3))))
    tested = []

    def trial(cfg, phase):
        check_cancel(key)
        r = compact(engine.simulate(training, cfg, warmup))
        score = r["net"] - r["matched"] - 0.5 * r["draw"]
        r.update(score=round(score, 4), phase=phase)
        r["note"] = r["reason"] or (
            "往返不足 3 次"
            if r["total"] < 3
            else "未超过等仓位基准"
            if r["net"] <= r["matched"]
            else "回撤抵消超额"
            if score <= 0
            else "训练达标"
        )
        tested.append(r)

    def rank(r):
        return (not bool(r["reason"]), r["total"] >= 3, r["total"] > 0, r["score"])

    for k in kinds:
        trial(dict(p, kind=k), 1)
    best = sorted(tested, key=rank, reverse=True)[:2]
    for candidate in best:
        # No holdout feedback. If trades were scarce try a shorter horizon first.
        factors = (0.6, 0.8, 1.1) if candidate["total"] < 3 else (0.8, 1.15, 1.3)
        for scale in factors:
            f = max(2, min(119, round(p["fast"] * scale)))
            s = max(f + 1, min(warmup, round(p["slow"] * scale)))
            if s > warmup or any(
                x["kind"] == candidate["kind"] and (x["fast"], x["slow"]) == (f, s)
                for x in tested
            ):
                continue
            trial(dict(p, kind=candidate["kind"], fast=f, slow=s), 2)
    return sorted(tested, key=rank, reverse=True)


def validate(rows, p, split):
    val = compact(engine.simulate(rows, p, split))
    stress = compact(
        engine.simulate(
            rows,
            dict(p, fee=min(100, p["fee"] * 2), slip=min(100, p["slip"] * 2 + 1)),
            split,
        )
    )
    full = compact(engine.simulate(rows, p))
    return val, stress, full


def news_note(sym):
    out = research.news(sym)
    events = [t for t in out["items"] if t["tag"] == "标的"]
    return {
        "count": len(events),
        "titles": [t["title"] for t in events[:2]],
        "time": out["asof"],
    }


def experiment(key, params):
    results = []
    for sym in params["symbols"]:
        check_cancel(key)
        p = dict(params["spec"], symbol=sym)
        try:
            try:
                rows = stage(key,sym + " · 读取连续已收盘行情","klines",
                             research.bars,sym,p["period"],p["count"],retry=True)
            except SafeError as exc:
                # Never change the requested window silently. Only the opt-in
                # workflow permits a single retry with a shorter history.
                if not params.get("repair") or not re.search("样本|历史行情|缺口",str(exc)):
                    raise
                hint = re.search(r"仅有\s*(\d+)\s*根",str(exc))
                count=min(p["count"]-1, int(hint[1]) if hint else p["count"]//2)
                if count<max(120,(p["slow"]+16)*10//7+1):
                    raise
                rows=stage(key,f"{sym} · 样本不足，从 {p['count']} 缩至 {count} 根重试",
                           "repair",research.bars,sym,p["period"],count)
                p=dict(p,count=count)
            split = int(0.7 * len(rows))
            regime = stage(
                key, sym + " · 识别行情状态", "efficiency", engine.regimes, rows
            )
            trained = stage(
                key,
                sym + " · 初筛与两轮选参",
                "train",
                screen,
                key,
                rows,
                p,
                params["kinds"],
                split,
            )
            candidate = trained[0]
            choice = dict(p, **{k: candidate[k] for k in ("kind", "fast", "slow")})
            val, stress, full = stage(
                key,
                sym + " · 留出验证与成本压力",
                "holdout",
                validate,
                rows,
                choice,
                split,
            )
            reasons = []
            if candidate["note"] != "训练达标":
                reasons.append("训练期" + candidate["note"])
            if val["total"] < 3:
                reasons.append("验证期不足 3 笔往返")
            if val["net"] <= max(0, val["matched"]):
                reasons.append("验证期未同时超过等仓位与现金")
            if stress["net"] <= 0:
                reasons.append("提高成本后未盈利")
            for part, t in [("验证期", val), ("压力测试", stress), ("完整回测", full)]:
                if t["reason"]:
                    reasons.append(part + t["reason"])
            if not p["maxDD"] or not p["dayLoss"]:
                reasons.append("风控上限未开启")
            r = {
                "symbol": sym,
                "spec": choice,
                "regime": regime[-1],
                "trendRatio": round(
                    100 * regime.count("trend") / max(1, len(regime) - 20), 1
                ),
                "rank": trained,
                "validation": val,
                "stress": stress,
                "full": full,
                "reasons": reasons,
                "eligible": not reasons,
            }
            if params["news"]:
                try:
                    r["news"] = stage(
                        key, sym + " · 近期新闻附注", "rss", news_note, sym
                    )
                except (SafeError, ValueError, TimeoutError, OSError):
                    r["news"] = {"unavailable": True}
        except (
            SafeError,
            TimeoutError,
            OSError,
            ValueError,
            KeyError,
            TypeError,
            ArithmeticError,
            IndexError,
        ) as exc:
            r = {
                "symbol": sym,
                "eligible": False,
                "reasons": [
                    str(exc)
                    if isinstance(exc, SafeError)
                    else "行情或计算失败，未产生结论。"
                ],
            }
        results.append(r)
        update(
            key, results=results, passed=sum(int(item["eligible"]) for item in results)
        )
    valid = sum("validation" in item for item in results)
    if not valid:
        raise SafeError("全部合约都缺少有效结果，已保留逐项错误。")
    passed = sum(int(item["eligible"]) for item in results)
    return f"{valid} 个合约完成验证，{passed} 个通过。" + (
        "通过项可载入复核，未创建账户。"
        if passed
        else "本次无合格策略，不生成部署建议。"
    )


def work(key, cfg):
    status = "完成"
    with log.group(key):
        try:
            check_cancel(key)
            update(key, status="运行中")
            item = ACTIVE[key]["data"]
            if item["kind"] == "eval":
                msg = evaluate(key, cfg)
            else:
                msg = experiment(key, item["plan"])
            check_cancel(key)
        except Stopped:
            status = "已取消"
            msg = "已停止后续工作，保留已完成记录。"
        except SafeError as e:
            status = "失败"
            msg = str(e)
        except Exception as e:  # noqa: BLE001 - never leak secrets in error traces.
            status = "失败"
            msg = "任务发生异常，未生成建议。" + type(e).__name__
        finally:
            with LOCK:
                try:
                    update(key, status=status, message=msg, finished=log.ms())
                finally:
                    ACTIVE.pop(key, None)


def start(body):
    kind = body.get("kind", "experiment")
    if kind not in ("experiment", "eval"):
        raise SafeError("未知任务类型。")
    cfg = body.get("config") if kind == "eval" and body.get("compare") is True else None
    params = check_plan(body["plan"]) if kind == "experiment" else None
    if params and body.get("repair") is True:
        params["repair"]=True
    key = uuid.uuid4().hex
    with LOCK:
        if len(ACTIVE) >= 2:
            raise SafeError("已有两个任务在运行，请稍后重试。")
        if kind == "experiment":
            workspace.reserve_report()
        t = log.ms()
        item = {
            "id": key,
            "kind": kind,
            "plan": params,
            "status": "排队中",
            "started": t,
            "updated": t,
            "message": "正在准备",
            "results": [],
            "evaluation": [],
            "steps": [],
            "passed": 0,
        }
        log.persist(item)
        ACTIVE[key] = {"stop": threading.Event(), "data": item}
        WORKERS.submit(work, key, cfg)
        return deepcopy(item)


def get(body):
    key = body["id"]
    with LOCK:
        if key in ACTIVE:
            if body.get("cancel") is True:
                ACTIVE[key]["stop"].set()
                update(key, status="正在取消")
            return deepcopy(ACTIVE[key]["data"])
    item = log.load(key)
    if not item:
        raise SafeError("未找到该任务。")
    return item
