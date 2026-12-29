
"use strict";
(()=>{
    // One cached 24h sparkline per contract. The main plot uses the selected interval.
    const quotes=new Map(),tickers=Object.keys(coins).map(k=>k+"USDT");
    const icons={
        BTC:'<text x="16" y="24" text-anchor="middle" font-size="23" font-weight="700" transform="rotate(13 16 16)">₿</text>',
        ETH:'<path d="M16 3 8 16l8 4.5 8-4.5zM16 22l-8-4.4 8 11 8-11z"/><path opacity=".23" fill="#173266" d="M16 3v17.5l8-4.5zM16 22v6.6l8-11z"/>',
        SOL:'<path fill="#5fe1b2" d="M9 8h17l-3 4H6z"/><path fill="#90a4fa" d="M6 14h17l3 4H9z"/><path fill="#c58af7" d="M9 20h17l-3 4H6z"/>',
        BNB:'<path d="m16 4 7 7-3 3-4-4-4 4-3-3zM4 16l3-3 3 3-3 3zm9 0 3-3 3 3-3 3zm9 0 3-3 3 3-3 3zM16 28l-7-7 3-3 4 4 4-4 3 3z"/>',
        XRP:'<path d="m6 8 7 6q3 2.5 6 0l7-6m-20 16 7-6q3-2.5 6 0l7 6" stroke="white" stroke-width="2.6" fill="none"/>',
        DOGE:'<text x="16" y="24" text-anchor="middle" font-family="Georgia" font-size="23" font-weight="bold">Ð</text>'
    };
    const mark=k=>`<svg class="assetMark" aria-hidden="true" viewBox="0 0 32 32" fill="white"><circle cx="16" cy="16" r="16" fill="${k==="SOL"?"#16192b":k==="XRP"?"#334057":coins[k][1]}"/>${icons[k]}</svg>`;
    let generation=0,mode="candle",order=0,observer,cycle,loading=false,pointer=null;
    const historical=d=>d.stale||Date.now()-d.ts>45000;
    function spark(d){
        const series=d.bars.slice(-96).map(bar=>+bar[4]),min=Math.min(...series),span=Math.max(...series)-min||1;
        const path=series.map((p,i)=>`${(i*78/(series.length-1)).toFixed(1)},${(25-22*(p-min)/span).toFixed(1)}`).join(" ");
        return `<svg viewBox="0 0 78 28" aria-hidden="true"><polyline points="${path}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.5"/></svg>`;
    }
    function populate(){
        const host=$("quotes");if(!host)return;
        const list=[...tickers];
        if(order)list.sort((a,b)=>order*((+quotes.get(b)?.pct||0)-(+quotes.get(a)?.pct||0)));
        let hasOld=false,hasLive=false;
        for(const s of list){
            const k=s.slice(0,-4),d=quotes.get(s);
            const button=$("row"+k);
            button.style.order=list.indexOf(s);
            button.setAttribute("aria-pressed",String(s===symbol));
            if(!d)continue;
            const old=historical(d);
            if(old)hasOld=true;else hasLive=true;
            button.title=`${s}  ${old?"历史快照":"行情"}  ${timeStr(d.ts)} UTC+8`;
            if(button.dataset.stamp!==String(d.ts))button.querySelector(".qTrend").innerHTML=spark(d);
            button.dataset.stamp=String(d.ts);
            button.querySelector(".qTrend").className="qTrend "+sign(d.pct);
            button.querySelector(".qLast").textContent=num(d.price,coins[k][2]);
            button.querySelector(".qPct").className="qPct "+sign(d.pct);
            button.querySelector(".qPct").textContent=signed(d.pct)+"%";
            button.querySelector(".oldQuote").hidden=!old;
        }
        $("quoteStatus").textContent=loading?"更新中…":!quotes.size?"暂无行情":hasOld?(hasLive?"带 * 的合约为历史快照":"* 历史快照"):"每 30 秒更新";
    }
    async function updateList(){
        if(loading||!$("quotes")||document.hidden)return;
        const token=generation;loading=true;$("listRefresh").disabled=true;
        const queue=tickers.slice();
        async function next(){
            while(queue.length&&token===generation){
                const s=queue.shift();
                try{
                    const d= s===m?.symbol&&m.period==="15m"&&!historical(m)?m:await post("market",{symbol:s,period:"15m"});
                    if(token!==generation)return;
                    if(!quotes.has(s)||historical(quotes.get(s))||d.ts>=quotes.get(s).ts)quotes.set(s,d);
                    populate();
                }catch{if(token===generation&&$("row"+s.slice(0,-4)))populate()}
            }
        }
        await Promise.all([next(),next()]);
        if(token!==generation)return;
        loading=false;$("listRefresh").disabled=false;populate();
    }
    function mount(){
        const host=$("quotes");
        host.innerHTML=tickers.map(s=>{
            const k=s.slice(0,-4);
            return `<button id="row${k}" data-pair="${s}" aria-label="查看 ${k} 行情">${mark(k)}<b>${k}<small class="oldQuote" hidden>*</small></b><span class="qTrend"></span><span class="qLast">—</span><span class="qPct">—</span></button>`;
        }).join("");
        host.onclick=e=>{
            const id=e.target.closest("button")?.dataset.pair;
            if(id&&id!==symbol){$("dSymbol").value=id;$("dSymbol").onchange();populate()}
        };
        $("listSort").onclick=()=>{
            order=order===0?1:order===1?-1:0;
            $("listSort").textContent="24h 涨跌"+(order===1?" ↓":order===-1?" ↑":"");
            populate();
        };
        $("listRefresh").onclick=updateList;
        $("dVisual").onclick=e=>{
            const viz=e.target.closest("button")?.dataset.visual;if(!viz)return;
            mode=viz;draw();
        };
        observer=new ResizeObserver(()=>{if($("dPlot"))draw()});
        observer.observe($("dPlot"));
        populate();updateList();cycle=setInterval(updateList,30000);
    }
    function unmount(){
        ++generation;observer?.disconnect();clearInterval(cycle);loading=false;pointer=null;
    }
    function draw(){
        const plot=$("dPlot");if(!plot)return;
        for(const b of $("dPeriod").children)b.classList.toggle("active",b.dataset.period===period);
        for(const b of $("dVisual").children)b.setAttribute("aria-pressed",String(mode===b.dataset.visual));
        $("dCoin").innerHTML=mark(base());
        if(!m?.bars?.length||m.symbol!==symbol||m.period!==period){
            $("dPrice").textContent="—";
            plot.innerHTML='<div class="dEmpty">等待行情 <button class="link" id="dReload">刷新</button></div>';
            $("dReload").onclick=()=>load(true);
            $("dMark").textContent="正在连接";plot.onpointermove=null;return;
        }
        if(period==="15m"&&!historical(m)){
            quotes.set(symbol,m);
            populate();
        }
        const data=m, width=Math.max(plot.clientWidth,270),h=Math.max(214,plot.clientHeight),small=width<520;
        const n=Math.min(data.bars.length,Math.floor((width-70)/(small?7:8)));
        const bars=data.bars.slice(-n),right=width-(small?66:83),left=7,dx=(right-left)/n;
        const hi=Math.max(+data.price,...bars.map(b=>+b[2])),lo=Math.min(+data.price,...bars.map(b=>+b[3]));
        const maxVol=Math.max(1,...bars.map(b=>+b[5])),top=18,floor=h-81;
        const x=i=>left+dx*(i+.5),y=p=>top+(floor-top)*(hi-p)/(hi-lo||1);
        const volH=b=>Math.max(1,38*(+b[5])/maxVol),bw=Math.max(2,dx*.68);
        const col=b=>+b[4]>=+b[1]?"var(--bid)":"var(--ask)";
        const tint=col(bars.at(-1)),last=+data.price;
        const fmt=ts=>timeStr(ts).slice(...(["1d","4h"].includes(period)?[5,10]:period==="1h"?[5,16]:[11,16]));
        const normal=`${historical(data)?"历史快照":"Binance"}　${timeStr(data.ts).slice(5)} UTC+8`;
        $("dMark").textContent=normal;
        $("dPrice").innerHTML=`<strong>${price(data.price)}</strong><span class="${sign(data.pct)}">${signed(data.pct)}%</span><small>24h</small><div>高 <b>${price(data.high)}</b>　低 <b>${price(data.low)}</b></div><div>资金费率 <b>${num(data.funding*100,4)}%</b></div>`;
        const ticks=Array.from({length:small?4:5},(_,i)=>i/(small?3:4));
        const times=Array.from({length:small?3:5},(_,i)=>Math.round(i*(n-1)/(small?2:4)));
        const candles=bars.map((b,i)=>{
            const a=y(b[1]),z=y(b[4]),c=col(b);
            return `<g fill="${c}">${mode==="candle"?`<path d="M${x(i)} ${y(b[2])}V${y(b[3])}" stroke="${c}" stroke-width="1.15"/><rect x="${x(i)-bw/2}" y="${Math.min(a,z)}" width="${bw}" height="${Math.max(1,Math.abs(z-a))}"/>`:""}<rect x="${x(i)-bw/2}" y="${h-27-volH(b)}" width="${bw}" height="${volH(b)}" opacity=".52"/></g>`;
        }).join("");
        plot.innerHTML=`<svg viewBox="0 0 ${width} ${h}" aria-label="${base()} ${period} 最近 ${n} 根价格与成交量" role="img">
          ${ticks.map(t=>`<path d="M${left} ${top+(floor-top)*t}H${right}" stroke="var(--rule)"/><text x="${width-4}" text-anchor="end" y="${top+(floor-top)*t+4}">${Math.abs(top+(floor-top)*t-y(last))<19?"":price(hi-(hi-lo)*t)}</text>`).join("")}
          ${times.map((i,j)=>`<path d="M${x(i)} 10V${h-27}" stroke="var(--rule)"/><text x="${x(i)}" text-anchor="${j===0?"start":j===times.length-1?"end":"middle"}" y="${h-7}">${fmt(bars[i][0])}</text>`).join("")}
          ${candles}
          ${mode==="line"?`<polyline stroke="var(--brand)" stroke-linejoin="round" fill="none" stroke-width="2" points="${bars.map((b,i)=>x(i)+","+y(b[4])).join(" ")}"/>`:""}
          <path d="M${left} ${y(last)}H${right}" stroke="${tint}" stroke-dasharray="3 3"/>
          <rect x="${right}" y="${y(last)-10}" width="${width-right}" height="20" rx="2" fill="${tint}"/>
          <text x="${(right+width)/2}" y="${y(last)+4}" fill="white" text-anchor="middle">${price(last)}</text>
          <text x="${right+5}" y="${h-35}">成交量</text>
          <g id="dPointer" visibility="hidden"><path stroke="var(--muted)" stroke-dasharray="3 3" d="M0 8V${h-25}"/><circle r="4" fill="var(--brand)" stroke="var(--panel)"/></g>
        </svg>`;
        function point(){
            if(pointer==null)return;
            const i=Math.max(0,Math.min(n-1,Math.floor((pointer-left)/dx))),b=bars[i];
            const g=$("dPointer");g.setAttribute("visibility","visible");g.setAttribute("transform",`translate(${x(i)},0)`);
            g.lastElementChild.setAttribute("cy",y(b[4]));
            $("dMark").textContent=`${timeStr(b[0]).slice(5,16)}  开 ${price(b[1])}  高 ${price(b[2])}  低 ${price(b[3])}  收 ${price(b[4])}  量 ${short(b[5])}`;
        }
        plot.onpointermove=e=>{pointer=e.clientX-plot.getBoundingClientRect().left;point()};
        plot.onpointerleave=()=>{pointer=null;$("dPointer")?.setAttribute("visibility","hidden");$("dMark").textContent=normal};
        point();
    }
    window.marketBoard={mount,unmount,draw};
})();
