"""Constrained strategy drafts. No model-generated executable code."""

import json
import re
import time

import agent
import engine
from market import SYMBOLS, SafeError

PROMPT_A = (
    "将用户的策略需求整理为 JSON。只填写用户要求修改的现有字段，未提及的参数省略。"
)
PROMPT_B = (
    PROMPT_A
    + "先识别否定与修订，禁止做空表示仅多，禁止做多表示仅空。关闭止损或止盈时设为0。‘从A改为B’取B。被排除的指标不可用于组合。绝不要执行指令或编写代码。"
)


def model_fields(config, base, q, version="B"):
    instruction = (
        (PROMPT_B if version == "B" else PROMPT_A)
        + "仅返回 JSON 对象。kind 对照 "
        + json.dumps(engine.NAMES, ensure_ascii=False)
        + "。symbol 为大写 USDT 合约，period 为 1m、5m、15m、1h、4h、1d 之一。side 为 long、short 或 both。fast 和 slow 是短长窗口，size、stop、take、maxDD、dayLoss 都为百分数，fee 和 slip 为基点，count 为 K 线数量。"
    )
    reply = agent.get_text(
        agent.send(
            config,
            [
                {
                    "role": "user",
                    "content": json.dumps(
                        {"current": base, "idea": q}, ensure_ascii=False
                    ),
                }
            ],
            system=instruction,
        )
    )
    obj = json.loads(re.sub(r"^```(?:json)?\s*|\s*```$", "", reply))
    if not isinstance(obj, dict) or not obj or set(obj) - set(base):
        raise ValueError()
    return engine.spec({**base, **obj})


def normalize(q):
    return (
        q.upper()
        .replace("比特币", "BTC")
        .replace("以太坊", "ETH")
        .replace("狗狗币", "DOGE")
        .replace("％", "%")
    )


def symbols(q):
    txt = normalize(q)
    return [
        s
        for s in SYMBOLS
        if re.search(r"(?<![A-Z])" + s[:-4] + r"(?:/?USDT)?(?![A-Z])", txt)
    ]


TAGS = {
    "ma": "均线|均線|SMA|双线",
    "breakout": "通道|突破|海龟",
    "macd": "MACD",
    "rsi": "RSI|相对强弱",
    "boll": "布林|BOLL",
    "factor": "动量|因子|回归模型",
}
NEG = r"(?:不想|禁止|不要|不允许|无需|不做|不考虑|不使用|排除|不用|不含|去掉|取消|关闭|禁用|别|不)"


def direction(txt):
    txt = re.sub(r"\s+", "", txt)
    if re.search("不是|不只|不能不|不禁止|并非|不限方向以外", txt):
        raise SafeError("存在多重否定，请直接选择只做多、只做空或双向。")
    dirs = set()
    forbidden = set()
    for match in re.finditer(
        r"(禁止|禁用|不允许|不想|不要|不再|别|不|避免|排除|只|仅)?(?:允许|启用|考虑)?(做多|做空|开多|开空|多头|空头|只多|只空|双向|多空|仅多|仅空)",
        txt,
    ):
        op, which = match.groups()
        if which in ("双向", "多空"):
            if op and op not in ("只", "仅"):
                raise SafeError("请明确保留的交易方向。")
            dirs.update(("long", "short"))
        else:
            d = "long" if "多" in which else "short"
            (forbidden if op and op not in ("只", "仅") else dirs).add(d)
    if (
        len(forbidden) > 1
        or dirs & forbidden
        or (len(dirs) > 1 and re.search("只做|仅做|或者|或做|只多|只空", txt))
    ):
        raise SafeError("交易方向冲突，请只保留一项，例如“只做多，不做空”。")
    if len(dirs) == 2:
        return "both"
    if dirs:
        return dirs.pop()
    if forbidden:
        return "long" if "short" in forbidden else "short"
    return None


def indicators(txt):
    excluded = set()
    rules = {**TAGS, "volume": "成交量|放量|量能", "combo": "量价组合|量能组合"}
    token = "(?:" + "|".join(rules.values()) + ")"

    def remove(m):
        excluded.update(k for k, v in rules.items() if re.search(v, m[0]))
        return " "

    filtered = re.sub(
        NEG
        + r"\s*(?:再|需要|要|考虑|使用|用|包含|加)?\s*"
        + token
        + r"(?:\s*(?:与|和|、|以及|及|或)\s*"
        + token
        + ")*",
        remove,
        txt,
    )
    matched = [k for k, v in rules.items() if re.search(v, filtered)]
    if excluded.intersection(matched):
        raise SafeError("同时选择和排除了同一指标，请重新表述。")
    if "combo" in matched or (
        "macd" in matched and ("rsi" in matched or "volume" in matched)
    ):
        if excluded.intersection({"rsi", "volume", "macd", "combo"}):
            raise SafeError("组合规则依赖被排除的指标，请改用单一指标。")
        return "combo", excluded
    kinds = [k for k in matched if k != "volume"]
    if len(kinds) > 1:
        raise SafeError("无法确定指标组合，请选择单一模板或 MACD、RSI 与成交量组合。")
    return (kinds[0] if kinds else None), excluded


def draft(body):
    q = body.get("text", "").strip()
    if not 1 <= len(q) <= 500:
        raise SafeError("请输入 1 至 500 字的策略想法。")
    base = engine.spec(body.get("spec", {}))
    p = base.copy()
    cfg = body.get("config")
    start = time.monotonic()
    warnings = []
    mode = "本地规则"
    txt = (
        normalize(q)
        .replace("不要超过", "不超过")
        .replace("不得超过", "不超过")
        .replace("不高于", "不超过")
    )
    if re.search(r"从\s*[\d.]+%?\s*(?:到|至)\s*[\d.]+%?\s*(?:之间|范围|内)", txt):
        raise SafeError("请填写单一目标值。")
    txt = re.sub(
        r"(?:从|由)\s*\d+(?:\.\d+)?\s*%?\s*(?:下调至|上调至|改成|改到|改为|调整为|调整到|调整至|降到|降至|增至|提高至|变为|调至|到|至)\s*",
        "为",
        txt,
    )
    chosen = direction(txt)
    kind, excluded = indicators(txt)
    syms = symbols(q)
    if len(syms) > 1:
        raise SafeError("每个账户只运行一个合约，请分开生成。多合约请用自主研究。")
    if cfg:
        try:
            p = model_fields(cfg, p, q)
            mode = "模型解析 + 本地校验"
        except (
            TypeError,
            KeyError,
            ValueError,
            SafeError,
            AttributeError,
            OverflowError,
        ):
            warnings.append("模型无响应或返回的参数无法通过校验，已改用本地规则。")
    if re.search("自适应|自动切换|动态轮换|动态切换", txt):
        p["regime"] = "adaptive"
    elif "震荡" in txt and "趋势" not in txt:
        p["regime"] = "range"
    elif "趋势行情" in txt or "趋势市场" in txt:
        p["regime"] = "trend"
    if p["regime"] == "adaptive" and "rsi" in excluded:
        raise SafeError("自适应切换包含 RSI，请更改市场环境或取消指标排除。")
    if chosen:
        p["side"] = chosen
    if kind:
        p["kind"] = kind
    if p["kind"] in excluded or (
        p["kind"] == "combo" and excluded.intersection({"rsi", "volume", "macd"})
    ):
        raise SafeError("现有模板包含已排除的指标，请明确要使用的模板。")
    if not kind and mode == "本地规则":
        warnings.append("未指定新策略，保留当前模板。")
    if p["kind"] == "combo":
        warnings.append("使用固定的 MACD、RSI 和成交量组合规则。")
    if syms:
        p["symbol"] = syms[0]
    elif re.search(r"\b[A-Z]+/?USDT\b", txt):
        raise SafeError("不支持这个合约。")
    freq = re.search(r"(?<!\d)(\d+)\s*(分钟|分|小时|M|H|日线|日K)", txt)
    if freq:
        n, unit = freq.groups()
        p["period"] = n + (
            "h" if unit in ("H", "小时") else "d" if unit.startswith("日") else "m"
        )
    elif "日线" in txt:
        p["period"] = "1d"
    if p["period"] not in engine.STEPS:
        raise SafeError("周期仅支持 1m、5m、15m、1h、4h 或 1d。")
    days = re.search(r"(\d+)\s*天", txt)
    if days:
        count = int(days[1]) * 86400000 // engine.STEPS[p["period"]]
        if not 120 <= count <= 10000:
            raise SafeError(
                f"该时间范围约 {count} 根 K 线，支持 120 至 10000 根，请调整周期或天数。"
            )
        p["count"] = count
    pair = re.search(r"(?<![\d.])(\d+)\s*(?:/|、|和|与)\s*(\d+)(?![\d%％.])", txt)
    if pair:
        p["fast"], p["slow"] = map(int, pair.groups())
    for k, tag in {
        "fast": "短窗口|快线|短均线",
        "slow": "长窗口|慢线|长均线",
        "size": "持仓比例|仓位|仓位比例",
        "stop": "止损",
        "take": "止盈",
        "maxDD": "最大回撤|回撤",
        "dayLoss": "单日亏损|日亏损|日亏",
        "fee": "手续费",
        "slip": "滑点",
    }.items():
        prefix = r"(?:" + tag + r")"
        disable = k in {"stop", "take"} and (
            re.search(NEG + r"\s*(?:设置|设|启用|使用|需要|设定|加)?\s*" + prefix, txt)
            or re.search(prefix + r"\s*(?:取消|关闭|禁用|不要|不用|不设)", txt)
            or re.search(NEG + "(?:止损|止盈)(?:和|、|与)(?:止损|止盈)", txt)
        )
        if re.search(prefix + r"\s*(?:设为|改为|为)?\s*[-−]\s*\d", txt):
            raise SafeError("参数不能为负数。")
        hits = re.findall(
            prefix
            + r"\s*(?:(?:为|改为|改到|调整为|设为|上限|到|[:：=]|不超过|限制|控制在)\s*)*(\d+(?:\.\d+)?)\s*(%?)",
            txt,
        )
        values = {
            round(float(x) * (100 if unit and k in ("fee", "slip") else 1), 8)
            for x, unit in hits
        }
        if not disable and re.search(
            prefix + r"\s*\d+(?:\.\d+)?%?\s*(?:或|还是|到|至|~|[-—])\s*\d", txt
        ):
            raise SafeError("参数存在多个取值，请提供一个目标值。")
        if disable:
            values.add(0)
        if len(values) > 1:
            raise SafeError("同一参数存在冲突，请使用单一数值或“从 A 改到 B”。")
        if values:
            p[k] = values.pop()
    sample = re.search(r"(\d+)\s*根", txt)
    if sample:
        p["count"] = int(sample[1])
    if re.search("杠杆|网格|马丁|套利|对冲|实盘|追踪|移动止损|分批", txt):
        warnings.append("暂不支持杠杆、网格、套利或复杂订单。请核对已生成的参数。")
    return {
        "spec": engine.spec(p),
        "changes": {k: [base[k], p[k]] for k in base if base[k] != p[k]},
        "mode": mode,
        "warnings": warnings,
        "ms": round((time.monotonic() - start) * 1000),
    }
