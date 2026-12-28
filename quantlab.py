"""Closed-bar cross-sectional research and a separate long-only paper basket."""
import json
import math
import os
import secrets
import subprocess
import sys
import threading
import time
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import fmean, pstdev

import engine
import market
import paper
import research
import telemetry as log
from desk import ranks, sample_id
from market import SYMBOLS, SafeError

POOL = ThreadPoolExecutor(6)
LOCK = threading.RLock()
RUNS = {}
BOOSTERS = {"builtin":"内置 GBDT", "lightgbm":"LightGBM", "xgboost":"XGBoost"}
NATIVE_SLOT = threading.BoundedSemaphore(1)
DEFAULT = {
    "booster": "builtin",
    "period": "1h", "count": 500, "top": 2, "fee": 5, "slip": 2,
    "policy": "clock", "every": 12, "band": 5, "exposure": 75, "drawLimit": 12,
    "factors": [35, 30, 20, 15, 0], "mix": [40, 25, 15, 20],
}
FACTORS = ["20 期动量", "低波动", "相对量能", "3 期反转", "低资金费率"]
SLEEVES = ["多因子", "双均线", "RSI 回归", "梯度提升树"]
STATES = ["震荡", "趋势", "高波动"]
N = len(SYMBOLS)
ZERO = [0.0] * N


def settings(raw):
    if not isinstance(raw, dict):
        raise SafeError("组合配置格式错误。")
    if "model" in raw or "trees" in raw:
        raise SafeError("仅支持用当前历史样本训练，不接收外部模型。")
    p = {k: raw.get(k, v) for k, v in DEFAULT.items()}
    if not isinstance(p["booster"], str) or p["booster"] not in BOOSTERS:
        raise SafeError("请选择内置 GBDT、LightGBM 或 XGBoost。")
    if p["period"] not in engine.STEPS or p["policy"] not in ("clock", "signal", "band"):
        raise SafeError("周期或调仓规则无效。")
    for key, low, high in (("count", 180, 1000), ("every", 1, 120), ("band", 1, 50),
                           ("top", 1, N), ("fee", 0, 100), ("slip", 0, 100),
                           ("drawLimit", 1, 80), ("exposure", 1, 100)):
        if type(p[key]) is not int or not low <= p[key] <= high:
            raise SafeError("请检查参数的整数范围。")
    for key in ("factors", "mix"):
        vector = p[key]
        if (not isinstance(vector, list) or len(vector) != len(DEFAULT[key])
                or any(type(x) is not int or not 0 <= x <= 100 for x in vector)
                or sum(vector) != 100):
            raise SafeError("因子与策略的权重应各自合计 100%。")
    return p


def aligned(p):
    jobs = [POOL.submit(research.bars, s, p["period"], p["count"]) for s in SYMBOLS]
    tables = []
    step = engine.STEPS[p["period"]]
    now = log.ms()
    for job in jobs:
        bars = job.result()
        if len(bars) != p["count"] or any(
            r[6] >= now or r[6] - r[0] + 1 != step or (i and bars[i-1][6]+1 != r[0])
            for i, r in enumerate(bars)
        ):
            raise SafeError("行情未收盘、重复或不连续，已中止计算。")
        for r in bars:
            o, h, l, c, v = map(float, r[1:6])
            if not (0 < l <= min(o,c) <= max(o,c) <= h < 1e18 and 0 <= v < 1e18):
                raise SafeError("存在无效 OHLCV 数据。")
        tables.append({r[6]: r for r in bars})
    dates = sorted(set.intersection(*(set(t) for t in tables)))
    if len(dates) < max(180, p["count"] - 2):
        raise SafeError("六个合约的有效区间不一致，请重试或检查行情源。")
    return [[table[t] for t in dates] for table in tables]


def funding_curve(data, rows, sym):
    # Only settled events strictly earlier than each close are observable.
    if not isinstance(data, list) or len(data) > 1000:
        raise SafeError("缺少资金费率历史，请将其权重调为 0。")
    points = {}
    for event in data:
        if not isinstance(event, dict) or event.get("symbol") != sym:
            raise SafeError("资金费率的合约不匹配。")
        t, value = int(event["fundingTime"]), float(event["fundingRate"])
        if not -1 <= value <= 1 or t in points:
            raise SafeError("费率数值异常或重复。")
        points[t] = value
    times = sorted(points)
    result = []
    for i, row in enumerate(rows):
        j = bisect_right(times, row[6]-1)-1
        if j < 0 or row[6]-times[j] > 12*3_600_000:
            if i >= 20:
                raise SafeError("费率历史覆盖不足，请缩短样本或将其权重调为 0。")
            result.append(0.0)
        else:
            result.append(points[times[j]])
    return result


def rates_for(p, data, supplied):
    if not p["factors"][-1]:
        return [None]*N
    events = supplied if isinstance(supplied, dict) else {}
    if market.DEMO_FEED is None:
        requests = {s: POOL.submit(market.fetch, market.BASE + "/fapi/v1/fundingRate?symbol=" + s + "&limit=1000")
                    for s in SYMBOLS}
        events = {s: j.result() for s,j in requests.items()}
    return [funding_curve(events.get(s), data[i], s) for i,s in enumerate(SYMBOLS)]


def series(rows, funding=None):
    close = [float(r[4]) for r in rows]
    volume = [float(r[5]) for r in rows]
    returns = [0] + [y/x-1 for x,y in zip(close, close[1:])]
    features = [None]*20
    regimes = [None]*20
    trend = engine.regimes(rows)
    for i in range(20,len(rows)):
        vol = pstdev(returns[i-19:i+1])
        base = fmean(volume[i-20:i])
        x = [close[i]/close[i-20]-1, -vol, volume[i]/base if base else 0,
             1-close[i]/close[i-3]]
        if funding is not None:
            x.append(-funding[i])
        features.append(x)
        elevated = i >= 60 and vol > 1.5*pstdev(returns[i-59:i+1])
        regimes.append(2 if elevated else int(trend[i]=="trend"))
    return features, regimes


def corr(x,y):
    a,b = fmean(x), fmean(y)
    dx,dy = [u-a for u in x], [v-b for v in y]
    denom = math.sqrt(sum(t*t for t in dx) * sum(t*t for t in dy))
    return max(-1,min(1,sum(u*v for u,v in zip(dx,dy))/denom)) if denom>1e-14 else None


def composite(features, weights):
    # Cross-sectional ranks cannot see a later observation. Ties get midranks.
    return [sum(w*r/(N-1) for w,r in zip(weights, row))
            for row in zip(*(ranks(col) for col in zip(*features)))]


def statistics(panel, closes, start):
    result = []
    labels = FACTORS[:len(panel[start][0])-1] + ["综合评分"]
    for col,label in enumerate(labels):
        groups = [[], [], []]
        decay = []
        for h in (1,3,6,12):
            sample = []
            for i in range(start, len(panel)-h):
                x = [v[col] for v in panel[i]]
                y = [c[i+h]/c[i]-1 for c in closes]
                r = corr(x,y)
                if r is None:
                    continue
                sample.append(r)
                if h==1:
                    # Split six coins into three pairs. Ties on a boundary share
                    # their expected group return instead of a symbol-order bias.
                    by_rank = sorted(x)
                    tied = {v:fmean(b for a,b in zip(x,y) if a==v) for v in set(x)}
                    for g in range(3):
                        groups[g].append(fmean(tied[v] for v in by_rank[g*2:g*2+2]))
            decay.append(round(fmean(sample),4) if sample else None)
            if h==1:
                n = len(sample)
                std = pstdev(sample) if n else 0
                icir = round(fmean(sample)/std,4) if std>1e-12 else None
        result.append(dict(name=label, decay=decay, n=n, icir=icir,
                           groups=[round(100*fmean(g),5) if g else None for g in groups]))
    return result


def fit(samples, trees=18):
    """Squared-error gradient boosting with depth-one CART trees and shrinkage."""
    xs, ys = zip(*samples)
    n = len(ys)
    mean = fmean(ys)
    err = [v-mean for v in ys]
    splits = []
    for j, column in enumerate(zip(*xs)):
        order = sorted(range(n), key=column.__getitem__)
        points = sorted({column[k] for k in order})
        if len(points) < 2:
            continue
        cutoffs = {points[min(len(points)-2, int(len(points)*k/16))] for k in range(1,16)}
        stops = {i for i in range(10,n-9) if column[order[i-1]] in cutoffs
                 and column[order[i-1]] < column[order[i]]}
        if stops:
            splits.append((j,column,order,stops))
    forest = []
    for _ in range(trees):
        best = None
        total = sum(err)
        for j,column,order,stops in splits:
            left = 0
            for i,k in enumerate(order,1):
                left += err[k]
                if i not in stops:
                    continue
                right = total-left
                gain = left*left/i + right*right/(n-i) - total*total/n
                if gain > 1e-15 and (best is None or gain > best[0]):
                    best = (gain,j,column[k],.15*left/i,.15*right/(n-i))
        if not best:
            break
        _,j,t,a,b = best
        forest.append((j,t,a,b))
        err = [e-(a if x[j]<=t else b) for e,x in zip(err,xs)]
    return mean,forest


def predict(model,x):
    return model[0]+sum(a if x[j]<=t else b for j,t,a,b in model[1])


def _native_stumps(name,samples):
    """Child only. Export native stumps to the same numerical format as fit()."""
    import numpy as np

    xs, ys = zip(*samples)
    x, y = np.asarray(xs,dtype="float64"), np.asarray(ys,dtype="float64")
    if (x.ndim!=2 or x.shape[1] not in (4,5) or not 1<=len(y)<=4200
            or not np.isfinite(x).all() or not np.isfinite(y).all()):
        raise ValueError("bad training sample")
    stumps = []
    if name=="lightgbm":
        import lightgbm as lgb

        config = dict(objective="regression", num_threads=1, deterministic=True,
                      force_col_wise=True, verbosity=-1, max_depth=1, num_leaves=2,
                      min_data_in_leaf=10, max_bin=32, learning_rate=.15, seed=42)
        native = lgb.train(config, lgb.Dataset(x,label=y), num_boost_round=18)
        base = 0.0  # LightGBM includes the starting score in the first tree.
        for info in native.dump_model()["tree_info"]:
            node = info["tree_structure"]
            if "leaf_value" in node:
                stumps.append((0,0,node["leaf_value"],node["leaf_value"]))
            else:
                if node["decision_type"]!="<=":
                    raise ValueError("unexpected split")
                stumps.append((node["split_feature"],float(node["threshold"]),
                               node["left_child"]["leaf_value"],node["right_child"]["leaf_value"]))
        reference = native.predict(x,num_threads=1)
    elif name=="xgboost":
        import xgboost as xgb

        base = float(np.float32(fmean(ys)))
        config = dict(objective="reg:squarederror", nthread=1, max_depth=1,
                      tree_method="hist", min_child_weight=10, max_bin=32, eta=.15,
                      seed=42, base_score=base, verbosity=0)
        dm = xgb.DMatrix(x,label=y,nthread=1)
        native = xgb.train(config,dm,num_boost_round=18)
        for tree in native.get_dump(dump_format="json"):
            node = json.loads(tree)
            if "leaf" in node:
                stumps.append((0,0,node["leaf"],node["leaf"]))
            else:
                leaves = {c["nodeid"]:c["leaf"] for c in node["children"]}
                col = int(node["split"].removeprefix("f"))
                # XGBoost compares float32(x) < threshold. Convert that boundary
                # to float64(x) <= cutoff, including ties rounded to even.
                threshold = np.float32(node["split_condition"])
                prev = np.nextafter(threshold,np.float32(-np.inf))
                cutoff = (float(prev)+float(threshold))/2
                if np.float32(cutoff)>=threshold:
                    cutoff = math.nextafter(cutoff,-math.inf)
                stumps.append((col,cutoff,leaves[node["yes"]],leaves[node["no"]]))
        reference = native.predict(dm)
    else:
        raise ValueError("unknown training backend")
    model = [base,stumps]
    error = max(abs(predict(model,row)-float(value)) for row,value in zip(xs,reference,strict=True))
    if not math.isfinite(error) or error > 1e-7*max(1,max(abs(float(v)) for v in reference)):
        raise ValueError("export disagrees with native prediction")
    return model,error


def native_fit(name,samples):
    """Never pass model objects, files, request secrets or holdout rows to a trainer."""
    if name not in ("lightgbm","xgboost"):
        raise SafeError("训练后端无效。")
    label = BOOSTERS[name]
    if not NATIVE_SLOT.acquire(blocking=False):
        raise SafeError("已有模型在训练，请稍后重试。")
    try:
        env = {k:v for k,v in os.environ.items() if k.upper() in {
            "PATH","HOME","LANG","SYSTEMROOT","USERPROFILE","TEMP","TMP","LOCALAPPDATA",
            "PROGRAMFILES","WINDIR","SYSTEMDRIVE","PYTHONPATH","LD_LIBRARY_PATH"
        }}
        env.update(OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",MKL_NUM_THREADS="1",
                   NUMEXPR_NUM_THREADS="1",BLIS_NUM_THREADS="1")
        with log.span(label+" 单线程训练","quantlab"):
            proc = subprocess.run(
                [sys.executable,"-X","utf8",str(Path(__file__).resolve()),"--train",name],
                input=json.dumps(samples,allow_nan=False).encode(),stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,env=env,timeout=25,check=False,
                creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        if proc.returncode==22:
            raise SafeError(f"当前环境缺少可用的 {label} 依赖，请安装 numpy、scipy 和 {name}，或改用内置 GBDT。")
        if proc.returncode or len(proc.stdout)>16384:
            raise ValueError("training failed")
        model,error = json.loads(proc.stdout)
        if (len(model)!=2 or not math.isfinite(model[0]) or len(model[1])>18
                or not math.isfinite(error) or any(
                    type(j)!=int or not 0<=j<len(samples[0][0]) or
                    not all(math.isfinite(v) for v in (t,a,b)) for j,t,a,b in model[1])):
            raise ValueError("unexpected exported model")
        return model
    except subprocess.TimeoutExpired:
        raise SafeError(f"{label} 训练超时，请减少样本或改用内置 GBDT。") from None
    except (OSError,ValueError,TypeError,IndexError,OverflowError):
        raise SafeError(f"{label} 训练或预测核验失败。请检查数据或改用内置 GBDT。") from None
    finally:
        NATIVE_SLOT.release()


def allocation(values, limit, threshold=None):
    candidates = [v for v in values if threshold is None or v > threshold]
    if not candidates:
        return ZERO.copy()
    count = min(limit,len(candidates))
    cutoff = sorted(candidates,reverse=True)[count-1]
    tied = (count-sum(v>cutoff for v in values))/values.count(cutoff)
    return [(1 if v>cutoff else tied if v==cutoff else 0)/count for v in values]


def signals(data, rates, p, model=None):
    n = len(data[0])
    cut = int(.7*n)
    fs,rs = zip(*(series(rows, rates[k]) for k,rows in enumerate(data)))
    close = [[float(r[4]) for r in rows] for rows in data]
    opens = [[float(r[1]) for r in rows] for rows in data]
    panel = [None]*20
    for t in range(20,n):
        cross = [v[t] for v in fs]
        scores = composite(cross,p["factors"])
        panel.append([a+[b] for a,b in zip(cross,scores)])
    # The last training label closes at cut-1, before the first OOS open.
    examples = [(panel[i-1][j][:-1], close[j][i]/opens[j][i]-1)
                for i in range(21,cut) for j in range(N)]
    if model is None:
        name = p.get("booster","builtin")
        model = fit(examples) if name=="builtin" else native_fit(name,examples)
    rules = [[engine.signals(rows, dict(engine.DEFAULT,kind=k)) for rows in data]
             for k in ("ma","rsi")]
    targets,parts,forecast = {},{},{}
    for i in range(24,n):
        y = [predict(model,x[:-1]) for x in panel[i]]
        forecast[i] = y
        sleeves = [allocation([x[-1] for x in panel[i]], p["top"])]
        for rule in rules:
            sleeves.append(allocation([r[i] for r in rule], N, 0))
        sleeves.append(allocation(y, p["top"], 2*(p["fee"]+p["slip"])/10000))
        parts[i] = sleeves
        targets[i] = [sum(a*w for a,w in zip(row,p["mix"]))*p["exposure"]/10000
                      for row in zip(*sleeves)]
    return dict(model=model, panel=panel, parts=parts, forecasts=forecast, targets=targets,
                regimes=rs, closes=close, opens=opens, cut=cut, train=len(examples))


def fresh_wallet():
    return dict(cash=engine.START, qty=ZERO.copy(), peak=engine.START, dd=0.0,
                fees=0.0, slippage=0.0, volume=0.0, batches=0, fills=0,
                orders=[], previous=None, last=None, halted=False)


def mark(w,prices):
    return w["cash"]+sum(q*price for q,price in zip(w["qty"],prices))


def observe(w,value,p):
    w["peak"] = max(w["peak"],value)
    w["dd"] = max(w["dd"], 100*(1-value/w["peak"]))
    if w["dd"] >= p["drawLimit"]:
        w["halted"] = True


def rebalance(w,p,target,prices,ts,book=None,bar=None):
    """One shared wallet. Sell first and prorate buys, including all costs."""
    value = mark(w,prices)
    observe(w,value,p)
    target = ZERO if w["halted"] else target
    step = engine.STEPS[p["period"]]
    current = [q*x/value if value>0 else 0 for q,x in zip(w["qty"],prices)]
    if w["halted"]:
        reason = "回撤熔断"
    elif w["previous"] is None:
        reason = "初始配置"
    elif p["policy"]=="signal" and target != w["previous"]:
        reason = "信号变化"
    elif p["policy"]=="clock" and (bar or ts)-w["last"] >= step*p["every"]:
        reason = "定时调仓"
    elif p["policy"]=="band" and max(abs(x-y) for x,y in zip(current,target)) >= p["band"]/100:
        reason = "权重偏离"
    else:
        return
    trades = []
    fee,slip = p["fee"]/10000, p["slip"]/10000
    for j,(q,x,a) in enumerate(zip(w["qty"],prices,target)):
        delta = value*a/x-q
        if abs(delta*x) < 1e-7:
            continue
        side = "ask" if delta>0 else "bid"
        ref = float(book[j][side]) if book else x
        if book and abs(delta)>float(book[j][side+"Qty"]):
            raise SafeError("组合调仓所需数量超出当前一档深度，本批未成交。")
        px = ref*(1+slip if delta>0 else 1-slip)
        trades.append((j,delta,px))
    w["previous"], w["last"] = target.copy(),bar or ts
    if not trades:
        return
    funds = w["cash"]-sum(q*x*(1-fee) for _,q,x in trades if q<0)
    need = sum(q*x*(1+fee) for _,q,x in trades if q>0)
    scale = min(1.0, max(0.0,funds)/need) if need else 1.0
    w["batches"] += 1
    for j,q,x in sorted(trades, key=lambda t:t[1]):
        q *= scale if q>0 else 1
        if not q:
            continue
        cost = abs(q*x)*fee
        w["cash"] -= q*x+cost
        w["qty"][j] = max(0,w["qty"][j]+q)
        w["fees"] += cost
        w["slippage"] += q*(x-prices[j])
        w["volume"] += abs(q*x)
        w["fills"] += 1
        w["orders"].insert(0,dict(ts=ts,symbol=SYMBOLS[j],qty=q,price=x,fee=cost,why=reason))
    w["orders"] = w["orders"][:40]
    if w["cash"] < -1e-6:
        raise SafeError("资金校验失败，已取消调仓。")
    w["cash"] = max(0,w["cash"])

def replay(data,p,s,start,end,alternative=None):
    w = fresh_wallet()
    close = s["closes"]
    initial = [a[start] for a in s["opens"]]
    benchmark = [engine.START/N/x for x in initial]
    equity = engine.START
    curve = [[data[0][start][0],engine.START,engine.START]]
    selection = 0.0
    phases = [[0,0.0] for _ in STATES]
    before = initial
    baseline = engine.START
    for i in range(start,end):
        op = [a[i] for a in s["opens"]]
        cl = [c[i] for c in close]
        signal = s["targets"][i-1]
        if alternative is not None:
            signal = [x*p["exposure"]/100 for x in s["parts"][i-1][alternative]]
        # Attribute both the previous-close/open gap and the open/close leg
        # using quantities actually held during the corresponding price move.
        for x,y in ((before,op),(op,cl)):
            if x is op:
                rebalance(w,p,signal,op,data[0][i][0])
            pnl = sum(q*(b-a) for q,a,b in zip(w["qty"],x,y))
            notional = sum(q*a for q,a in zip(w["qty"],x))
            next_baseline = sum(q*b for q,b in zip(benchmark,y))
            selection += pnl-notional*(next_baseline/baseline-1)
            baseline = next_baseline
        before = cl
        value = mark(w,cl)
        observe(w,value,p)
        # Phase classification uses only the prior bar. BTC is the market proxy.
        state = s["regimes"][0][i-1]
        phases[state][0] += 1
        phases[state][1] += value-equity
        equity = value
        curve.append([data[0][i][6],round(value,4),round(baseline,4)])
    total = equity-engine.START
    beta = baseline-engine.START
    costs = w["fees"]+w["slippage"]
    stats = dict(net=100*total/engine.START, baseline=100*beta/engine.START,
                 equity=equity,dd=w["dd"],fees=w["fees"],slippage=w["slippage"],
                 fills=w["fills"],batches=w["batches"],halted=w["halted"],
                 turnover=w["volume"]/engine.START)
    return dict(stats=stats,curve=curve,phases=phases,orders=w["orders"],
                attribution=[beta,total+costs-beta-selection,selection,-costs])


def audit(data,rates,p,s):
    # Rebuild a prefix with the frozen training model. Any dependence on
    # observations after the prefix end would make these signals disagree.
    k = s["cut"]+(len(data[0])-s["cut"])//2
    early = signals([r[:k] for r in data],[r[:k] if r else None for r in rates],p,s["model"])
    if any(early["targets"][i]!=s["targets"][i] or early["panel"][i]!=s["panel"][i]
           for i in range(s["cut"]-1,k)):
        raise SafeError("截断检验失败，信号可能依赖未来数据。")
    return k-s["cut"]+1


def study(data,rates,p):
    n = len(data[0])
    s = signals(data,rates,p)
    cut = s["cut"]
    checked = audit(data,rates,p,s)
    oos = replay(data,p,s,cut,n)
    train = replay(data,p,s,25,cut)["stats"]
    stress = replay(data,dict(p,fee=2*p["fee"],slip=2*p["slip"]+1),s,cut,n)["stats"]
    sleeves = [dict(name=k,**replay(data,p,s,cut,n,j)["stats"]) for j,k in enumerate(SLEEVES)]
    stats = oos["stats"]
    forecasts = [(s["forecasts"][t-1][j],s["closes"][j][t]/s["opens"][j][t]-1)
                 for t in range(cut,n) for j in range(N)]
    hit = [a*b>0 for a,b in forecasts if a and b]
    model = dict(booster=p.get("booster","builtin"), trees=len(s["model"][1]),
                 train=s["train"],test=len(forecasts),
                 mae=100*fmean(abs(x-y) for x,y in forecasts),
                 trainMae=100*fmean(abs(predict(s["model"],s["panel"][i-1][j][:-1]) -
                         (s["closes"][j][i]/s["opens"][j][i]-1)) for i in range(21,cut) for j in range(N)),
                 zeroMae=100*fmean(abs(y) for _,y in forecasts),hit=100*fmean(hit) if hit else None)
    alerts = []
    if train["net"]>0 and stats["net"]<=0:
        alerts.append("训练期盈利、留出期亏损或持平，存在过拟合风险。")
    if stress["net"]<=0:
        alerts.append("提高交易成本后未盈利。")
    if stats["batches"]<3:
        alerts.append("有效调仓少于三批，样本不足。")
    if stats["halted"]:
        alerts.append("留出期回撤触发熔断。")
    if model["mae"]>=model["zeroMae"]:
        alerts.append("模型的样本外平均绝对误差未优于零收益预测。")
    if model["mae"]>model["trainMae"]*1.5:
        alerts.append("样本外预测误差超过训练期的 1.5 倍，请检查过拟合和行情变化。")
    rows = []
    for j,sym in enumerate(SYMBOLS):
        x = s["panel"][-1][j]
        rows.append(dict(symbol=sym,score=x[-1],factors=x[:-1],regime=STATES[s["regimes"][j][-1]],
                         weight=100*s["targets"][n-1][j],forecast=100*s["forecasts"][n-1][j]))
    rows.sort(key=lambda r:-r["score"])
    end = data[0][-1][6]
    stats.update(stress=stress["net"],train=train["net"])
    report = dict(p=p, **oos, model=model, alerts=alerts, sleeves=sleeves, ranking=rows,
                  checked=checked, actual=n, trainEnd=data[0][cut-1][6], start=data[0][cut][0], end=end,
                  fresh=0<log.ms()-end<=engine.STEPS[p["period"]],
                  factors=statistics(s["panel"],s["closes"],cut-1))
    return report,s["model"]


def load_state():
    path = paper.FILE.parent / "quantlab.json"
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf8"))
        except (OSError,ValueError):
            raise SafeError("无法读取实验室档案，已保留原文件。") from None
    return dict(versions=[],forward=None)


def store_state(state):
    path = paper.FILE.parent / "quantlab.json"
    path.parent.mkdir(exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state,ensure_ascii=False,allow_nan=False), encoding="utf8")
    tmp.replace(path)


def view(state):
    active = state["forward"]
    return dict(versions=state["versions"],forward=(
        {k:v for k,v in active.items() if k!="model"} if active else None))


def remember(report,model,data,rates):
    now = time.monotonic()
    with LOCK:
        for t in list(RUNS):
            if RUNS[t][0]<now:
                RUNS.pop(t,None)
        if len(RUNS)>=16:
            RUNS.pop(next(iter(RUNS)))
        token = secrets.token_hex(16)
        summary = {k:report[k] for k in ("p","stats","start","end","alerts","model")}
        RUNS[token] = (now+900,summary,model,sample_id([data,rates]))
        return token


def cached(b):
    key = b.get("run")
    record = RUNS.get(key) if isinstance(key,str) else None
    if not record or record[0]<time.monotonic():
        raise SafeError("本次研究已过期，请重新运行实验。")
    return record[1:]


def save(b):
    summary,_,_ = cached(b)
    name = str(b.get("name","")).strip()[:32] or "实验组合"
    state = load_state()
    versions = state["versions"]
    version = versions[0]["version"]+1 if versions else 1
    current = dict(summary,name=name,version=version,at=log.ms())
    state["versions"] = [current]+versions[:29]
    store_state(state)
    return view(state)


def compare(b):
    with LOCK:
        previous = next((r for r in load_state()["versions"] if r["version"]==b.get("version")),None)
        summary,_,_ = cached(b)
    if not previous:
        raise SafeError("未找到指定版本。")
    p = summary["p"]
    alt = dict(previous["p"],count=p["count"],period=p["period"])
    data = aligned(p)
    # Compare on identical dates, not the two original research windows.
    rates = rates_for(dict(p,factors=alt["factors"] if alt["factors"][-1] else p["factors"]),
                      data,b.get("funding"))
    def evaluate(q):
        s = signals(data,rates if q["factors"][-1] else [None]*N,q)
        return replay(data,q,s,s["cut"],len(data[0]))["stats"]
    return dict(original=previous,base=evaluate(p),other=evaluate(alt),
                start=data[0][int(.7*len(data[0]))][0],end=data[0][-1][6])


def forward(b):
    # A separate basket never touches paper.FILE, arena or exchange APIs for orders.
    with LOCK:
        state = load_state()
        f = state["forward"]
        old = f["id"] if f else None
        if b.get("id") != old:
            raise SafeError("组合状态已变化，请刷新实验室。")
        if b.get("run"):
            if b.get("confirm") is not True or (f and not f["paused"]):
                raise SafeError("请暂停原组合并确认创建独立的模拟账户。")
            summary,model,digest = cached(b)
            p = summary["p"]
            if not 0<log.ms()-summary["end"]<=engine.STEPS[p["period"]]:
                raise SafeError("请使用最新已收盘数据重新运行实验。")
            f = dict(id=secrets.token_hex(12),p=p,model=model,wallet=fresh_wallet(),paused=False,
                     end=None,trainEnd=summary["start"]-1,revision=0)
        elif not f or f["paused"] or f["wallet"]["halted"]:
            raise SafeError("模拟已暂停，请运行新实验并确认。")
        prior = f["revision"]
    p = f["p"]
    data = aligned(p)
    end = data[0][-1][6]
    step = engine.STEPS[p["period"]]
    if not 0<log.ms()-end<=step or (f["end"] is not None and end<f["end"]):
        raise SafeError("缺少新鲜且连续的六项行情，本轮不调仓。")
    if b.get("run") and end!=summary["end"]:
        raise SafeError("已换至新的 K 线，请重新运行实验。")
    if end!=f["end"]:
        rates = rates_for(p,data,b.get("funding"))
        if b.get("run") and sample_id([data,rates])!=digest:
            raise SafeError("行情样本或历史费率已变化，请重新运行实验。")
        s = signals(data,rates,p,model=f["model"])
        f["target"] = s["targets"][len(data[0])-1]
    jobs = [POOL.submit(paper.fresh_quotes,sym) for sym in SYMBOLS]
    book = [j.result() for j in jobs]
    now = log.ms()
    if (not 0<now-end<=step or any(abs(now-q[k])>15000 or q[k] <= end for q in book
                                  for k in ("time","markTime"))):
        raise SafeError("盘口与信号时点不一致，已暂停本轮调仓。")
    prices = [float(q["mark"]) for q in book]
    w = f["wallet"]
    observe(w,mark(w,prices),p)
    if end!=f["end"] or w["halted"]:
        rebalance(w,p,f["target"],prices,now,book,end)
    value = mark(w,prices)
    observe(w,value,p)
    if w["halted"] and any(w["qty"]):
        rebalance(w,p,ZERO,prices,now,book)
        value = mark(w,prices)
    f.update(end=end,marks=prices,asof=now,equity=value,revision=prior+1,paused=w["halted"])
    with LOCK:
        state = load_state()
        other = state["forward"]
        if ((other["id"] if other else None) != old or
                (other and not b.get("run") and (other["revision"]!=prior or other["paused"]))):
            raise SafeError("组合状态已更新，本轮未重复记账。")
        if b.get("run"):
            cached(b)
        state["forward"] = f
        store_state(state)
        return view(state)


def handle(b):
    if "model" in b or "trees" in b:
        raise SafeError("仅支持服务端训练的数值参数。")
    action = b.get("action","run")
    with log.group(),log.span("量化实验室","quantlab"):
        if action=="run":
            p = settings(b.get("p",{}))
            data = aligned(p)
            rates = rates_for(p,data,b.get("funding"))
            report,model = study(data,rates,p)
            return dict(report,run=remember(report,model,data,rates))
        if action=="compare":
            return compare(b)
        if action=="forward":
            return forward(b)
        with LOCK:
            if action=="save":
                return save(b)
            state = load_state()
            if action=="pause":
                f = state["forward"]
                if not f or f["id"]!=b.get("id"):
                    raise SafeError("请选择当前模拟组合。")
                f["paused"] = True
                f["revision"] += 1
                store_state(state)
            elif action!="versions":
                raise SafeError("未知的实验室操作。")
            return view(state)


if __name__=="__main__" and len(sys.argv)==3 and sys.argv[1]=="--train":
    try:
        result = _native_stumps(sys.argv[2],json.load(sys.stdin))
        print(json.dumps(result,allow_nan=False))
    except (ImportError,OSError):
        sys.exit(22)
