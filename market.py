"""GET-only Binance USD-M connector and bounded local snapshot cache."""

import csv
import hashlib
import hmac
import io
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

BASE = "https://fapi.binance.com"
DEMO_FEED = None
SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT")
PERIODS = ("1m", "5m", "15m", "1h", "4h", "1d")
CACHE = Path(__file__).resolve().parent / ".market-cache"
_PUBLIC = {
    "time",
    "ticker/24hr",
    "klines",
    "trades",
    "premiumIndex",
    "ticker/bookTicker",
    "depth",
}
_PRIVATE = {"v1/userTrades", "v3/positionRisk"}
_pool = ThreadPoolExecutor(max_workers=10)
_lock = threading.RLock()
_recent = {}
_last_disk_write = {}
CST = timezone(timedelta(hours=8))


class SafeError(Exception):
    """User-readable error. Never attach a full URL, secret or HTTP body."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(req, timeout=6):
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as r:
            return json.loads(r.read(3_000_000))
    except urllib.error.HTTPError as e:
        try:
            code = json.loads(e.read(1024)).get("code")
        except (ValueError, AttributeError, OSError):
            code = None
        msg = {
            -2015: "授权无效，请核对只读权限、账户类型和 IP 白名单。",
            -1021: "请求已过时，请重试。",
            -1022: "签名不匹配，请核对 HMAC 密钥。",
            -2014: "API Key 格式有误。",
            -1121: "此合约不可用。",
        }
        raise SafeError(
            msg.get(code, f"交易所返回 HTTP {e.code}，请检查服务可用性或稍后重试。")
        ) from None
    except (ValueError, OSError, TimeoutError):
        raise SafeError("无法读取币安行情服务，请检查网络后重试。") from None


def public(name, **args):
    if name not in _PUBLIC:
        raise SafeError("未知行情接口。")
    if DEMO_FEED is not None:
        return DEMO_FEED.quote(name, args["symbol"])
    return fetch(BASE + "/fapi/v1/" + name + "?" + urllib.parse.urlencode(args))


def validate(symbol, period):
    if symbol not in SYMBOLS or period not in PERIODS:
        raise SafeError("请选择支持的合约与周期。")


def load_market(symbol, period, refresh=False):
    validate(symbol, period)
    key = (symbol, period)
    path = CACHE / f"{symbol}_{period}.json"
    with _lock:
        last = _recent.get(key)
        if last and time.time() - last["received"] / 1000 < (0.22 if refresh else 0.76):
            return last
    try:
        if DEMO_FEED is not None:
            tick, bars, tape, prem, stale = DEMO_FEED.snapshot(symbol, period)
        else:
            jobs = [
                _pool.submit(public, route, symbol=symbol, **args)
                for route, args in [
                    ("ticker/24hr", {}),
                    ("klines", {"interval": period, "limit": 120}),
                    ("trades", {"limit": 100}),
                    ("premiumIndex", {}),
                ]
            ]
            tick, bars, tape, prem = [j.result() for j in jobs]
            stale = False
        if (
            tick["symbol"] != symbol
            or prem["symbol"] != symbol
            or len(bars) < 26
            or not tape
        ):
            raise SafeError("行情返回不完整。")
        data = {
            "symbol": symbol,
            "period": period,
            "ts": int(tick["closeTime"]),
            "received": int(time.time() * 1000),
            "stale": stale,
            "price": tick["lastPrice"],
            "pct": tick["priceChangePercent"],
            "high": tick["highPrice"],
            "low": tick["lowPrice"],
            "turnover": tick["quoteVolume"],
            "funding": prem["lastFundingRate"],
            "mark": prem["markPrice"],
            "bars": [b[:7] for b in bars],
            "tape": [
                [
                    str(t["id"]),
                    t["time"],
                    t["price"],
                    t["qty"],
                    "SELL" if t["isBuyerMaker"] else "BUY",
                    t["quoteQty"],
                ]
                for t in reversed(tape)
            ],
        }
        with _lock:
            _recent[key] = data
            if DEMO_FEED is not None:
                return data
            # The foreground polls every second. Keep the latest in memory, checkpoint less often.
            if (
                key in _last_disk_write
                and time.monotonic() - _last_disk_write[key] < 10
            ):
                return data
            try:
                CACHE.mkdir(exist_ok=True)
                tmp = path.with_suffix(f".{os.getpid()}.tmp")
                tmp.write_text(json.dumps(data), encoding="utf-8")
                tmp.replace(path)
                _last_disk_write[key] = time.monotonic()
            except OSError:
                pass
        return data
    except (SafeError, KeyError, TypeError, ValueError, IndexError, OSError) as err:
        if not last:
            try:
                last = json.loads(path.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                raise SafeError(
                    str(err) if isinstance(err, SafeError) else "行情暂不可用。"
                ) from None
        return dict(last, stale=True)


def signed_read(route, key, secret, timestamp, **params):
    if route not in _PRIVATE:
        raise SafeError("只允许读取成交与持仓。")
    query = urllib.parse.urlencode(dict(params, recvWindow=5000, timestamp=timestamp))
    sig = hmac.new(secret.encode(), query.encode(), hashlib.sha256).hexdigest()
    return fetch(
        urllib.request.Request(
            f"{BASE}/fapi/{route}?{query}&signature={sig}",
            headers={"X-MBX-APIKEY": key},
            method="GET",
        )
    )


def amount(value, label, positive=False):
    try:
        d = Decimal(str(value).strip())
        if not d.is_finite() or abs(d) > Decimal("1e15") or d.as_tuple().exponent < -18:
            raise ValueError
        if positive and d <= 0:
            raise ValueError
        return format(d, "f")
    except (ValueError, InvalidOperation):
        raise SafeError(f"{label}无效，需填写有效数字。") from None


def fill_row(record, index):
    prefix = f"第 {index} 条记录的"
    symbol = str(record.get("symbol", "")).upper().strip()
    if not re.fullmatch(r"[A-Z0-9]{2,18}USDT", symbol):
        raise SafeError(prefix + "合约应为 BTCUSDT 等 USDT 合约。")
    side = str(record.get("side", "")).upper().strip()
    side = {"买": "BUY", "买入": "BUY", "卖": "SELL", "卖出": "SELL"}.get(side, side)
    if side not in ("BUY", "SELL"):
        raise SafeError(prefix + "方向需为 BUY 或 SELL。")
    raw = str(record.get("time", "")).strip()
    try:
        if raw.isdigit():
            ts = int(raw) * (1000 if len(raw) == 10 else 1)
        else:
            dt = datetime.fromisoformat(raw.replace("/", "-"))
            ts = int((dt if dt.tzinfo else dt.replace(tzinfo=CST)).timestamp() * 1000)
        if not 1_500_000_000_000 <= ts <= int(time.time() * 1000) + 60000:
            raise ValueError
    except (ValueError, OverflowError, OSError):
        raise SafeError(prefix + "时间无效或在未来。") from None
    currency = str(record.get("commissionAsset", "")).upper().strip()
    if not re.fullmatch("[A-Z0-9]{2,16}", currency):
        raise SafeError(prefix + "手续费币种缺失或无效。")
    return {
        "symbol": symbol,
        "time": ts,
        "side": side,
        "price": amount(record.get("price"), prefix + "成交价", True),
        "qty": amount(record.get("qty"), prefix + "数量", True),
        "realizedPnl": amount(record.get("realizedPnl"), prefix + "已实现盈亏"),
        "commission": amount(record.get("commission"), prefix + "手续费"),
        "commissionAsset": currency,
    }


def account(symbol, key, secret):
    validate(symbol, "1h")
    if not all(
        isinstance(k, str) and re.fullmatch("[A-Za-z0-9_-]{16,256}", k)
        for k in (key, secret)
    ):
        raise SafeError("请填写币安 HMAC API Key 和 Secret，仅使用只读密钥。")
    now = int(public("time")["serverTime"])
    begin = now - 7 * 86400000 + 1
    future = _pool.submit(
        signed_read, "v3/positionRisk", key, secret, now, symbol=symbol
    )
    raw = signed_read(
        "v1/userTrades",
        key,
        secret,
        now,
        symbol=symbol,
        limit=1000,
        startTime=begin,
        endTime=now,
    )
    positions = []
    err = ""
    try:
        for pos in future.result():
            if pos["symbol"] == symbol and Decimal(pos["positionAmt"]):
                positions.append(
                    {
                        k: pos[k]
                        for k in (
                            "symbol",
                            "positionSide",
                            "positionAmt",
                            "entryPrice",
                            "markPrice",
                            "unRealizedProfit",
                        )
                    }
                )
    except (KeyError, SafeError, TypeError):
        err = "持仓读取失败，本次只展示成交。"
    rows = [fill_row(r, i + 1) for i, r in enumerate(raw)]
    return {
        "rows": sorted(rows, key=lambda x: x["time"]),
        "positions": positions,
        "warning": err,
        "truncated": len(raw) >= 1000,
        "source": "Binance API",
        "symbol": symbol,
        "asof": now,
        "start": begin,
    }


CSV_COLS = [
    "symbol",
    "time",
    "side",
    "price",
    "qty",
    "realizedPnl",
    "commission",
    "commissionAsset",
]


def import_csv(text):
    if not isinstance(text, str) or len(text) > 1_500_000:
        raise SafeError("请选择小于 1.5 MB 的 UTF-8 CSV。")
    aliases = {
        "合约": "symbol",
        "交易对": "symbol",
        "时间": "time",
        "成交时间": "time",
        "方向": "side",
        "成交价": "price",
        "价格": "price",
        "数量": "qty",
        "成交数量": "qty",
        "已实现盈亏": "realizedPnl",
        "手续费": "commission",
        "手续费币种": "commissionAsset",
        "fee": "commission",
        "fee coin": "commissionAsset",
        "realized profit": "realizedPnl",
        "amount": "qty",
        "date(utc)": "time",
        "date(utc+8)": "time",
        "date": "time",
        "quantity": "qty",
        "realized pnl": "realizedPnl",
    }
    aliases.update({x.lower(): x for x in CSV_COLS})
    rd = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    original = rd.fieldnames or []
    # Some exports contain both Quantity (base units) and Amount (notional).
    if any(
        k.strip().lower() in ("quantity", "qty", "数量", "成交数量") for k in original
    ):
        aliases.pop("amount", None)
    fields = [aliases.get(k.lower().strip(), k.strip()) for k in original]
    if len(fields) != len(set(fields)) or not set(CSV_COLS).issubset(fields):
        raise SafeError(
            "列名重复或缺少字段。请参考模板，保留已实现盈亏、手续费及其币种。"
        )
    utc = any(k.strip().lower() == "date(utc)" for k in original)
    rd.fieldnames = fields
    rows, seen = [], set()
    for i, record in enumerate(rd):
        if i >= 5000:
            raise SafeError("每次最多读取 5,000 笔成交。")
        if None in record:
            raise SafeError(f"第 {i + 1} 条记录列数不匹配。")
        if (
            utc
            and record.get("time")
            and not record["time"].isdigit()
            and not record["time"].endswith("Z")
            and not re.search(r"[+-]\d\d:\d\d$", record["time"])
        ):
            record["time"] += "+00:00"
        row = fill_row(record, i + 1)
        ident = record.get("id") or record.get("tradeId") or record.get("成交编号")
        if ident and (row["symbol"], ident) in seen:
            raise SafeError(f"第 {i + 1} 条记录的成交编号重复。")
        seen.add((row["symbol"], ident))
        rows.append(row)
    if not rows:
        raise SafeError("文件没有成交记录。")
    return {
        "rows": sorted(rows, key=lambda x: x["time"]),
        "positions": [],
        "source": "CSV",
        "symbol": "已导入合约",
        "truncated": False,
        "asof": int(time.time() * 1000),
        "warning": "",
    }
