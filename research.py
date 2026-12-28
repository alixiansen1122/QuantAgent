"""Public research data. No private exchange APIs, no trade paths."""

import html
import itertools
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import engine
import market
from market import SafeError, public, validate

FEEDS = {
    "PANews": "https://www.panewslab.com/rss.xml",
    "CoinDesk": "https://www.coindesk.com/arc/outboundfeeds/rss/",
    "Cointelegraph": "https://cointelegraph.com/rss",
}
TAGS = {
    "BTC": r"\bBTC\b|bitcoin|比特币|比特幣",
    "ETH": r"\bETH\b|ethereum|以太坊|以太幣|以太币",
    "BNB": r"\bBNB\b|币安币",
    "SOL": r"\bSOL\b|solana",
    "XRP": r"\bXRP\b|ripple|瑞波",
    "DOGE": r"\bDOGE\b|dogecoin|狗狗币|狗狗幣",
}
MACRO = r"美联储|利率|通胀|\bFed\b|政策|监管|稳定币|美国证券|\bSEC\b|ETF|inflation|interest rate|央行|非农|加息|降息"
FEED_POOL = ThreadPoolExecutor(max_workers=4)
_CACHE = {}
_MUTEX = threading.Lock()


def clock():
    return int(time.time() * 1000)


def memo(key, ttl, fn):
    with _MUTEX:
        last = _CACHE.get(key)
        if last and clock() - last[0] < ttl * 1000:
            return last[1]
    data = fn()
    with _MUTEX:
        if len(_CACHE) >= 48 and key not in _CACHE:
            _CACHE.pop(min(_CACHE, key=lambda k: _CACHE[k][0]))
        _CACHE[key] = (clock(), data)
    return data


def bars(sym, period, count):
    validate(sym, period)
    if market.DEMO_FEED is not None:
        return market.DEMO_FEED.history(sym, period, count)

    def get():
        now = clock()
        closed = []
        cursor = {}
        while len(closed) < count:
            rows = public(
                "klines",
                symbol=sym,
                interval=period,
                limit=min(1000, count + 1 - len(closed)),
                **cursor,
            )
            part = [
                b[:7]
                for b in rows
                if int(b[6]) < now and (not closed or b[6] < closed[0][0])
            ]
            if not part:
                break
            closed = part + closed
            cursor = {"endTime": int(closed[0][0]) - 1}
        closed = closed[-count:]
        if len(closed) < count or any(
            a[6] + 1 != b[0] for a, b in itertools.pairwise(closed)
        ):
            raise SafeError("历史行情不足或存在缺口，请缩短样本。")
        return closed

    # Never use the prior candle window when the next one has closed.
    key = (sym, period, count)
    with _MUTEX:
        cached = _CACHE.get(key)
        if cached and cached[1][-1][6] + engine.STEPS[period] < clock():
            _CACHE.pop(key, None)
    return memo(key, 15, get)


def calculate(rows, kind, fast, slow, fee, slip):
    p = dict(
        engine.DEFAULT,
        kind=kind,
        fast=fast,
        slow=slow,
        fee=fee,
        slip=slip,
        count=len(rows),
    )
    if slow >= len(rows) - 5:
        raise SafeError("样本数量不足。")
    return engine.simulate(rows, p)


def backtest(b):
    p = engine.spec(b)
    return engine.simulate(bars(p["symbol"], p["period"], p["count"]), p)


def field(raw, key):
    match = re.search(
        r"<" + key + r"(?:\s[^>]*)?>(.*?)</" + key + r">",
        raw,
        re.DOTALL | re.IGNORECASE,
    )
    if not match:
        return ""
    val = match.group(1).replace("<![CDATA[", "").replace("]]>", "")
    return html.unescape(re.sub("<[^>]+>", "", val)).strip()


def feed(name):
    # Read only the public headline, URL and publish time. Individual malformed items are skipped.
    url = FEEDS[name]

    def get():
        request = Request(url, headers={"User-Agent": "QuantAgent/2.0 RSS"})
        with urlopen(request, timeout=4) as r:
            text = r.read(1_800_000).decode("utf-8", "replace")
        out = []
        for raw in re.findall(r"<item\b[^>]*>(.*?)</item>", text, re.DOTALL)[:140]:
            try:
                ts = int(
                    parsedate_to_datetime(field(raw, "pubDate")).timestamp() * 1000
                )
                title = field(raw, "title")[:210]
                link = field(raw, "link")
                u = urlsplit(link)
                if (
                    not title
                    or u.scheme != "https"
                    or (u.hostname or "").removeprefix("www.")
                    != urlsplit(url).hostname.removeprefix("www.")
                ):
                    continue
                if ts > clock():
                    continue
                out.append({"title": title, "link": link, "time": ts, "source": name})
            except (ValueError, TypeError, OverflowError):
                continue
        if not out:
            raise SafeError("订阅源暂时不可用。")
        return out

    return memo(("feed", name), 180, get)


def event_window(ts, prices):
    """From first full 5m bar after publication to its third close."""
    blocks = [b for b in prices if b[0] >= ts][:3]
    if len(blocks) != 3 or blocks[0][0] - ts >= 300000:
        return None
    return round((float(blocks[-1][4]) / float(blocks[0][1]) - 1) * 100, 3)


def news(sym, before=None):
    validate(sym, "5m")
    cutoff = min(int(before), clock()) if before else clock()
    jobs = {k: FEED_POOL.submit(feed, k) for k in FEEDS}
    all_items = []
    failed = []
    for name, f in jobs.items():
        try:
            all_items.extend(f.result())
        except (OSError, SafeError, ValueError, TimeoutError):
            failed.append(name)
    if not all_items:
        raise SafeError("新闻源均不可用。未生成新闻结论。")
    items = []
    seen = set()
    for item in sorted(all_items, key=lambda x: x["time"], reverse=True):
        if (
            item["time"] >= cutoff
            or item["time"] < cutoff - 86400000 * 3
            or item["title"] in seen
        ):
            continue
        seen.add(item["title"])
        tag = (
            "标的"
            if re.search(TAGS[sym[:-4]], item["title"], re.IGNORECASE)
            else "宏观"
            if re.search(MACRO, item["title"], re.IGNORECASE)
            else None
        )
        if tag:
            items.append(dict(item, tag=tag))
    try:
        prices = [p for p in bars(sym, "5m", 900) if p[6] < cutoff]
    except SafeError:
        prices = []
        failed.append("5m 行情")
    for item in items:
        item["after"] = event_window(item["time"], prices)
    return {"symbol": sym, "asof": cutoff, "items": items, "unavailable": failed}
