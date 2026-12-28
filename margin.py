"""Isolated virtual USD-M ledger. Only public market GETs are implemented here."""
import json
import math
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from urllib.parse import urlencode

import market
import paper
from market import SafeError

FEE, MAINT, SEED = .0005, .005, 10000.0
MAX_AGE = 15000
LOCK = threading.RLock()
POOL = ThreadPoolExecutor(12, thread_name_prefix="margin-feed")
WATCHER = None
NEXT_FETCH = {}


def now():
    return int(time.time() * 1000)


def path():
    return paper.FILE.parent / "margin.json"


def identity():
    return secrets.token_hex(12)


def blank():
    return dict(wallet=SEED, fees=0, funding=0, realized=0, positions={}, orders=[],
                events=[], books={}, due=[], version=identity())


def read():
    if not path().exists():
        return blank()
    try:
        return json.loads(path().read_text(encoding="utf8"))
    except (OSError, ValueError):
        raise SafeError("高级模拟账本无法读取，原文件已保留。") from None


def save(s):
    dest = path()
    dest.parent.mkdir(exist_ok=True)
    tmp = dest.with_suffix(".tmp")
    tmp.write_text(json.dumps(s, ensure_ascii=False, allow_nan=False),encoding="utf8")
    tmp.replace(dest)


def event(s, ts, sym, title, **fields):
    s["version"] = identity()
    s["events"] = [dict(at=ts,symbol=sym,title=title,**fields)] + s["events"][:249]


def number(x, lo=1e-9, hi=1e12, whole=False):
    if isinstance(x, bool) or not isinstance(x, (int, float, str)) or len(str(x)) > 40:
        raise SafeError("数字参数无效。")
    try:
        v = float(x)
    except ValueError:
        raise SafeError("数字参数无效。") from None
    if not math.isfinite(v) or not lo <= v <= hi or (whole and not v.is_integer()):
        raise SafeError(f"数值应在 {lo:g} 至 {hi:g} 之间。")
    return int(v) if whole else v


def stamp(value):
    return number(value, 1, 10**14, True)


def parse_book(sym, item, ts):
    """Validate both timestamps and depth before permitting any virtual fill."""
    tag, depth = item["mark"], item["depth"]
    if tag["symbol"] != sym or depth.get("symbol",sym) != sym:
        raise SafeError("合约不匹配。")
    mt, end = stamp(tag["time"]), stamp(depth["E"])
    times = (mt, end, stamp(depth.get("T",end)))
    if any(not -2000 <= ts-x <= MAX_AGE for x in times):
        raise SafeError("标记价或盘口已过期。")
    mark = number(tag["markPrice"])
    due = stamp(tag["nextFundingTime"])
    if due < ts-MAX_AGE or due > ts+86400000:
        raise SafeError("结算时刻异常。")
    q = dict(mark=mark, next=due, rate=number(tag["lastFundingRate"],-1,1),
             time=end, seq=stamp(depth["lastUpdateId"]), markTime=mt)
    for key, side in (("asks",1),("bids",-1)):
        levels = depth[key]
        if not isinstance(levels,list) or not 1 <= len(levels) <= 20:
            raise SafeError("深度数据缺失。")
        arr = []
        for level in levels:
            if not isinstance(level,list) or len(level)!=2:
                raise SafeError("深度档位异常。")
            price, size = number(level[0]), number(level[1])
            if (arr and side*(price-arr[-1][0]) <= 0) or abs(price/mark-1) > .075:
                raise SafeError("深度价格偏离标记价过大或档位无序。")
            arr.append([price,size])
        q[key] = arr
    bid, ask = q["bids"][0][0], q["asks"][0][0]
    if not bid < ask <= bid*1.02:
        raise SafeError("盘口异常或价差超过 2%。")
    return q


def local_fetch(name,sym,**args):
    # Parameters are validated locally. No POST, secrets or client URLs.
    return market.fetch(market.BASE + "/fapi/v1/" + name + "?" +
                        urlencode(dict(symbol=sym,**args)), timeout=4)


def funding_requests(s,ts):
    result = {}
    for item in s["due"]+list(s["positions"].values()):
        sym = item["symbol"]
        if item["due"] <= ts:
            result[sym] = min(result.get(sym,ts),item["due"])
    return result


def watch(s):
    return (set(s["positions"]) | {o["symbol"] for o in s["orders"]}
            | {a["symbol"] for a in s["due"]})


def fetch_public(s, syms):
    jobs = {}
    for sym in syms:
        jobs[sym] = dict(mark=POOL.submit(local_fetch,"premiumIndex",sym),
                         depth=POOL.submit(local_fetch,"depth",sym,limit=20))
    for sym, due in funding_requests(s,now()).items():
        if NEXT_FETCH.get(sym,0) <= time.monotonic():
            NEXT_FETCH[sym] = time.monotonic()+12
            jobs.setdefault(sym,{})["rates"] = POOL.submit(
                local_fetch,"fundingRate",sym,startTime=max(due-15000,1),limit=101)
    feed = {}
    for sym, group in jobs.items():
        feed[sym] = {}
        for key,fut in group.items():
            try:
                feed[sym][key] = fut.result()
            except (OSError, ValueError, TypeError, SafeError):
                pass
    return feed


def quotes(s, feed, syms, ts):
    result, errors = {}, {}
    for sym in syms:
        try:
            q = parse_book(sym,feed[sym],ts)
            previous = s["books"].get(sym)
            if previous and (q["seq"]<previous["seq"] or q["time"] < previous["time"]):
                raise SafeError("盘口已回退。")
            result[sym] = q
        except (KeyError, TypeError, ValueError, IndexError, SafeError, OverflowError, AttributeError) as ex:
            errors[sym] = str(ex) if isinstance(ex,SafeError) else "缺少完整实时盘口。"
    return result, errors


def funding_rows(sym, feed, ts):
    records = feed.get(sym,{})
    rates = records.get("rates",[]) if isinstance(records,dict) else []
    if not isinstance(rates,list) or not 0 < len(rates) <= 101:
        return []
    out = []
    try:
        for row in rates:
            if row["symbol"]!=sym:
                return []
            when = stamp(row["fundingTime"])
            if when>ts or (out and when<=out[-1][0]):
                return []
            out.append((when,number(row["fundingRate"],-1,1),number(row["markPrice"])))
    except (KeyError, TypeError, SafeError, ValueError, OverflowError):
        return []
    return out


def isolated(s):
    return sum(p["initial"] for p in s["positions"].values() if p["mode"]=="isolated")


def room(s):
    return max(0,s["wallet"]-isolated(s))


def record_due(s, p, ts):
    # Preserve the position actually held at the boundary if the official
    # settlement record arrives after a size change or close.
    if p["due"]<=ts:
        s["due"].append({k:p[k] for k in ("symbol","id","qty","side","due","mode")}
                        | {"until":ts,"paging":p.get("paging",False)})


def settle(s, books, feed, ts):
    pending = s["due"]
    s["due"] = []
    for item in pending + list(s["positions"].values()):
        sym, due = item["symbol"], item["due"]
        q = books.get(sym)
        if due>ts:
            if q and q["next"]>ts and "until" not in item and due>ts+2000:
                # Follow updated future schedules. Within two seconds of a
                # boundary the exchange clock may already show the next one.
                item["due"]=q["next"]
            continue
        until = item.get("until",ts)
        rows = funding_rows(sym,feed,ts)
        if q and q["next"]>ts and rows:
            # Request one row of look-ahead to distinguish an exact 100-rate
            # page from a truly incomplete funding history.
            candidates = [r for r in rows[:100] if due-15000 <= r[0] <= until]
            # The first record must match the scheduled exchange boundary.
            # A paged catch-up starts immediately after the previous page.
            if candidates and (item.get("paging") or candidates[0][0] <= due+15000):
                for when,rate,price in candidates:
                    change = -item["side"]*item["qty"]*rate*price
                    p = s["positions"].get(sym)
                    if p and p["id"]==item["id"] and p["mode"]=="isolated":
                        change = max(change,-p["initial"])
                        p["initial"] += change
                    else:
                        change = max(change,-room(s))
                    s["wallet"] += change
                    s["funding"] += change
                    event(s,ts,sym,"资金费结算",pnl=change,price=price,rate=rate,
                          quantity=item["qty"],settled=when)
                if len(rows)>100 and rows[-1][0]<=until:
                    item["due"] = candidates[-1][0]+15001
                    item["paging"] = True
                else:
                    item["due"] = q["next"]
                    item.pop("paging",None)
        if "until" in item and item["due"]<=until:
            s["due"].append(item)


def pnl(p, price):
    return (price-p["entry"])*p["qty"]*p["side"]


def reserve(o):
    if o["reduce"]:
        return 0
    return o["remaining"]*o["basis"]*(1/o["lev"]+FEE)


def totals(s, books):
    shared = s["wallet"] - isolated(s)
    used = maint = floating = cross_maint = 0
    missing = []
    cross_missing = False
    for sym, p in s["positions"].items():
        if sym not in books:
            missing.append(sym)
            cross_missing |= p["mode"]=="cross"
            continue
        mark = books[sym]["mark"]
        value = pnl(p,mark)
        mm = mark*p["qty"]*MAINT
        floating += value
        maint += mm
        if p["mode"]=="cross":
            shared += value
            cross_maint += mm
            used += p["initial"]
    pending = sum(reserve(o) for o in s["orders"])
    buying_power=min(shared,room(s))-used-pending
    return dict(wallet=s["wallet"],equity=None if missing else s["wallet"]+floating,
                floating=None if missing else floating,used=isolated(s)+used if not missing else None,
                maintenance=None if missing else maint,pending=pending,
                free=None if missing else max(0,buying_power),
                buyingPower=None if missing else buying_power,
                cross=None if cross_missing else shared,
                crossMM=None if cross_missing else cross_maint,
                realized=s["realized"],fees=s["fees"],funding=s["funding"])


def health(p, price, values):
    if p["mode"]=="cross":
        if values["cross"] is None:
            return None,None
        buffer = values["cross"]-values["crossMM"]
    else:
        buffer = p["initial"]+pnl(p,price)-price*p["qty"]*MAINT
    estimate = price-buffer/(p["qty"]*(p["side"]-MAINT))
    return buffer, estimate if estimate>0 else None


def base_order(sym, side, quantity, due, reason):
    return dict(id=identity(),symbol=sym,side=side,remaining=quantity,quantity=quantity,
                ready=due,title=reason,reduce=True,kind="market",limit=0,trigger=0)


def protect_and_liquidate(s, books, ts):
    values = totals(s,books)
    for sym,p in s["positions"].items():
        if sym not in books:
            continue
        mark = books[sym]["mark"]
        cushion,_ = health(p,mark,values)
        title = None
        if cushion is not None and cushion<=0:
            title = "模拟强平"
        elif p["trail"]:
            peak = max if p["side"]==1 else min
            p["peak"] = peak(p["peak"],mark)
            if p["side"]*(1-mark/p["peak"]) >= p["trail"]/100-1e-12:
                title = "追踪止损"
        if not title:
            if p["stop"] and p["side"]*(mark-p["stop"])<=0:
                title="保护止损"
            elif p["take"] and p["side"]*(mark-p["take"])>=0:
                title="保护止盈"
        if not title or p.get("closing")=="模拟强平" or title==p.get("closing"):
            continue
        # The first protection to fire cancels its siblings and all pending
        # entries. A depth-limited remainder stays strictly reduce-only.
        p.update(stop=0,take=0,trail=0,closing=title)
        s["orders"]=[o for o in s["orders"] if o["symbol"]!=sym]
        s["orders"].insert(0,base_order(sym,-p["side"],p["qty"],ts,title))
        event(s,ts,sym,title+"触发",price=mark)


def entry(s, body, sym, q, books, ts):
    side=body.get("side")
    lev=number(body.get("lev",3),1,20,True)
    mode=body.get("mode","isolated")
    kind=body.get("kind","market")
    stake=number(body.get("stake"),1,100000)
    delay=number(body.get("delay",0),0,5000,True)
    count=number(body.get("count",1),1,5,True)
    gap=number(body.get("gap",5),1,180,True)
    if type(side)!=int or side not in (-1,1) or mode not in ("isolated","cross"):
        raise SafeError("持仓模式或方向错误。")
    if kind not in ("market","limit","stop"):
        raise SafeError("不支持该委托类型。")
    if len(s["orders"])+count>30:
        raise SafeError("挂单上限为 30 笔。")
    pos=s["positions"].get(sym)
    for r in ([pos] if pos else []) + [o for o in s["orders"] if o["symbol"]==sym]:
        if r.get("reduce") or r.get("closing") or (r["side"],r["mode"],r["lev"])!=(side,mode,lev):
            raise SafeError("同一合约只允许相同方向、模式和杠杆。请先撤单并平仓。")
    if funding_requests(s,ts) or q["next"]<=ts:
        raise SafeError("资金费率结算中，暂停新开仓。")
    limit=number(body.get("price")) if kind=="limit" else 0
    trigger=number(body.get("price")) if kind=="stop" else 0
    if trigger and (trigger-q["mark"])*side<=0:
        raise SafeError("突破开多须高于标记价，突破开空须低于标记价。")
    basis=limit or trigger or q["mark"]
    if not .25<=basis/q["mark"]<=4:
        raise SafeError("委托价格与标记价偏离过大。")
    free=totals(s,books)["free"]
    if free is None or free+1e-9<stake*(1+lev*FEE):
        raise SafeError("报价不完整或可用资金不足，需预留手续费。")
    for i in range(count):
        o=base_order(sym,side,stake*lev/basis/count,ts+delay+1000*i*gap,"开多" if side==1 else "开空")
        o.update(reduce=False,limit=limit,trigger=trigger,kind=kind,basis=basis,mode=mode,
                 lev=lev,part=i+1,count=count,delayed=bool(delay or i))
        s["orders"].append(o)
    event(s,ts,sym,f"委托{'开多' if side==1 else '开空'} · {count} 批",quantity=stake*lev/basis)


def action(s, body, sym, books, ts):
    op=body.get("action","view")
    if op=="cancel":
        o=next((i for i in s["orders"] if i["id"]==body.get("id")),None)
        if not o or o["title"]=="模拟强平":
            raise SafeError("该委托不存在或正执行强平。")
        s["orders"].remove(o)
        if o["reduce"] and o["symbol"] in s["positions"]:
            s["positions"][o["symbol"]]["closing"]=""
        event(s,ts,o["symbol"],"已撤销 · "+o["title"])
        return
    if sym not in books:
        raise SafeError("当前合约缺少新鲜盘口，暂停撮合。")
    q=books[sym]
    if op=="order":
        entry(s,body,sym,q,books,ts)
        return
    p=s["positions"].get(sym)
    if not p or p.get("closing"):
        raise SafeError("没有持仓或保护平仓已触发。")
    if op=="close":
        if any(o["symbol"]==sym and o["reduce"] for o in s["orders"]):
            raise SafeError("已有平仓委托，请先撤销。")
        qty=p["qty"]*number(body.get("pct",100),.01,100)/100
        delay=number(body.get("delay",0),0,5000,True)
        # Explicitly reducing a position also stops unfilled entry tranches.
        s["orders"]=[o for o in s["orders"] if o["symbol"]!=sym]
        s["orders"].append(dict(base_order(sym,-p["side"],qty,ts+delay,"手动平仓"),delayed=bool(delay)))
        event(s,ts,sym,"委托平仓",quantity=qty)
    elif op=="protect":
        stop=number(body.get("stop",0),0)
        take=number(body.get("take",0),0)
        trail=number(body.get("trail",0),0,50)
        if ((stop and (stop-q["mark"])*p["side"]>=0) or
            (take and (take-q["mark"])*p["side"]<=0)):
            raise SafeError("保护价格与持仓方向或当前标记价不匹配。")
        p.update(stop=stop,take=take,trail=trail,peak=q["mark"])
        event(s,ts,sym,"已更新联动保护" if any((stop,take,trail)) else "已移除保护")
    elif op=="collateral":
        amount=number(body.get("amount"),.01,100000)
        free=totals(s,books)["free"]
        if p["mode"]!="isolated" or free is None or amount>free:
            raise SafeError("只有逐仓持仓可追加，金额不能超过可用保证金。")
        # A transfer reserves existing wallet funds. Neither equity nor
        # realized/floating P&L changes as a result of the allocation.
        p["initial"]+=amount
        event(s,ts,sym,f"追加逐仓保证金 {amount:,.2f} USDT")
    else:
        raise SafeError("未知操作。")


def sweep(levels, target, side, limit):
    """Return volume, notional, consumed levels, without changing depth."""
    qty=value=0.0
    used=[]
    for i,(px,depth) in enumerate(levels):
        if limit and (px-limit)*side>0:
            break
        size=min(target-qty,depth)
        if size>0:
            used.append((i,size))
            qty+=size
            value+=size*px
        if qty>=target:
            break
    return qty,value,used


def fill(s,o,qty,value,q,ts):
    sym,side=o["symbol"],o["side"]
    p=s["positions"].get(sym)
    price=value/qty
    fee=value*FEE
    gain=0
    if p:
        record_due(s,p,ts)
        if p["due"]<=ts:
            p["due"]=q["next"]
            p.pop("paging",None)
    if not o["reduce"]:
        if not p:
            p=dict(id=identity(),symbol=sym,side=side,qty=0,entry=0,mode=o["mode"],lev=o["lev"],
                   initial=0,stop=0,take=0,trail=0,peak=q["mark"],due=q["next"],closing="")
            s["positions"][sym]=p
        p["entry"]=(p["qty"]*p["entry"]+value)/(p["qty"]+qty)
        p["qty"]+=qty
        p["initial"]+=value/o["lev"]
    else:
        freed=p["initial"]*qty/p["qty"]
        loss_cap=freed if p["mode"]=="isolated" else room(s)
        gain=max(-loss_cap+fee,(price-p["entry"])*p["side"]*qty)
        p["initial"]-=freed
        p["qty"]-=qty
        if p["qty"]<=qty*1e-10:
            del s["positions"][sym]
    s["wallet"]+=gain-fee
    s["fees"]+=fee
    s["realized"]+=gain
    return gain-fee,price,fee


def match(s, books, ts):
    for o in s["orders"][:]:
        sym,side=o["symbol"],o["side"]
        if ts<o["ready"] or sym not in books:
            continue
        q=books[sym]
        if q["next"]<=ts or (o.get("delayed") and q["time"]<o["ready"]):
            continue
        p=s["positions"].get(sym)
        if o["reduce"] and (not p or p["side"]!=-side):
            s["orders"].remove(o)
            event(s,ts,sym,"无可减仓数量，撤销余单")
            continue
        if not o["reduce"] and funding_requests(s,ts):
            continue
        if o["trigger"]:
            if (q["mark"]-o["trigger"])*side<0:
                continue
            o["trigger"]=0
            event(s,ts,sym,"已触发突破委托",price=q["mark"])
        previous=s["books"].get(sym)
        fresh=not previous or previous["seq"]!=q["seq"]
        book=deepcopy(q) if fresh else previous
        levels=book["asks" if side==1 else "bids"]
        target=min(p["qty"],o["remaining"]) if o["reduce"] else o["remaining"]
        qty,value,used=sweep(levels,target,side,o["limit"])
        if not qty:
            continue
        if not o["reduce"]:
            free=totals(s,books)["buyingPower"]
            if free is None:
                continue
            # Reserve the higher of actual collateral and original allocation,
            # including the immediate adverse mark-to-market.
            released=reserve(o)*qty/o["remaining"]
            upfront=value*(1/o["lev"]+FEE)
            adverse=max(0,side*(value-q["mark"]*qty))
            if (upfront+(adverse if o["mode"]=="cross" else 0)>free+released+1e-8 or
                    value/o["lev"]<=adverse+MAINT*q["mark"]*qty):
                s["orders"].remove(o)
                event(s,ts,sym,"报价变化后保证金不足，已撤销")
                continue
        result,price,fee=fill(s,o,qty,value,q,ts)
        for idx,size in used:
            levels[idx][1]-=size
        s["books"][sym]=book
        o["remaining"]-=qty
        done=o["remaining"]<=o["quantity"]*1e-10 or (o["reduce"] and sym not in s["positions"])
        if done:
            s["orders"].remove(o)
        slip=side*(price/levels[0][0]-1)*10000
        event(s,ts,sym,o["title"]+("成交" if done else "部分成交"),
              quantity=qty,price=price,levels=len(used),slip=max(0,slip),pnl=result,fee=fee)


def tick(s,books,feed,ts):
    settle(s,books,feed,ts)
    protect_and_liquidate(s,books,ts)
    match(s,books,ts)


def snapshot(s, sym, books, errors, ts, changed):
    metrics=totals(s,books)
    positions=[]
    for k,p in s["positions"].items():
        mark=books[k]["mark"] if k in books else None
        cushion,liq=health(p,mark,metrics) if mark else (None,None)
        positions.append(dict(p,mark=mark,pnl=pnl(p,mark) if mark else None,liq=liq,cushion=cushion))
    return dict(metrics=metrics,positions=positions,quote=books.get(sym),errors=errors,
                watched=sorted(watch(s)),orders=s["orders"],events=s["events"][:100],
                version=s["version"],symbol=sym,requests=funding_requests(s,ts),
                changed=changed,at=ts)


def handle(body):
    sym=body.get("symbol","BTCUSDT")
    market.validate(sym,"15m")
    op=body.get("action","view")
    with LOCK:
        previous=read()
        requested=watch(previous)|{sym}
    if market.DEMO_FEED is not None:
        feed=body.get("feed",{})
        if not isinstance(feed,dict) or any(k not in market.SYMBOLS for k in feed):
            raise SafeError("行情批次异常。")
    else:
        feed=fetch_public(previous,requested)
    with LOCK:
        s=read() if path().exists() else previous
        if op!="view" and body.get("version")!=s["version"]:
            raise SafeError("模拟账户已变化，刷新后重试。")
        ts=now()
        books,errors=quotes(s,feed,watch(s)|{sym},ts)
        if op=="reset":
            if body.get("confirm") is not True:
                raise SafeError("重置前需要确认。")
            s=blank()
            save(s)
            return snapshot(s,sym,books,{sym:errors[sym]} if sym in errors else {},ts,True)
        prior=deepcopy(s)
        tick(s,books,feed,ts)
        if s!=prior or not path().exists():
            save(s)
        if op!="view":
            if s["version"]!=prior["version"]:
                raise SafeError("已有委托或结算更新，请确认最新状态后重试。")
            action(s,body,sym,books,ts)
            match(s,books,ts)
            save(s)
        return snapshot(s,sym,books,errors,ts,prior["version"]!=s["version"])


def startup():
    """The public demo has no server-side fallback for missing browser quotes."""
    global WATCHER
    if market.DEMO_FEED is not None:
        return
    def run():
        while True:
            time.sleep(2)
            try:
                with LOCK:
                    if not path().exists():
                        continue
                    s=read()
                    symbols=watch(s)|set(funding_requests(s,now()))
                if not symbols:
                    continue
                feed=fetch_public(s,symbols)
                with LOCK:
                    s=read()
                    prior=deepcopy(s)
                    ts=now()
                    books,_=quotes(s,feed,watch(s)|symbols,ts)
                    tick(s,books,feed,ts)
                    if s!=prior:
                        save(s)
            except (SafeError,ValueError,TypeError,KeyError,ArithmeticError,OSError,IndexError):
                continue
    with LOCK:
        if not WATCHER or not WATCHER.is_alive():
            WATCHER=threading.Thread(target=run,name="margin-matcher",daemon=True)
            WATCHER.start()
