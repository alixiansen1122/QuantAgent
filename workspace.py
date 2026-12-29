"""Per-user research preferences, metering, reproducible evaluations and public feeds."""
import datetime as dt
import json
import math
import re
import statistics
import threading
import time
import urllib.request
from contextlib import contextmanager

import engine
import market
import research
import telemetry as log
from market import SafeError

LOCK = threading.RLock()
MODEL_LIMIT = 1000
REPORT_LIMIT = 1000
DEFAULT = dict(size=30, stop=3, take=6, maxDD=10, dayLoss=4,
               adapt=True, maxCalls=MODEL_LIMIT, maxCost=0, inRate=0, outRate=0)
UTC8 = dt.timezone(dt.timedelta(hours=8))
CALENDAR = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"


def read():
    path = log.DB.parent / "workspace.json" if log.DB else None
    data = json.loads(path.read_text(encoding="utf8")) if path and path.exists() else {}
    # Old workspaces persisted the default even if preferences were never edited.
    # Only migrate the exact legacy defaults. Preserve customized budgets and spend.
    if "reports" not in data and data.get("prefs") == dict(DEFAULT, maxCalls=40):
        data["prefs"]["maxCalls"] = MODEL_LIMIT
    today = dt.datetime.now(UTC8).date().isoformat()
    if data.get("day") != today:
        data.update(day=today, calls=0, reports=0, reported=0, inputs=0, outputs=0, cost=0, models={})
    data.setdefault("reports", 0)
    data.setdefault("prefs", DEFAULT.copy())
    data.setdefault("bench", [])
    return data


def write(data):
    if log.DB:
        path = log.DB.parent / "workspace.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf8")
        tmp.replace(path)


def reserve_report():
    """Count a new experiment once, independent of model calls and downloads."""
    with LOCK:
        data = read()
        if data["reports"] >= REPORT_LIMIT:
            raise SafeError(f"今日研报任务已达 {REPORT_LIMIT} 次上限，北京时间零点重置。仍可下载已有研报。")
        data["reports"] += 1
        write(data)


def settings(raw):
    if not isinstance(raw,dict) or set(raw) - DEFAULT.keys():
        raise SafeError("偏好字段异常。")
    prefs = {**DEFAULT, **raw}
    for key, value in prefs.items():
        if key=="adapt":
            if not isinstance(value,bool):
                raise SafeError("请核对偏好开关。")
            continue
        minimum = 0 if key in ("maxCost","inRate","outRate","maxCalls") else 1
        maximum = 100000 if key in ("maxCost","inRate","outRate") else MODEL_LIMIT if key=="maxCalls" else 100
        if type(value) not in (int,float) or not minimum<=value<=maximum:
            raise SafeError("研究参数或预算越界。")
    if int(prefs["maxCalls"])!=prefs["maxCalls"]:
        raise SafeError("请求上限须为整数。")
    if prefs["maxCost"] and not (prefs["inRate"] and prefs["outRate"]):
        raise SafeError("启用金额阈值前请设置输入与输出单价。")
    return prefs


def model_name(config):
    name = str(config.get("model",""))
    if not re.fullmatch(r"[a-zA-Z0-9_./:-]{1,60}",name) or name.startswith(("sk-","ghp_")):
        return "custom"
    return name


@contextmanager
def meter(config, event):
    """Reserve a request before dispatch, including failures. Never persist credentials."""
    if not log.DB:
        yield
        return
    name = model_name(config)
    with LOCK:
        d = read()
        prefs = d["prefs"]
        if d["calls"] >= prefs["maxCalls"]:
            raise SafeError("已达到当日模型调用次数上限。")
        if prefs["maxCost"] and d["cost"] >= prefs["maxCost"]:
            raise SafeError("已达到当日模型估算费用阈值。")
        d["calls"]+=1
        stats = d["models"].setdefault(name,dict(calls=0,ok=0,duration=0,reported=0,inputs=0,outputs=0,cost=0))
        stats["calls"]+=1
        write(d)
        day=d["day"]
    success=False
    started=time.monotonic()
    try:
        yield
        success=True
    finally:
        with LOCK:
            d=read()
            if d["day"]==day:
                stats=d["models"][name]
                stats["ok"]+=int(success)
                stats["duration"]+=round((time.monotonic()-started)*1000)
                a,b=event.get("input"),event.get("output")
                if a is not None and b is not None:
                    for row in (d,stats):
                        row["inputs"]+=a
                        row["outputs"]+=b
                        row["reported"]+=1
                        row["cost"]+=(a*prefs["inRate"]+b*prefs["outRate"])/1e6
                write(d)


def preferences(body):
    import desk
    with LOCK:
        d=read()
        if body.get("action")=="save":
            d["prefs"]=settings(body["prefs"])
            write(d)
    d["reportLimit"] = REPORT_LIMIT
    sym=body.get("symbol","BTCUSDT")
    market.validate(sym,"1h")
    past=[x for x in desk.journal() if x["symbol"]==sym][:8]
    negatives=[x for x in past if not x.get("passed")]
    values=[x["net"] for x in past if x.get("net") is not None]
    base=d["prefs"]
    shrink=base["adapt"] and len(negatives)>=2 and len(negatives)*2>=len(past)
    d["memory"]=dict(symbol=sym,n=len(past),blocked=len(negatives),
                     median=round(statistics.median(values),3) if values else None,
                     notes=list(dict.fromkeys(x["text"][:160] for x in negatives))[:3],
                     size=max(1,round(.5*base["size"],2)) if shrink else base["size"],adapted=shrink)
    return d


def benchmark(body):
    import designer
    import discovery
    cfg=body.get("config")
    if cfg and body.get("confirm") is not True:
        raise SafeError("请确认评测调用次数。")
    base=dict(engine.DEFAULT,period="1h",size=30,stop=3,take=6,side="both")
    version=body.get("version","B")
    if version not in ("A","B"):
        raise SafeError("未识别提示词版本。")
    # Repeat the first task to distinguish reproducibility from accuracy.
    trials=[]
    for i in (0,4,8,0):
        q, expected=discovery.CASES[i]
        log.emit("step",f"第 {len(trials)+1}/4 次 · {q}")
        start=log.ms()
        result=None
        status="正常"
        try:
            if cfg:
                result=designer.model_fields(cfg,base,q,version)
            else:
                result=designer.draft({"text":q,"spec":base})["spec"]
        except SafeError:
            status="服务不可用或已达上限"
        except (ValueError,KeyError,TypeError,AttributeError,ArithmeticError):
            status="格式错误"
        trials.append(dict(question=q,expected=expected,actual=result,match=result=={**base,**expected},
                           ms=log.ms()-start,status=status))
        if status=="服务不可用或已达上限":
            break
    out=dict(model=model_name(cfg) if cfg else "本地规则",version=version if cfg else "规则",at=log.ms(),
             trials=trials,accuracy=sum(t["match"] for t in trials)*25,mean=round(statistics.mean(t["ms"] for t in trials)),
             stable=trials[0]["actual"]==trials[-1]["actual"] if len(trials)==4 and trials[0]["actual"] else None)
    with LOCK:
        d=read()
        d["bench"]=[out]+d["bench"][:11]
        write(d)
    return out


def tools(body):
    import mcp_server
    name=body.get("name")
    defs=mcp_server.definitions(None)
    if not name:
        return {"definitions":defs,"version":mcp_server.VERSION}
    if name not in {x["name"] for x in defs}:
        raise SafeError("仅可试运行公开只读行情工具。")
    sym=body["symbol"]
    per=body["period"]
    snap=market.load_market(sym,per,True)
    return mcp_server.run_tools({"market":snap},[name])[0]


def calendar():
    def request():
        req=urllib.request.Request(CALENDAR,headers={"User-Agent":"QuantAgent/1.0"})
        try:
            with urllib.request.build_opener(market.NoRedirect).open(req,timeout=5) as res:
                data=json.loads(res.read(900000))
            return sorted([dict(at=int(dt.datetime.fromisoformat(x["date"]).timestamp()*1000),
                                currency=x["country"],title=x["title"][:140],impact=x["impact"],
                                previous=x.get("previous",""),forecast=x.get("forecast",""))
                           for x in data[:300]],key=lambda x:x["at"])
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            raise SafeError("本周经济日历暂不可用，稍后再试。") from None
    return {"items":research.memo(("macro-calendar",),3600,request)}


def stocks(body):
    code=str(body.get("code",""))
    us=bool(re.fullmatch(r"us[A-Z]{1,6}\.(OQ|N)",code))
    if not us and not re.fullmatch(r"(?:sh6|sz[03])\d{5}",code):
        raise SafeError("请选择支持的股票代码。")
    raw=body["bars"]
    if not isinstance(raw,list) or not 130<=len(raw)<=600:
        raise SafeError("至少需要 130 根日线，最多 600 根。")
    bars=[]
    today=dt.datetime.now(dt.timezone(dt.timedelta(hours=-5)) if us else UTC8).date()
    for r in raw:
        date=dt.date.fromisoformat(r[0])
        if date>=today:
            continue
        ts=int(dt.datetime.combine(date,dt.time.min,tzinfo=UTC8).timestamp()*1000)
        op,cl,hi,lo,vol=map(float,r[1:6])
        if (bars and ts<=bars[-1][0]) or not 0<lo<=min(op,cl)<=max(op,cl)<=hi<1e8 or not 0<=vol<=1e17:
            raise SafeError("请检查交易日顺序与价格。")
        bars.append([ts,op,hi,lo,cl,vol,ts+86399999])
    if len(bars)<120:
        raise SafeError("已收盘的交易日不足。")
    raw=body.get("params",{})
    p=engine.spec(dict(kind=raw.get("kind","ma"),size=raw.get("size",60),
                       fee=raw.get("fee",5),slip=raw.get("slip",3),period="1d",
                       side="long",fast=raw.get("fast",7),slow=raw.get("slow",25),count=len(bars)))
    result=engine.simulate(bars,p)
    return dict(code=code,last=bars[-1][4],at=bars[-1][0],count=len(bars),
                prices=[[b[0],b[4]] for b in bars],curve=result["curve"],
                trades=result["trades"][-20:],net=result["net"],matched=result["matched"],
                draw=result["draw"],total=result["total"],fees=result["fees"])


def handle(path,body):
    route=path[5:]
    with log.group(),log.span(route,route):
        return {"workspace":preferences,"mcp":tools,"calendar":lambda _:calendar(),
                "stocks":stocks,"benchmark":benchmark}[route](body)
