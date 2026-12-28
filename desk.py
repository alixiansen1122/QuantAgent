"""Research desk, validation, factor analysis and persistent decision reviews."""
import hashlib
import json
import math
import random
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from statistics import fmean, pstdev

import arena
import discovery
import engine
import market
import paper
import research
import team
import telemetry as log
from market import SafeError

LOCK = threading.RLock()
APPROVALS = {}
POOL = ThreadPoolExecutor(4)


def memories(entry=None):
    path = paper.FILE.parent / "memories.json"
    with LOCK:
        rows = json.loads(path.read_text(encoding="utf8")) if path.exists() else []
        if entry:
            rows = [dict(entry, at=log.ms())] + rows[:119]
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(rows, ensure_ascii=False, allow_nan=False), encoding="utf8")
            tmp.replace(path)
        return rows


def journal():
    items = list(memories())
    for run in log.history(16,False):
        for r in run.get("results",[]):
            if run["kind"] != "experiment" or not r.get("spec"):
                continue
            items.append(dict(at=run["updated"], symbol=r["symbol"], title="样本外验证",
                text="；".join(r["reasons"]) or "验证及成本压力通过，仍须检查最新行情。",
                net=r["validation"]["net"], spec=r["spec"], passed=r["eligible"]))
    with arena.LOCK:
        for s in arena.read().values():
            for order in s["orders"][:30]:
                if order.get("exit"):
                    items.append(dict(at=order["exit"],symbol=s["p"]["symbol"],title="模拟平仓",
                        text=s["name"]+" · "+order["reason"],net=order["pct"],spec=s["p"],
                        passed=order["net"]>0))
    return sorted(items,key=lambda x:x["at"],reverse=True)[:120]


def corr(x,y):
    a,b = fmean(x),fmean(y)
    den = pstdev(x)*pstdev(y)
    if den < 1e-15:
        return None
    return round(max(-1,min(1,fmean((i-a)*(j-b) for i,j in zip(x,y,strict=True))/den)),4)


def ranks(values):
    indices=sorted(range(len(values)),key=values.__getitem__)
    result=[0]*len(values)
    i=0
    while i<len(indices):
        j=i+1
        while j<len(indices) and values[indices[j]]==values[indices[i]]:
            j+=1
        for ix in indices[i:j]:
            result[ix]=(i+j-1)/2
        i=j
    return result


def factors(rows):
    c=[float(b[4]) for b in rows]
    v=[float(b[5]) for b in rows]
    rets=[b/a-1 for a,b in zip(c,c[1:])]
    data={k:[] for k in ("20 期动量","20 期波动率","相对成交量","日内振幅","短期反转")}
    for i in range(20,len(c)):
        row=rows[i]
        for vec,val in zip(data.values(),[
            c[i]/c[i-20]-1,pstdev(rets[i-20:i]),v[i]/max(fmean(v[i-20:i]),1e-12),
            (float(row[2])-float(row[3]))/float(row[1]),1-c[i]/c[i-3]]):
            vec.append(val)
    out=[]
    for name,x in data.items():
        decay=[]
        for h in (1,3,6,12):
            y=[c[i+h]/c[i]-1 for i in range(20,len(c)-h)]
            decay.append(corr(x[:-h],y))
            if h==1:
                rank=corr(ranks(x[:-1]),ranks(y))
                n=len(y)
        out.append(dict(name=name.replace("日内","单根"),ic=decay[0],rank=rank,decay=decay,n=n))
    return out


def risk_stats(rets,period):
    # Loss quantile and expected shortfall, reported as signed losses in percent.
    n=len(rets)
    k=max(1,math.ceil(n*.05))
    bottom=sorted(rets)[:k]
    scale=365*86400000/engine.STEPS[period]
    equity=peak=1
    worst=span=age=0
    for r in rets:
        equity*=1+r
        peak=max(peak,equity)
        age=age+1 if equity<peak else 0
        worst=max(worst,1-equity/peak)
        span=max(span,age)
    enough=n>=30 and n/scale>=7/365
    ann=None
    if enough and equity>0 and abs(math.log(equity)*scale/n)<20:
        ann=round(100*math.expm1(math.log(equity)*scale/n),3)
    vol=pstdev(rets)
    downside=math.sqrt(fmean(min(x,0)**2 for x in rets))
    def ratio(d):
        return round(fmean(rets)/d*math.sqrt(scale),3) if enough and d>1e-12 else None
    return dict(var=round(-bottom[-1]*100,4),cvar=round(-fmean(bottom)*100,4),tail=k,
                vol=round(vol*100*math.sqrt(scale),2) if enough else None,span=span,
                dd=round(worst*100,4),annual=ann,calmar=round(ann/(100*worst),3) if ann is not None and worst else None,
                sortino=ratio(downside),sharpe=ratio(vol),net=round(100*(equity-1),3))


def bootstrap(rets):
    rng=random.Random(42)
    paths=[]
    horizon=min(100,len(rets))
    for _ in range(300):
        series=[]
        while len(series)<horizon:
            i=rng.randrange(len(rets)-4)
            series.extend(rets[i:i+5])
        paths.append((math.prod(1+r for r in series[:horizon])-1)*100)
    paths.sort()
    return dict(horizon=horizon,interval=[round(paths[ix],3) for ix in (14,149,284)],
                negative=round(sum(x<0 for x in paths)/3,2))


def walk(rows,p):
    # Each forward segment is scored only after training on strictly earlier bars.
    trials=[]
    for k in range(3):
        start=len(rows)*(4+k)//7
        end=len(rows)*(5+k)//7
        if start <= p["slow"]+15:
            continue
        candidates=[dict(p,fast=max(2,min(p["slow"]-1,round(p["fast"]*m)))) for m in (.65,1,1.35)]
        def score(x):
            r=engine.simulate(rows[:start],x)
            return r["net"]-r["draw"]*.5
        best=max(candidates,key=score)
        test=engine.simulate(rows[:end],best,start)
        stress=engine.simulate(rows[:end],dict(best,fee=min(100,p["fee"]*2),slip=min(100,p["slip"]*2+1)),start)
        trials.append(dict(fast=best["fast"],slow=best["slow"],start=test["start"],end=test["end"],
                           net=test["net"],draw=test["draw"],stress=stress["net"],total=test["total"]))
    return trials


def risk(b):
    p=engine.spec(b["spec"])
    if p["count"]>3000:
        raise SafeError("风险研究单次最多 3,000 根。")
    weights=b.get("weights",{p["symbol"]:100})
    if not isinstance(weights,dict) or not weights or any(
        k not in market.SYMBOLS or type(v) not in (int,float) or not 0<v<=100 for k,v in weights.items()
    ):
        raise SafeError("请选择合约并输入正权重。")
    if abs(sum(map(float,weights.values()))-100)>.001:
        raise SafeError("组合权重合计须为 100%。")
    log.emit("step","对齐合约与已收盘行情")
    symbols=list(weights)
    frames={s:POOL.submit(research.bars,s,p["period"],p["count"]) for s in set(symbols+[p["symbol"]])}
    data={s:f.result() for s,f in frames.items()}
    common=sorted(set.intersection(*({r[6] for r in seq} for seq in data.values())))
    if len(common)<max(120,p["slow"]+60) or any(
        t2-t1!=engine.STEPS[p["period"]] for t1,t2 in zip(common,common[1:])
    ):
        raise SafeError("各合约完整重叠窗口不足，请检查行情或扩大样本。")
    # The strategy needs a warm-up. Measure both legs from the same close
    # immediately before the first tradable bar, even if a feed lags.
    aligned=set(common)
    rows=[r for r in data[p["symbol"]] if r[6] in aligned]
    result=engine.simulate(rows,p)
    values=[engine.START]+[x[1] for x in result["curve"]]
    rets=[y/x-1 if x else 0 for x,y in zip(values,values[1:])]
    log.emit("step","计算历史尾部损失与分块重采样")
    prices={s:{r[6]:float(r[4]) for r in data[s]} for s in symbols}
    dates=common[p["slow"]-1:]
    series=[[prices[s][y]/prices[s][x]-1 for x,y in zip(dates,dates[1:])] for s in symbols]
    mix=[sum(r*float(weights[k])/100 for r,k in zip(group,symbols)) for group in zip(*series)]
    log.emit("step","计算五项因子的时间序列 IC 和滚动验证")
    return dict(spec=p,symbols=symbols,weights=weights,overlap=len(mix),start=dates[0],end=dates[-1],strategyEnd=rows[-1][6],
                matrix=[[corr(x,y) for y in series] for x in series],portfolio=risk_stats(mix,p["period"]),
                strategy=risk_stats(rets,p["period"]),worst=result["lossStreak"],fees=result["fees"],
                factors=factors(rows),folds=walk(rows,p),mc=bootstrap(rets))


def desk():
    state=paper.handle({"action":"view","symbol":"BTCUSDT"})
    book=arena.snapshot()["items"]
    equity=sum(r["equity"] for r in book)
    gross=sum(abs(r["account"]["qty"]*(r["mark"] or r["account"]["entry"])) for r in book)
    jobs=log.history(8)
    return dict(wallet=state["wallet"],equity=state["equity"],available=state["available"],
                positions=len(state["positions"]),openOrders=len(state["orders"]),fees=state["stats"]["fees"],
                count=len(book),active=sum(r["status"]=="running" for r in book),
                halted=sum(r["status"]=="halted" for r in book),exposure=round(100*gross/equity,2) if equity else 0,
                watched=list(set(state["positions"])|{o["symbol"] for o in state["orders"]}),
                arenaEquity=equity,latest=jobs[:3],events=journal()[:4],at=log.ms())


def sample_id(rows):
    return hashlib.sha256(json.dumps(rows,allow_nan=False,separators=(",",":")).encode()).digest()


def debate(b):
    p=engine.spec(b["spec"])
    sym=p["symbol"]
    log.emit("step","研究员 · 分离训练与验证区间")
    rows=research.bars(sym,p["period"],p["count"])
    split=int(len(rows)*.7)
    if split<=p["slow"]+6:
        raise SafeError("请扩大样本窗口后再做留出验证。")
    val,stress,full=discovery.validate(rows,p,split)
    signal=full["signal"]
    log.emit("step","新闻与历史决策 · 检查相同合约")
    prev=[r for r in journal() if r["symbol"]==sym][:4]
    news=team.news_agent(sym,None)
    good=[f"验证期净收益 {val['net']:+.2f}%，对照等仓位持有 {val['matched']:+.2f}%。",
          f"策略状态为{signal}，完成 {val['total']} 笔往返。"]
    bad=[f"验证期回撤 {val['draw']:.2f}%，费用压力情景收益 {stress['net']:+.2f}%。",
         f"近期直接相关消息 {news['facts'].get('direct',0)} 条，事件后大幅波动 {news['facts'].get('volatile',0)} 次。"]
    reasons=[]
    if val["net"]<=max(0,val["matched"]): reasons.append("验证收益未超过现金和等仓位持有")
    if val["total"]<3: reasons.append("验证期往返少于三笔")
    if stress["net"]<=0: reasons.append("提高成交成本后未盈利")
    if not all(p[s]>0 for s in ("dayLoss","maxDD","stop","take")): reasons.append("须同时启用止损、止盈、日亏和最大回撤上限")
    if any(s["reason"] for s in (val,stress,full)): reasons.append("历史风控触发")
    if news["facts"].get("missing") or news["facts"].get("volatile"): reasons.append("新闻窗口不足或出现大幅波动")
    if not 0<log.ms()-rows[-1][6]<=engine.STEPS[p["period"]]: reasons.append("历史快照，等待最新收盘数据")
    try:
        paper.fresh_quotes(sym)
    except (SafeError,KeyError,OSError):
        reasons.append("没有新鲜盘口")
    evidence=dict(symbol=sym,validation=val,stress=stress,previous=[x["text"][:120] for x in prev],
                  news=news["facts"],signal=signal)
    cfg=b.get("config")
    log.emit("step","多方与空方 · 并行审阅同一份证据")
    jobs=[POOL.submit(copy_context().run,team.interpret,cfg,role,evidence) for role in
          ("多方，列出支持该策略继续模拟的证据及反例","空方，质疑过拟合、成交成本和下行风险")]
    bull,bear=[j.result() for j in jobs]
    log.emit("step","风控官 · 汇总异议并复核模拟权限")
    if cfg:
        chair=team.interpret(cfg,"主持人，对照多空双方异议指出分歧，遵守风控限制",
                             dict(bull=bull or good,bear=bear or bad,blocked=reasons))
    else:
        chair=None
    verdict="暂缓自动模拟" if reasons else "可进入自动模拟"
    item=dict(title=verdict,symbol=sym,spec=p,net=val["net"],passed=not reasons,
              text="；".join(reasons) or "留出及成本压力验证通过，等待手动授权。")
    memories(item)
    ref=None
    with LOCK:
        for key in list(APPROVALS):
            if APPROVALS[key][0]<time.monotonic(): APPROVALS.pop(key,None)
        if not reasons:
            ref=secrets.token_hex(16)
            if len(APPROVALS)>=32: APPROVALS.pop(next(iter(APPROVALS)))
            APPROVALS[ref]=(time.monotonic()+180,p,rows[-1][6],sample_id(rows))
    return dict(good=good,bad=bad,bull=bull,bear=bear,chair=chair,verdict=verdict,model=bool(cfg),
                reasons=reasons,news=news["text"],prev=prev,proof=ref,spec=p,end=rows[-1][6],signal=signal)


def automate(body):
    if body.get("confirm") is not True:
        raise SafeError("需要确认后才可启动模拟。")
    with LOCK:
        ticket=APPROVALS.pop(body.get("proof"),None)
    if not ticket or ticket[0]<time.monotonic():
        raise SafeError("授权凭证已用或过期，请重新评审。")
    _,p,cut,digest=ticket
    if engine.spec(body["spec"],True)!=p:
        raise SafeError("参数已变化，请重新评审。")
    if not 0<log.ms()-cut<=engine.STEPS[p["period"]]:
        raise SafeError("已发生换线，请重新评审。")
    rows=research.bars(p["symbol"],p["period"],p["count"])
    if sample_id(rows)!=digest:
        raise SafeError("样本发生变化，请重新评审。")
    result=arena.validate(p,rows=rows)
    paper.fresh_quotes(p["symbol"])
    if time.monotonic()>ticket[0] or log.ms()-cut>engine.STEPS[p["period"]]:
        raise SafeError("评审已过期，请重新评审。")
    with arena.LOCK:
        if sum(r["status"]=="running" for r in arena.read().values())>=8:
            raise SafeError("运行策略已满。")
        row=arena.create(dict(proof=result["proof"],spec=p,name="投研 · "+engine.NAMES[p["kind"]]))
        arena.control(dict(id=row["id"],version=0,cmd="start"))
    return row


def handle(path, body):
    with log.group(),log.span(path[5:],"desk"):
        if path=="/api/desk": return desk()
        if path=="/api/memory": return {"items":journal()}
        if path=="/api/debate": return debate(body)
        if path=="/api/risk": return risk(body)
        return automate(body)
