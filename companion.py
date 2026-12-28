"""Scoped quote-only upload grants and paper portfolio background checks."""
import hashlib
import re
import secrets
import threading
import time

import arena
import cloud_feed
import margin
import market
import paper
import quantlab
from market import SafeError

PAIR_SECONDS = 120
UPLOAD_SECONDS = 8 * 3600
IDLE_SECONDS = 120
WATCHER = None


def now():
    return int(time.time()*1000)


def digest(value):
    if not isinstance(value,str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}",value):
        return b""
    return hashlib.sha256(value.encode("ascii")).digest()


class Grant:
    """Only held by the parent of a signed visitor, protected by its session lock."""
    def __init__(self):
        self.clear()

    def clear(self):
        self.claim = self.access = b""
        self.expires = self.last = 0
        self.next_push = 0

    def status(self):
        if now() >= self.expires or (self.access and now()-self.last >= IDLE_SECONDS*1000):
            self.clear()
        return dict(active=bool(self.access),pairing=bool(self.claim),last=self.last,expires=self.expires)

    def manage(self, action):
        if action == "pair":
            code = secrets.token_urlsafe(32)
            self.clear()
            self.claim = digest(code)
            self.expires = now()+PAIR_SECONDS*1000
            return dict(self.status(),code=code)
        if action == "revoke":
            self.clear()
        elif action != "status":
            raise SafeError("未知行情守护操作。")
        return self.status()

    def accept(self, submitted, pairing):
        self.status()
        expected = self.claim if pairing else self.access
        if not expected or not secrets.compare_digest(submitted,expected):
            return None
        if pairing:
            self.clear()
            token = secrets.token_urlsafe(32)
            self.access = digest(token)
            self.expires = now()+UPLOAD_SECONDS*1000
            self.last = now()
            return dict(token=token,expires=self.expires)
        if now() < self.next_push:
            raise SafeError("请降低行情上报频率。")
        self.next_push = now()+1000
        self.last = now()
        return {}


def requirements():
    """Only public instrument subscriptions. No account data, orders or IDs."""
    symbols, windows, funding = set(), {}, set()
    def need(sym,p):
        key = sym,p["period"]
        windows[key] = max(windows.get(key,0),p["count"])
        symbols.add(sym)
    with paper.LOCK:
        if paper.FILE.exists():
            s = paper.upgrade(paper.read_state())
            symbols.update(s["positions"])
            symbols.update(row["symbol"] for row in s["orders"])
    with arena.LOCK:
        for a in arena.read().values():
            p = a["p"]
            if a["status"]=="running":
                need(p["symbol"],p)
            elif a["account"]["qty"]:
                symbols.add(p["symbol"])
    with margin.LOCK:
        state = margin.read()
        symbols.update(margin.watch(state))
        due = sorted(margin.funding_requests(state,now()))
    with quantlab.LOCK:
        f = quantlab.load_state()["forward"]
        if f and not f["paused"] and not f["wallet"]["halted"]:
            for sym in market.SYMBOLS:
                need(sym,f["p"])
                if f["p"]["factors"][-1]:
                    funding.add(sym)
    return dict(symbols=sorted(symbols),history=[[s,p,n] for (s,p),n in sorted(windows.items())],
                funding=sorted(funding),settle=due)


def advance(funding=None):
    """Recheck an already active basket. No parameter or start path here."""
    with quantlab.LOCK:
        f = quantlab.load_state()["forward"]
        if not f or f["paused"] or f["wallet"]["halted"] or now()-f["asof"] < 24000:
            return False
    quantlab.forward(dict(id=f["id"],funding=funding))
    return True


def push(payload):
    """Worker side. Only validated market inputs reach current paper matchers."""
    if market.DEMO_FEED is not cloud_feed:
        raise SafeError("本机版由本机行情线程负责。")
    subs = requirements()
    allowed = {(s,t):count for s,t,count in subs["history"]}
    history = payload.get("history",[])
    quotes = payload.get("quotes",{})
    funding = payload.get("funding",{})
    if (not isinstance(history,list) or len(history)>len(allowed)
            or not isinstance(quotes,dict) or not isinstance(funding,dict)):
        raise SafeError("行情批次异常。")
    bars = []
    for frame in history:
        k = frame["symbol"],frame["period"]
        if k not in allowed:
            continue
        rows = frame["bars"]
        if len(rows) != allowed[k] or int(rows[-1][6]) >= now():
            raise SafeError("历史样本未收盘或长度不符。")
        bars.append(dict(symbol=k[0],period=k[1],bars=rows))
    cloud_feed.ingest(bars)
    feed,items = {},[]
    for sym in subs["symbols"]:
        row = quotes.get(sym)
        if not row:
            continue
        try:
            margin.parse_book(sym,row,now())
            depth = row["depth"]
            ask,bid = depth["asks"][0],depth["bids"][0]
            book = dict(symbol=sym,time=depth["E"],askPrice=ask[0],askQty=ask[1],
                        bidPrice=bid[0],bidQty=bid[1])
            items.append(dict(symbol=sym,book=book,mark=row["mark"]))
            feed[sym] = dict(depth=depth,mark=row["mark"],rates=funding.get(sym,[])[-100:])
        except (SafeError,KeyError,ValueError,TypeError,IndexError,ArithmeticError):
            continue
    cloud_feed.ingest(items)
    if items:
        arena.WAKE.set()
        if margin.path().exists():
            margin.handle(dict(action="view",feed=feed,symbol=items[0]["symbol"]))
    skipped = False
    try:
        if all(s in feed for s in market.SYMBOLS):
            advance(funding)
    except SafeError:
        skipped = True
    return dict(ok=True,subscriptions=subs,received=len(items),skipped=skipped)


def startup():
    """Local-only background loop. A process restart cannot resume a basket."""
    global WATCHER
    if market.DEMO_FEED is not None:
        return
    def loop():
        while True:
            time.sleep(5)
            try:
                advance()
            except (SafeError,TypeError,AttributeError,KeyError,ValueError,OSError,
                    ArithmeticError,IndexError):
                # Missing evidence leaves the wallet untouched. Try a later bar.
                continue
    with quantlab.LOCK:
        if WATCHER and WATCHER.is_alive():
            return
        state=quantlab.load_state()
        f=state["forward"]
        if f and not f["paused"]:
            f["paused"]=True
            f["revision"]+=1
            quantlab.store_state(state)
        WATCHER=threading.Thread(target=loop,daemon=True,name="portfolio-watcher")
        WATCHER.start()
