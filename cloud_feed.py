"""One visitor's untrusted browser feed. No client prices leave that visitor's sandbox."""

import gzip
import json
import math
import time
from functools import lru_cache
from pathlib import Path

import engine
import market
from market import SafeError

ARCHIVE = Path(__file__).resolve().parent / "history"
_live = {}
_books = {}
_history = {}


def now():
    return int(time.time() * 1000)


def number(value, positive=True):
    result = float(value)
    if not math.isfinite(result) or abs(result) > 1e17 or (positive and result <= 0):
        raise SafeError("公开行情数值异常。")
    return result


def values(obj, names):
    return {key: str(number(obj[key], False)) for key in names.split()}


def bars(rows, period):
    if not isinstance(rows, list) or not 1 <= len(rows) <= 10002:
        raise SafeError("行情条数异常。")
    step = engine.STEPS[period]
    clean = []
    for b in rows:
        ts, end = int(b[0]), int(b[6])
        prices = list(map(number, b[1:5]))
        volume = number(b[5], False)
        if (
            len(prices) != 4 or ts % step or end != ts + step - 1 or volume < 0
            or ts > now() + 3000 or prices[1] != max(prices) or prices[2] != min(prices)
            or (clean and clean[-1][6] + 1 != ts)
        ):
            raise SafeError("行情窗口不连续或价格异常。")
        clean.append([ts, *prices, volume, end])
    return clean


def ingest(batch):
    if not isinstance(batch, list) or len(batch) > 20:
        raise SafeError("行情批次无效。")
    for rec in batch:
        sym, period = rec["symbol"], rec.get("period", "15m")
        market.validate(sym, period)
        key = sym, period
        if "bars" in rec:
            rows = bars(rec["bars"], period)
            if "tick" not in rec:
                _history[key] = rows
        if "mark" not in rec:
            continue
        mark = rec["mark"]
        if mark["symbol"] != sym:
            raise SafeError("标记价合约不匹配。")
        mark = dict(values(mark, "markPrice lastFundingRate"), symbol=sym, time=int(mark["time"]))
        if "book" in rec:
            book = rec["book"]
            if book["symbol"] != sym:
                raise SafeError("报价合约不匹配。")
            book = dict(values(book, "bidPrice askPrice bidQty askQty"), symbol=sym, time=int(book["time"]))
            if number(book["askQty"]) and number(book["bidQty"]):
                _books[sym] = book, mark
        if "tick" not in rec:
            continue
        tick = rec["tick"]
        if tick["symbol"] != sym or "bars" not in rec or not 1 <= len(rec["trades"]) <= 100:
            raise SafeError("行情数据不完整。")
        tick = dict(values(tick, "lastPrice priceChangePercent highPrice lowPrice quoteVolume"),
                    symbol=sym, closeTime=int(tick["closeTime"]))
        trades = [dict(values(t, "price qty quoteQty"), id=int(t["id"]), time=int(t["time"]),
                       isBuyerMaker=t["isBuyerMaker"] is True) for t in rec["trades"]]
        if abs(now() - tick["closeTime"]) < 45000 and len(rows) >= 26:
            _live[key] = {"tick": tick, "mark": mark, "trades": trades, period: rows}


@lru_cache(maxsize=6)
def archive(symbol):
    market.validate(symbol, "1h")
    try:
        return json.loads(gzip.decompress((ARCHIVE / (symbol + ".json.gz")).read_bytes()))
    except (OSError, ValueError):
        raise SafeError("公开行情暂时不可用，请稍后刷新。") from None


def snapshot(symbol, period):
    data = _live.get((symbol, period))
    stale = not data or abs(now() - data["tick"]["closeTime"]) > 45000
    if stale:
        data = archive(symbol)
    return data["tick"], data[period][-120:], data["trades"], data["mark"], stale


def quote(name, symbol):
    market.validate(symbol, "1m")
    if symbol not in _books or name not in ("ticker/bookTicker", "premiumIndex"):
        raise SafeError("当前没有新鲜盘口，已暂停模拟成交。")
    # No archive fallback: paper.fresh_quotes also checks both timestamps and the spread.
    return _books[symbol][int(name == "premiumIndex")]


def history(symbol, period, count):
    rows = _history.get((symbol, period), [])
    closed = [b for b in rows if b[6] < now()]
    if len(closed) < count:
        closed = archive(symbol)[period]
    if len(closed) < count:
        raise SafeError(f"当前可用的已收盘历史样本仅有 {len(closed)} 根，请缩短范围。")
    return closed[-count:]
