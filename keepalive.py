"""Personal public-data companion. Never asks for an exchange key or a password."""
import getpass
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import engine
import margin
import market
import research
from market import SafeError

# Fixed destinations. Upload grants are sent only to this QuantAgent service.
CLOUD = "https://quantagent-374628-9-1301361865.sh.run.tcloudbase.com"
POOL = ThreadPoolExecutor(14)
HISTORY = ThreadPoolExecutor(3)


class Unpaired(Exception):
    pass


def send(payload):
    request=urllib.request.Request(CLOUD+"/api/uplink",
        data=json.dumps(payload,separators=(",",":"),allow_nan=False).encode(),
        headers={"Origin":CLOUD,"Content-Type":"application/json"})
    try:
        with urllib.request.build_opener(market.NoRedirect).open(request,timeout=12) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        if error.code==400:
            try:
                message=str(json.loads(error.read(4096)).get("error",""))
            except (ValueError,AttributeError):
                message=""
            if "配对" in message or "凭证" in message:
                raise Unpaired() from None
        raise SafeError("云端暂时无法接收行情。") from None


def collect(subs):
    symbols=set(subs["symbols"])
    if not symbols.issubset(market.SYMBOLS):
        raise SafeError("无效的行情订阅。")
    requests={s:(POOL.submit(margin.local_fetch,"premiumIndex",s),
                 POOL.submit(margin.local_fetch,"depth",s,limit=20)) for s in symbols}
    quotes={}
    for s,(mark,depth) in requests.items():
        try:
            quotes[s]=dict(mark=mark.result(),depth=depth.result())
        except (OSError,ValueError,SafeError):
            continue
    return quotes


class Collector:
    def __init__(self):
        self.jobs={}
        self.sent={}
        self.events={}
        self.event_jobs={}
        self.next_rate={}

    def pending(self,subs):
        now=int(time.time()*1000)
        frames=set()
        for sym,period,count in subs["history"]:
            market.validate(sym,period)
            if type(count) is not int or not 120<=count<=10000:
                raise SafeError("行情订阅条数错误。")
            key=(sym,period,count)
            frames.add(key)
            if self.sent.get(key,0)<=now and key not in self.jobs:
                self.jobs[key]=HISTORY.submit(research.bars,*key)
        self.sent={k:ts for k,ts in self.sent.items() if k in frames}
        history=[]
        for key,job in list(self.jobs.items()):
            if not job.done():
                continue
            del self.jobs[key]
            if key not in frames:
                continue
            try:
                data=job.result()
                bars=[b[:7] for b in data]
                history.append(dict(symbol=key[0],period=key[1],bars=bars))
            except (SafeError,ValueError,KeyError,OSError,TypeError,IndexError):
                self.sent[key]=now+10000
                continue
            # Stay inside the service's request limit, including funding data.
            if sum(len(x["bars"]) for x in history)>=2000:
                break
        active=set(subs["funding"])|set(subs["settle"])
        if not active.issubset(market.SYMBOLS):
            raise SafeError("资金费率订阅无效。")
        for sym in active:
            if sym not in self.event_jobs and self.next_rate.get(sym,0)<=now:
                self.event_jobs[sym]=HISTORY.submit(margin.local_fetch,"fundingRate",sym,
                    limit=1000 if sym in subs["funding"] else 100)
                self.next_rate[sym]=now+(15000 if sym in subs["settle"] else 300000)
        for sym,job in list(self.event_jobs.items()):
            if not job.done():
                continue
            del self.event_jobs[sym]
            try:
                self.events[sym]=[{k:r[k] for k in ("symbol","fundingTime","fundingRate","markPrice")}
                                  for r in job.result()]
            except (KeyError,OSError,TypeError,SafeError,ValueError):
                self.next_rate[sym]=now+15000
        return history,{s:self.events[s] for s in active if s in self.events}

    def push(self,token,subs):
        history,events=self.pending(subs)
        quotes=collect(subs)
        # Large history windows get their own message. Send settled rates on
        # the following refresh instead of exceeding the 2 MB service limit.
        if sum(len(x["bars"]) for x in history)>8000:
            events={}
        result=send(dict(token=token,history=history,quotes=quotes,funding=events))
        for frame in history:
            bars=frame["bars"]
            key=frame["symbol"],frame["period"],len(bars)
            self.sent[key]=bars[-1][6]+engine.STEPS[key[1]]+750
        return result


def main():
    print("QuantAgent 行情守护 · 仅转发公开行情，绝不需要交易所密钥或登录密码。")
    print("保持本机联网。运行期间云端实例会保持活跃并产生用量。按 Ctrl+C 停止。")
    if not sys.stdin.isatty():
        raise Unpaired()
    code=getpass.getpass("粘贴已登录网页生成的两分钟一次性配对码（输入隐藏） ").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}",code):
        raise Unpaired()
    grant=send({"code":code})
    del code
    token=grant["token"]
    deadline=grant["expires"]/1000
    print("配对成功，最晚结束时间",datetime.fromtimestamp(deadline).strftime("%Y-%m-%d %H:%M:%S"))
    subs={"symbols":[],"history":[],"funding":[],"settle":[]}
    collector=Collector()
    last=None
    while time.time()<deadline:
        begin=time.monotonic()
        try:
            reply=collector.push(token,subs)
            subs=reply["subscriptions"]
            state=(reply["received"],len(subs["symbols"]),reply["skipped"])
            if state!=last:
                print(time.strftime("%H:%M:%S"), "有效报价 %d / %d"%state[:2],
                      "组合本轮跳过，请核对行情与样本。" if state[2] else "",flush=True)
                last=state
        except (SafeError,OSError,ValueError,KeyError,TypeError):
            if last!="offline":
                print("行情或服务暂不可用，将重试。过期行情不参与模拟。",flush=True)
                last="offline"
        time.sleep(max(1.3,5-(time.monotonic()-begin)))
    print("已达到本次配对时限，行情守护停止。")


if __name__=="__main__":
    try:
        main()
    except Unpaired:
        print("配对码或会话失效，请在登录后的云端工作台重新配对。")
    except (SafeError,OSError,ValueError,KeyError,TypeError):
        print("连接失败，请检查网络和对应的 QuantAgent 服务。")
    except (KeyboardInterrupt,EOFError):
        print("已停止本机行情上报。可以在云端立即解除配对。")
    finally:
        HISTORY.shutdown(wait=False,cancel_futures=True)
        POOL.shutdown(wait=False,cancel_futures=True)
