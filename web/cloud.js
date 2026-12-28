"use strict";
// The hosted demo reads only public market data from this browser. The local app uses Python.
const publicDemoFeed = (() => {
    const cache = new Map();
    const subscribed = new Map();
    let deskPairs = [];
    let lastHeartbeat = 0;
    const get = (path, symbol, params = {}) => {
        const url = "https://fapi.binance.com/fapi/v1/" + path + "?" + new URLSearchParams({symbol,...params});
        const previous = cache.get(url);
        if (previous && previous.until > Date.now()) return previous.promise;
        if (cache.size > 80) cache.delete(cache.keys().next().value);
        const item = {until: Date.now()+700};
        item.promise = fetch(url, {credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(3100)})
            .then(r => {
                if (!r.ok) throw Error("行情暂不可用");
                return r.json();
            }).catch(e => {
                item.until = Date.now()+10000;
                throw e;
            });
        cache.set(url,item);
        return item.promise;
    };

    async function snapshot(symbol,period) {
        const [tick,bars,trades,mark] = await Promise.all([
            get("ticker/24hr",symbol),get("klines",symbol,{interval:period,limit:120}),
            get("trades",symbol,{limit:100}),get("premiumIndex",symbol)
        ]);
        return {symbol,period,tick,bars:bars.map(row=>row.slice(0,7)),trades,mark};
    }

    async function quote(symbol) {
        const [book,mark] = await Promise.all([get("ticker/bookTicker",symbol),get("premiumIndex",symbol)]);
        return {symbol,book,mark};
    }

    async function history(symbol,period,count) {
        let bars = [];
        while (bars.length < count+1) {
            const params = {interval:period,limit:Math.min(1000,count+1-bars.length)};
            if (bars.length) params.endTime = bars[0][0]-1;
            const rows = await get("klines",symbol,params);
            if (!rows.length) break;
            bars = rows.map(row=>row.slice(0,7)).concat(bars);
            if (rows.length < params.limit) break;
        }
        if (bars.length < count) throw Error("历史行情不足");
        return {symbol,period,bars};
    }

    async function depth(symbol) {
        const data = await get("depth",symbol,{limit:5});
        return {a:data.asks,b:data.bids,s:symbol,E:data.E};
    }

    async function prepare(path,body) {
        const tasks = [];
        const sym = body.symbol;
        const spec = body.spec || {};
        if (path === "desk") {
            for(const s of new Set(["BTCUSDT",...deskPairs])) tasks.push(quote(s));
            if (!m || m.symbol!=="BTCUSDT" || m.period!=="15m") tasks.push(snapshot("BTCUSDT","15m"));
        }
        if (path === "risk") {
            for (const coin of new Set([spec.symbol,...Object.keys(body.weights||{})])) tasks.push(history(coin,spec.period,spec.count));
        }
        if (path === "debate" || path === "automate") {
            tasks.push(history(spec.symbol,spec.period,spec.count),quote(spec.symbol));
            if(path==="debate")tasks.push(history(spec.symbol,"5m",900));
        }
        if (path === "market" || path === "team" || (path==="mcp" && body.name)) tasks.push(snapshot(sym,body.period));
        if (["validate","optimize","race","team","backtest"].includes(path)) {
            tasks.push(history(sym || spec.symbol,body.period || spec.period,+spec.count || 500));
        }
        if (path === "news" || path === "team") tasks.push(history(sym,"5m",900));
        if (["paper","command","confirm","team"].includes(path)) {
            const symbols = new Set([sym || "BTCUSDT", ...Object.keys(paperData?.positions || {}),
                ...(paperData?.orders || []).map(o=>o.symbol)]);
            if (path==="command") {
                for (const coin of Object.keys(coins)) {
                    if (body.question.toUpperCase().includes(coin)) symbols.add(coin+"USDT");
                }
            }
            if ((!paperData && path !== "confirm") || body.action==="replay") {
                tasks.push(snapshot("BTCUSDT","15m"));
            }
            for (const symbol of symbols) tasks.push(quote(symbol));
        }
        if (path === "study" && body.plan) {
            const {symbols,spec,news} = body.plan;
            for (const symbol of symbols) {
                tasks.push(history(symbol,spec.period,+spec.count));
                if (news) tasks.push(history(symbol,"5m",900));
            }
        }
        if (!tasks.length) return body;
        const results = await Promise.allSettled(tasks);
        const success = results.filter(r=>r.status==="fulfilled").map(r=>r.value);
        $("sourceLabel").textContent = success.length===tasks.length ?
            "浏览器直连公开行情" : "部分行情不可用，研究可使用带日期的历史样本";
        // Large multi-symbol experiments send each series separately to keep the request bounded.
        if (path==="study" || path==="risk") {
            for (const series of success) await post("feed",{_feed:[series]});
            return body;
        }
        return {...body,_feed:success};
    }

    function track(path,result) {
        if(path==="desk")deskPairs=result.watched||[];
        if (path === "arena") {
            subscribed.clear();
            for (const item of result.items) {
                if (item.status === "running" || item.account.qty) {
                    const p=item.p, key=p.symbol+"/"+p.period;
                    if (!subscribed.has(key) || subscribed.get(key).count < p.count) subscribed.set(key,p);
                }
            }
        }
    }

    if (document.documentElement.hasAttribute("data-cloud")) {
        const sent = new Map();
        let busy = false;
        setInterval(async () => {
            if (busy || document.hidden || Date.now() - lastHeartbeat < 2400) return;
            const watched = new Set([...subscribed.values()].map(p=>p.symbol));
            if (!paperMode && !paperData) for (const s of deskPairs) watched.add(s);
            if (!paperMode && paperData) {
                for (const item of paperData.orders) watched.add(item.symbol);
                for (const [sym,p] of Object.entries(paperData.positions)) if (p.stop || p.take) watched.add(sym);
            }
            if (!watched.size) return;
            busy = true;
            lastHeartbeat=Date.now();
            try {
                const results = await Promise.allSettled(Array.from(watched, quote));
                const feed = results.filter(r=>r.status==="fulfilled").map(r=>r.value);
                if (feed.length) await post("feed",{_feed:feed});
                for (const [key,p] of subscribed) {
                    if (sent.get(key)>Date.now()) continue;
                    const data=await history(p.symbol,p.period,p.count);
                    await post("feed",{_feed:[data]});
                    sent.set(key, data.bars.at(-1)[6]+500);
                }
            } catch { /* The worker stops matching when prices expire. */ }
            finally { busy=false }
        }, 2500);
    }
    return {prepare,depth,track,get,history,quote,snapshot};
})();
