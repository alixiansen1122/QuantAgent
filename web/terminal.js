"use strict";
(() => {
    // Only ever read the current or an earlier bar. Warm-up spans stay null.
    const clip = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
    function ema(values, n) {
        const alpha=2/(n+1);
        let prev;
        return values.map(x=>{
            prev=prev==null?x:alpha*x+(1-alpha)*prev;
            return prev;
        });
    }

    function indicators(rows) {
        const close=rows.map(r=>+r[4]);
        const fast=ema(close,12), slow=ema(close,26);
        const dif=fast.map((v,i)=>v-slow[i]);
        const dea=ema(dif,9), hist=dif.map((v,i)=>2*(v-dea[i]));
        const mid=[],upper=[],lower=[],rsi=[],atr=[],k=[],d=[],j=[];
        let gains=0,losses=0,range=0,K=50,D=50;
        rows.forEach((bar,i)=>{
            const hi=+bar[2],lo=+bar[3],v=close[i];
            const tr=i?Math.max(hi-lo,Math.abs(hi-close[i-1]),Math.abs(lo-close[i-1])):hi-lo;
            range=i<14?range+tr/14:(range*13+tr)/14;
            atr.push(i>=13?range:null);
            if(i){
                const up=Math.max(v-close[i-1],0),down=Math.max(close[i-1]-v,0);
                gains=i<=14?gains+up/14:(gains*13+up)/14;
                losses=i<=14?losses+down/14:(losses*13+down)/14;
            }
            rsi.push(i<14?null:(gains+losses?100*gains/(gains+losses):50));
            if(i>=19){
                const slice=close.slice(i-19,i+1);
                const avg=slice.reduce((a,b)=>a+b,0)/20;
                const std=Math.sqrt(slice.reduce((a,b)=>a+(b-avg)**2,0)/20);
                mid.push(avg); upper.push(avg+2*std); lower.push(avg-2*std);
            }else{
                mid.push(null);upper.push(null);lower.push(null);
            }
            if(i>=8){
                const recent=rows.slice(i-8,i+1);
                const max=Math.max(...recent.map(b=>+b[2])),min=Math.min(...recent.map(b=>+b[3]));
                const rsv=max>min?100*(v-min)/(max-min):50;
                K=(2*K+rsv)/3;D=(2*D+K)/3;
                k.push(K);d.push(D);j.push(3*K-2*D);
            }else{
                k.push(null);d.push(null);j.push(null);
            }
        });
        return {fast,slow,dif,dea,hist,mid,upper,lower,atr,rsi,k,d,j,vol:rows.map(r=>+r[5])};
    }

    function distribution(tape, levels=7) {
        const fills=tape.filter(t=>(t[4]==="BUY"||t[4]==="SELL")&&Number.isFinite(+t[2])&&+t[2]>0&&Number.isFinite(+t[5])&&+t[5]>0);
        if(!fills.length)return [];
        const prices=fills.map(t=>+t[2]),lo=Math.min(...prices),hi=Math.max(...prices);
        const distinct=[...new Set(prices)].sort((a,b)=>a-b);
        if(distinct.length<=levels){
            const bins=new Map(distinct.map(price=>[price,{price,buy:0,sell:0}]));
            for(const t of fills)bins.get(+t[2])[t[4]==="BUY"?"buy":"sell"]+=+t[5];
            return [...bins.values()].reverse();
        }
        const n=levels, step=(hi-lo)/n;
        const bands=Array.from({length:n},(_,i)=>({price:lo+(i+.5)*step,buy:0,sell:0}));
        for(const t of fills){
            const i=step?clip(Math.floor((+t[2]-lo)/step),0,n-1):0;
            bands[i][t[4]==="BUY"?"buy":"sell"]+=+t[5];
        }
        return bands.reverse();
    }

    function depthSide(rows,sell){
        if(!Array.isArray(rows)||!rows.length)return null;
        const result=[];
        let total=0;
        for(const r of rows.slice(0,5)){
            if(!Array.isArray(r)||!(+r[0]>0&&+r[1]>0&&Number.isFinite(+r[0])&&Number.isFinite(+r[1])))return null;
            const p=+r[0],q=+r[1],last=result.at(-1);
            if(last&&(sell?p<=last.p:p>=last.p))return null;
            total+=q;
            result.push({p,q,total});
        }
        return result;
    }

    function inBar(rows,t){
        return rows.findIndex(r=>+r[0]<=t&&+r[6]>=t);
    }
    function zoomWindow(count, size, offset, newSize, fraction){
        const n=clip(Math.round(newSize),Math.min(count,15),count);
        const anchor=count-offset-size+size*fraction;
        const start=clip(Math.round(anchor-n*fraction),0,count-n);
        return {size:n,offset:count-start-n};
    }
    function fresh(snapshot,now=Date.now()){
        return !!snapshot&&!snapshot.stale&&Math.abs(now-Number(snapshot.ts))<=45000;
    }
    function triggered(alert,snapshot,now=Date.now()){
        return !!alert&&fresh(snapshot,now)&&+snapshot.price>0&&Number.isFinite(+snapshot.price)
            &&(alert.up?+snapshot.price>=alert.value:+snapshot.price<=alert.value);
    }
    if(typeof module!=="undefined"&&module.exports){
        module.exports={indicators,distribution,depthSide,inBar,zoomWindow,fresh,triggered};
        return;
    }


    const pairs=Object.keys(coins).map(c=>c+"USDT"),prefKey="qa-terminal-v2";
    const overlays={EMA:["fast","slow"], BOLL:["mid","upper","lower"]};
    const oscillators={VOL:["vol"],MACD:["dif","dea","hist"],RSI:["rsi"],KDJ:["k","d","j"],ATR:["atr"]};
    const legend={fast:"EMA12",slow:"EMA26",mid:"BOLL20",upper:"上轨",lower:"下轨",dif:"DIF",dea:"DEA",hist:"柱",rsi:"RSI14",k:"K9",d:"D",j:"J",atr:"ATR14",vol:"成交量"};
    const colors={fast:"#f5c565",slow:"#7cacff",mid:"#f5c565",upper:"#c295ff",lower:"#7cacff",dif:"#ffc259",dea:"#a28aff",hist:"#acb5c2",rsi:"#efc673",k:"#f5c565",d:"#86bcff",j:"#d49aff",atr:"#cb9dff",vol:"#93b1cc"};
    const green="#48dbad",red="#ff748c",axis="#92a4bb";
    const dec=s=>coins[s.slice(0,-4)][2];
    const fmt=(p,s=cfg.pair)=>p==null?"—":num(p,dec(s));
    const pairName=s=>s.slice(0,-4)+"/USDT";
    const compact=v=>v<1?short(v):v<1000?num(v,1):v<1e6?num(v/1000,1)+"k":v<1e9?num(v/1e6,2)+"m":num(v/1e9,2)+"b";
    const quantity=v=>v<100?short(v):compact(v);
    const names={BTC:"比特币",ETH:"以太币",SOL:"Solana",BNB:"BNB",XRP:"瑞波币",DOGE:"狗狗币"};
    const durations={"1m":"1 分钟","5m":"5 分钟","15m":"15 分钟","1h":"1 小时","4h":"4 小时","1d":"1 天"};
    const guides={
        VOL:"成交量柱越高，这段时间成交的币越多。颜色跟随这根 K 线的涨跌。",
        MACD:"金线和紫线反映快慢均线之间的变化。柱子显示两线差距，向上或向下表示差值正负。",
        RSI:"相对强弱指标在 0 到 100 之间，越高说明近期上涨幅度相对更大。",
        KDJ:"三条线反映收盘价在近期高低区间中的位置，J 线对变化更敏感。",
        ATR:"平均真实波幅越大，近期价格波动越大。它不区分上涨或下跌。"
    };
    const switches=(group,list,selected)=>list.map(k=>`<button data-${group}="${k}" aria-pressed="${selected===k}" title="${guides[k]||'每根 K 线表示 '+durations[k]}">${k}</button>`).join("");
    const select=(list,choice,label=x=>x)=>list.map(p=>`<option value="${p}" ${choice===p?"selected":""}>${label(p)}</option>`).join("");
    const panels={watch:"关注的币种",book:"买卖挂单",flow:"成交分布",tape:"大额成交"};
    const defaults={pair:"BTCUSDT",tf:"15m",compare:"1h",sub:"MACD",ema:true,boll:false,marks:true,linked:true,layout:"balanced",
        panelOrder:Object.keys(panels),favorites:["BTCUSDT","ETHUSDT"],onlyStars:false,sort:"default",threshold:25000,alarms:{}};

    function readPreferences(){
        let obj={};
        try{obj=JSON.parse(localStorage.getItem(prefKey))||{}}catch{}
        const p={...defaults,alarms:{},favorites:[...defaults.favorites],panelOrder:[...defaults.panelOrder]};
        for(const [field,values] of Object.entries({pair:pairs,tf:periods,compare:periods,sub:Object.keys(oscillators),
            layout:["balanced","flip","wide"],sort:["default","up","down","volume"]})){
            if(values.includes(obj[field]))p[field]=obj[field];
        }
        for(const k of ["ema","boll","marks","linked","onlyStars"])if(typeof obj[k]==="boolean")p[k]=obj[k];
        if(Number.isFinite(obj.threshold)&&obj.threshold>=1)p.threshold=obj.threshold;
        if(Array.isArray(obj.favorites))p.favorites=pairs.filter(s=>obj.favorites.includes(s));
        if(Array.isArray(obj.panelOrder)&&obj.panelOrder.length===4&&defaults.panelOrder.every(k=>obj.panelOrder.includes(k)))p.panelOrder=obj.panelOrder;
        for(const s of pairs){
            const a=obj.alarms?.[s];
            if(Number.isFinite(a?.value)&&a.value>0&&typeof a.up==="boolean")p.alarms[s]={up:a.up,value:a.value};
        }
        return p;
    }
    let cfg=readPreferences(),root=null,timer,observer,version=0,frame;
    const cache=new Map(),peers=new Map(),large=new Map();
    let ledger=null,book=null,markError="",alertLog=[],submitting=false,zoomed=false;
    let viewport={offset:0,size:72},pointer=null,drag=null,chosen=null;
    let busy={},last={},peerIndex=0,ws=null,reconnect=0;
    const current=(n=version)=>n===version&&root&&!root.hidden;
    const dataAt=tf=>cache.get(cfg.pair+"/"+tf);
    const liveBook=()=>book&&book.s===cfg.pair&&Math.abs(Date.now()-book.E)<=15000;
    const pairLedger=()=>ledger?.symbol===cfg.pair?ledger:null;
    function save(){
        try{localStorage.setItem(prefKey,JSON.stringify(cfg))}
        catch{toast("浏览器未允许本地存储，本次布局仅本页有效。")}
    }
    function panel(key,body,extra=""){
        return `<section class="box qtPanel" data-panel="${key}"><div class="qtHead"><h3>${panels[key]}</h3>${extra}<button class="qtMove" data-swap="${key}" title="调换面板位置" aria-label="调换${panels[key]}位置">⇄</button></div>${body}</section>`;
    }
    function template(){
        const body={
            watch:panel("watch",`<div class="qtWatchTools"><button id="qtStars" aria-pressed="${cfg.onlyStars}">★ 自选</button>
              <select id="qtSort" aria-label="自选合约排序">${select(["default","up","down","volume"],cfg.sort,s=>({default:"默认排序",up:"涨幅优先",down:"跌幅优先",volume:"成交额优先"}[s]))}</select></div>
              <div id="qtWatch"></div><div class="qtCaption" id="qtNotices" aria-live="polite"></div>`,
              `<button id="qtAlert" class="qtLink">价格提醒</button>`),
            book:panel("book",`<div id="qtBook"></div>`,`<small id="qtStamp">连接中</small>`),
            flow:panel("flow",`<div id="qtFlow"></div>`,`<small>最近 100 笔 · USDT</small>`),
            tape:panel("tape",`<div id="qtTape"></div>`,`<button id="qtThreshold" class="qtLink">≥ ${compact(cfg.threshold)} USDT</button>`)
        };
        const chart=`<section class="box" id="qtChart">
            <div class="qtBar"><div id="qtPeriods">${switches("tf",periods,cfg.tf)}</div>
                <div class="qtRight">
                <button id="qtLink" aria-pressed="${cfg.linked}" title="多周期联动">${ico("link")}联动</button>
                <select id="qtCompare" aria-label="联动周期" ${cfg.linked?"":"hidden"}>${select(periods.filter(p=>p!==cfg.tf),cfg.compare)}</select>
                <button id="qtFull" aria-label="切换图表全屏" title="切换图表全屏">${ico("expand")}</button></div>
            </div>
            <div class="qtBar qtIndicators">${["ema","boll","marks"].map((k,i)=>`<button data-overlay="${k}" aria-pressed="${cfg[k]}">${["EMA","BOLL","模拟标记"][i]}</button>`).join("")}
               <span></span>${switches("sub",Object.keys(oscillators),cfg.sub)}</div>
            <div id="qtRead" class="qtLegend"></div>
            <div class="qtCanvas"><canvas id="qtMain" tabindex="0" role="img" aria-label="主图，滚轮缩放、按住拖动，方向键平移，加减号调整缩放，Home 回到最新"></canvas></div>
            <div id="qtHint" class="qtExplain"></div>
            <div class="qtBar qtBottom"><small id="qtWindow"></small><div>
             <button data-zoom="1" aria-label="放大">＋</button><button data-zoom="-1" aria-label="缩小">−</button><button id="qtLatest">最新</button></div></div>
            <div id="qtTwin" ${cfg.linked?"":"hidden"}><div class="qtLegend" id="qtAltRead"></div><canvas id="qtAlt" tabindex="0" role="img" aria-label="联动周期，可移入联动主图光标"></canvas></div>
            <div id="qtSelection" hidden></div>
          </section>`;
        root.innerHTML=`<div class="qtIntro"><h1>交易终端</h1><span>查看合约行情，使用虚拟资金练习</span>
            <div><b class="pos">↗ 绿涨</b><b class="neg">↘ 红跌</b></div></div>
          <details class="qtGuide"><summary>第一次看 K 线？<span id="qtGuideText"></span></summary>
            <div class="qtLessons">
              <p><b>先看报价</b>BTC/USDT 表示用 USDT 给比特币计价。这里显示永续合约行情，24 小时涨跌幅以一天前的价格为参照。</p>
              <p><b>再看一根 K 线</b>粗柱两端是开盘价和收盘价，细线上下端是最高价和最低价。绿柱收盘高于开盘，红柱相反。未收盘的柱子还会变化。</p>
              <p><b>最后试试图表</b>滚动缩放、拖动平移，点选价格可预填模拟限价。B 和 S 标记模拟买入和卖出。下单需要另行确认。</p>
            </div><p class="qtExplain">EMA 是更重视近期价格的均线。BOLL 的上下轨反映价格波动范围。勾选联动可对照两个时间周期。</p>
          </details>
          <div id="qtTop" class="box">
          <div><select id="qtPair" aria-label="交易终端合约">${select(pairs,cfg.pair,pairName)}</select><small id="qtSource">正在载入行情</small></div>
          <div id="qtLast"></div>
          <div id="qtMetrics"></div>
          <div class="qtActions"><button id="qtArrange" class="outline">${ico("layers")} 布局</button><button id="qtOrders" class="accent">${ico("wallet")} 模拟下单</button></div>
          </div>
          <div class="qtGrid" data-layout="${cfg.layout}">
            <aside class="qtSide qtLeft"></aside>
            <div class="qtCenter">${chart}
                <section class="box qtLedger"><div class="qtHead"><h3>模拟账户</h3><button class="qtLink" id="qtAccount">管理持仓 ↗</button></div><div id="qtLedger"></div></section>
            </div>
            <aside class="qtSide qtRightSide"></aside>
          </div>`;
        const children=cfg.panelOrder.map(k=>body[k]);
        root.querySelector(".qtLeft").innerHTML=children.slice(0,2).join("");
        root.querySelector(".qtRightSide").innerHTML=children.slice(2).join("");
    }
    function explain(){
        $("qtGuideText").textContent=`每根柱子代表 ${durations[cfg.tf]}，点这里看说明`;
        $("qtHint").innerHTML=`<b>${cfg.sub}</b>　${guides[cfg.sub]}`;
    }
    function rearrange(){
        const left=root.querySelector(".qtLeft"),right=root.querySelector(".qtRightSide");
        cfg.panelOrder.forEach((k,i)=>(i<2?left:right).append(root.querySelector(`[data-panel="${k}"]`)));
        root.querySelector(".qtGrid").dataset.layout=cfg.layout;
        save();drawSoon();
    }
    function swap(key){
        modal("调换面板",`<p class="hint">选择要与「${panels[key]}」交换的位置。布局保存在当前浏览器。</p><div class="flex">${cfg.panelOrder.filter(k=>k!==key).map(k=>`<button class="outline" data-slot="${k}">${panels[k]}</button>`).join("")}</div>`);
        for(const btn of $("dialogContent").querySelectorAll("[data-slot]"))btn.onclick=()=>{
            const a=cfg.panelOrder.indexOf(key),b=cfg.panelOrder.indexOf(btn.dataset.slot);
            [cfg.panelOrder[a],cfg.panelOrder[b]]=[cfg.panelOrder[b],cfg.panelOrder[a]];
            rearrange();$("modal").close();
        };
    }
    function arrange(){
        modal("终端布局",`<p class="hint">各面板右上角可互换位置。自选、指标与布局保存在这台设备上。</p><div class="flex">
        <button data-layout="balanced" class="outline">两侧面板</button><button data-layout="flip" class="outline">左右对调</button>
        <button data-layout="wide" class="outline">宽屏图表</button><button data-layout="default" class="link">恢复布局</button></div>`);
        for(const btn of $("dialogContent").querySelectorAll("[data-layout]"))btn.onclick=()=>{
            cfg.layout=btn.dataset.layout;
            if(cfg.layout==="default"){cfg.layout="balanced";cfg.panelOrder=[...defaults.panelOrder]}
            rearrange();$("modal").close();
        };
    }


    const scales=new Map();
    function drawSoon(){
        if(!frame)frame=requestAnimationFrame(()=>{
            frame=null;
            if(!current())return;
            plot("qtMain",cfg.tf,false);
            if(cfg.linked)plot("qtAlt",cfg.compare,true);
        });
    }
    function plot(id,tf,twin){
        const cv=$(id),w=cv.clientWidth,h=cv.clientHeight;
        if(!w||!h)return;
        const ratio=Math.max(1,Math.min(3,window.devicePixelRatio||1)),ctx=cv.getContext("2d");
        cv.width=Math.round(w*ratio);cv.height=Math.round(h*ratio);
        ctx.scale(ratio,ratio);ctx.font="12px Consolas,monospace";ctx.textBaseline="middle";
        const line=(x,y,u,v,c,dashed=false)=>{
            ctx.strokeStyle=c;
            ctx.setLineDash(dashed?[4,4]:[]);
            ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();
        };
        const label=(v,x,y,c=axis,align="left")=>{
            ctx.fillStyle=c;ctx.textAlign=align;ctx.fillText(v,x,y);
        };
        const rec=dataAt(tf),read=$(twin?"qtAltRead":"qtRead");
        if(!rec){
            scales.delete(id);read.textContent=pairName(cfg.pair)+" · "+tf;
            label(markError||"获取行情中…",w/2,h/2,axis,"center");
            return;
        }
        const bars=rec.bars,vals=rec.vals,count=bars.length;
        const n=Math.min(twin?(w<540?42:80):viewport.size,count);
        const t=pointer?.time,hover=inBar(bars,t);
        let start=count-n-(twin?0:clip(viewport.offset,0,count-n));
        if(pointer&&pointer.id!==id&&hover>=0)start=clip(hover-Math.floor(n/2),0,count-n);
        const right=w-(w<430?71:82),left=9,step=(right-left)/n;
        const yTop=15,yBase=twin?h-29:h-Math.max(94,Math.round(h*.27));
        const x=i=>left+(i-start+.5)*step;
        const rows=bars.slice(start,start+n),bands=[];
        if(!twin){
            if(cfg.ema)bands.push(...overlays.EMA);
            if(cfg.boll)bands.push(...overlays.BOLL);
        }
        const nums=rows.flatMap(r=>[+r[2],+r[3]]);
        for(const key of bands)nums.push(...vals[key].slice(start,start+n).filter(Number.isFinite));
        const hi=Math.max(...nums),lo=Math.min(...nums);
        const pad=(hi-lo)*.09||Math.max(hi*.0005,.000001);
        const top=hi+pad,range=hi-lo+2*pad;
        const py=v=>yTop+(top-v)*(yBase-yTop)/range;
        const inverse=y=>top-(y-yTop)*range/(yBase-yTop);
        const active=hover>=start&&hover<start+n,idx=active?hover:start+n-1,b=bars[idx];
        const keys=twin?[]:bands.concat(oscillators[cfg.sub]);
        const trades=cfg.marks&&!twin?(pairLedger()?.rows||[]).filter(r=>r.symbol===cfg.pair&&r.time>=rows[0][0]&&r.time<=rows.at(-1)[6]):[];
        const values=keys.map(k=>`<span style="color:${colors[k]}">${legend[k]} ${vals[k][idx]==null?"—":k==="vol"?compact(vals[k][idx]):num(vals[k][idx],Math.min(7,dec(cfg.pair)+2))}</span>`).join("");
        const info=trades.filter(r=>r.time>=b[0]&&r.time<=b[6]).map(r=>`<span class="${r.side==="BUY"?"pos":"neg"}">模拟${r.side==="BUY"?"买":"卖"} ${fmt(r.price)}</span>`).join("");
        const off=pointer&&!active?" · 超出当前窗口":"";
        const open=+b[6]>Date.now(),change=100*(+b[4]/+b[1]-1);
        read.innerHTML=`<b>${twin?"联动图 · ":""}${durations[tf]} · ${timeStr(b[0]).slice(5,16)}${off}</b>${!fresh(rec)?'<span class="warn">历史快照</span>':open?'<span>未收盘</span>':""}
            <b class="${sign(change)}">本根 ${signed(change)}%</b>
            <span class="qtOHLC">${["开盘","最高","最低",open?"最新":"收盘"].map((t,i)=>`<span>${t} <b class="${i===3?sign(change):""}">${fmt(b[i+1])}</b></span>`).join("")}</span>${values}${info}`;
        scales.set(id,{bars,start,n,right,left,step,yTop,yBase,inverse});
        const divisions=twin?2:4;
        for(let i=0;i<=divisions;i++){
            const y=yTop+(yBase-yTop)*i/divisions;
            line(left,y,right,y,"#21303c",true);
            label(fmt(inverse(y)),w-6,y,axis,"right");
        }
        const ticks=w<500?3:5;
        for(let i=0;i<ticks;i++){
            const ix=start+Math.round((n-1)*i/(ticks-1));
            line(x(ix),yTop,x(ix),h-23,"#1e2b37",true);
            const stamp=timeStr(bars[ix][0]);
            const time=+rows.at(-1)[0]-rows[0][0]<86400000?stamp.slice(11,16):
                tf==="1d"?stamp.slice(5,10):stamp.slice(5,13)+"h";
            label(time,x(ix),h-10,axis,i===0?"left":i===ticks-1?"right":"center");
        }
        const drawLine=(key,map)=>{
            ctx.strokeStyle=colors[key];ctx.lineWidth=1.3;
            ctx.setLineDash([]);ctx.beginPath();
            for(let i=start;i<start+n;i++){
                const v=vals[key][i];
                if(Number.isFinite(v))ctx.lineTo(x(i),map(v));
            }
            ctx.stroke();ctx.lineWidth=1;
        };
        const body=Math.max(1,step*.66);
        rows.forEach((r,i)=>{
            const a=py(+r[1]),b=py(+r[4]),cx=x(i+start),col=a>=b?green:red;
            line(cx,py(+r[2]),cx,py(+r[3]),col);
            ctx.fillStyle=col;
            ctx.fillRect(cx-body/2,Math.min(a,b),body,Math.max(1,Math.abs(b-a)));
        });
        for(const key of bands)drawLine(key,py);
        if(!twin){
            $("qtWindow").textContent=`${n} / ${count} 根 · ${trades.length} 笔模拟标记 · 点图选价`;
            const sub=oscillators[cfg.sub],subTop=yBase+22,subFloor=h-24;
            const pool=sub.flatMap(k=>vals[k].slice(start,start+n)).filter(Number.isFinite);
            if(["MACD","VOL"].includes(cfg.sub))pool.push(0);
            if(["RSI","KDJ"].includes(cfg.sub))pool.push(0,100);
            if(pool.length){
                const high=Math.max(...pool),low=Math.min(...pool);
                const sy=v=>subTop+(high-v)*(subFloor-subTop)/(high-low||1);
                line(left,yBase+11,right,yBase+11,"#314153");
                for(const v of [high,low]){
                    label(cfg.sub==="VOL"?compact(v):num(v,Math.min(dec(cfg.pair)+1,5)),w-6,sy(v),axis,"right");
                }
                if(cfg.sub==="MACD")line(left,sy(0),right,sy(0),"#354555");
                if(cfg.sub==="RSI")for(const v of [30,70])line(left,sy(v),right,sy(v),"#354555",true);
                for(const key of sub.slice().reverse()){
                    if(key==="hist"||key==="vol"){
                        ctx.globalAlpha=.72;
                        rows.forEach((r,i)=>{
                            const v=vals[key][i+start];
                            ctx.fillStyle=(key==="hist"?v:r[4]-r[1])>=0?green:red;
                            ctx.fillRect(x(i+start)-body/2,sy(0),body,sy(v)-sy(0));
                        });
                        ctx.globalAlpha=1;
                    }else drawLine(key,sy);
                }
            }
            for(const trade of trades){
                const i=inBar(bars,trade.time),buy=trade.side==="BUY",c=buy?green:red;
                if(i<0)continue;
                const px=x(i),y=py(+bars[i][buy?3:2])+(buy?13:-13);
                ctx.fillStyle=c;ctx.beginPath();ctx.arc(px,y,7,0,Math.PI*2);ctx.fill();
                label(buy?"B":"S",px,y+.5,"#071018","center");
            }
        }
        const used=[];
        const guide=(value,c,text,atRight=false)=>{
            const v=+value;
            if(!Number.isFinite(v)||v<=0)return;
            const y=clip(py(v),9,yBase+4),prefix=py(v)<9?"↑ ":py(v)>yBase+4?"↓ ":"";
            line(left,y,right,y,c,true);
            const width=ctx.measureText(prefix+text+fmt(v)).width+10;
            const px=atRight?w-width-2:left;
            let yLabel=y;
            if(!atRight){
                // Leave guide lines at the exact price and stack nearby labels separately.
                for(let n=1;used.some(v=>Math.abs(v-yLabel)<17);n++){
                    if(n>20)return;
                    yLabel=clip(y+(n%2?1:-1)*Math.ceil(n/2)*17,9,yBase+4);
                }
                used.push(yLabel);
                if(yLabel!==y)line(px+width,yLabel,px+width+10,y,c);
            }
            ctx.fillStyle=c;ctx.fillRect(px,yLabel-8,width,16);
            label(prefix+text+fmt(v),px+5,yLabel+.5,"#090e14");
        };
        if(start+n===count)guide(rec.price,+bars.at(-1)[4]>=+bars.at(-1)[1]?green:red,"",true);
        if(!twin&&cfg.marks){
            const s=pairLedger(),p=s?.pos;
            if(p){
                guide(p.entry,"#b9c9e8","成本 ");
                guide(p.stop,red,"止损 ");
                guide(p.take,green,"止盈 ");
            }
            for(const o of (s?.orders||[]).filter(o=>o.symbol===cfg.pair).slice(-4))guide(o.limit,"#af9eff","委托 ");
        }
        if(!twin&&cfg.alarms[cfg.pair])guide(cfg.alarms[cfg.pair].value,"#f0ca75","提醒 ");
        if(!twin&&chosen)guide(chosen,"#7eb7ff","选价 ");
        if(active){
            line(x(idx),yTop,x(idx),h-20,"#c0d4ea",true);
            const yy=pointer.id===id?pointer.y:py(+b[4]);
            if(yy>=yTop&&yy<=yBase){
                line(left,yy,right,yy,"#c0d4ea",true);
                ctx.fillStyle="#d3e1f0";ctx.fillRect(right,yy-8,w-right-2,16);
                label(fmt(inverse(yy)),w-6,yy,"#14202e","right");
            }
        }
    }

    function zoom(direction,fraction=.5){
        const n=dataAt(cfg.tf)?.bars.length;
        if(!n)return;
        viewport=zoomWindow(n,Math.min(n,viewport.size),viewport.offset,viewport.size*(direction>0 ? .8 : 1.25),fraction);
        drawSoon();
    }
    function pan(offset){
        viewport.offset=clip(offset,0,Math.max(0,(dataAt(cfg.tf)?.bars.length||0)-viewport.size));
        drawSoon();
    }
    function attachChart(id){
        const cv=$(id),main=id==="qtMain";
        cv.onpointermove=e=>{
            const g=scales.get(id);
            if(!g)return;
            const rect=cv.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
            if(drag&&drag.id===e.pointerId&&main&&Math.abs(x-drag.x)>3){
                drag.moved=true;
                pan(drag.offset+Math.round((x-drag.x)/g.step));
            }
            const i=g.start+clip(Math.floor((x-g.left)/g.step),0,g.n-1);
            pointer={id,time:+g.bars[i][0],y};drawSoon();
        };
        cv.onpointerleave=()=>{if(!drag){pointer=null;drawSoon()}};
        cv.onpointercancel=()=>{drag=pointer=null;drawSoon()};
        if(!main)return;
        cv.onpointerdown=e=>{
            if(!e.isPrimary||e.button!==0)return;
            cv.setPointerCapture(e.pointerId);
            drag={id:e.pointerId,x:e.clientX-cv.getBoundingClientRect().left,offset:viewport.offset,moved:false};
        };
        cv.onpointerup=e=>{
            if(drag?.id!==e.pointerId)return;
            const g=scales.get(id),rect=cv.getBoundingClientRect(),y=e.clientY-rect.top;
            const point=drag;drag=null;
            if(!point.moved&&g&&y>=g.yTop&&y<=g.yBase&&point.x<=g.right){
                chosen=Number(g.inverse(y).toFixed(dec(cfg.pair)));
                showSelection();drawSoon();
            }
        };
        cv.onwheel=e=>{
            const g=scales.get(id);
            if(!g||e.ctrlKey)return;
            e.preventDefault();
            zoom(-e.deltaY,clip((e.clientX-cv.getBoundingClientRect().left-g.left)/(g.right-g.left),0,1));
        };
        cv.onkeydown=e=>{
            const fn=({ArrowLeft:()=>pan(viewport.offset+3),ArrowRight:()=>pan(viewport.offset-3),"+":()=>zoom(1),"=":()=>zoom(1),"-":()=>zoom(-1),Home:()=>pan(0)})[e.key];
            if(fn){e.preventDefault();fn()}
        };
    }


    function updateTop(){
        const r=dataAt(cfg.tf);
        $("qtSource").textContent=!r?markError||"正在载入行情":`${fresh(r)?"Binance 永续":"历史快照"} · ${timeStr(r.ts).slice(5)} UTC+8`;
        $("qtSource").className=fresh(r)?"":"warn";
        $("qtLast").innerHTML=r?`<strong>${fmt(r.price)}</strong> <small>USDT</small><div class="${sign(r.pct)}">24 小时${+r.pct>0?"上涨":+r.pct<0?"下跌":"持平"} ${num(Math.abs(r.pct))}%</div>`:"—";
        $("qtMetrics").innerHTML=r?[
            ["24h 最高",fmt(r.high)],["24h 最低",fmt(r.low)],["成交额 · USDT",unit(+r.turnover)],["标记价",fmt(r.mark)],["资金费率",num(r.funding*100,4)+"%"]
        ].map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join(""):"";
        $("qtOrders").disabled=!quoteReady(pairLedger()?.quote)||!fresh(r)||submitting;
    }
    function watch(){
        const list=pairs.filter(s=>!cfg.onlyStars||cfg.favorites.includes(s));
        list.sort((a,b)=>{
            const left=peers.get(a),right=peers.get(b);
            if(cfg.sort==="default")return +cfg.favorites.includes(b)- +cfg.favorites.includes(a);
            if(!left||!right)return !!right-!!left;
            if(cfg.sort==="volume")return right.turnover-left.turnover;
            return cfg.sort==="up"?right.pct-left.pct:left.pct-right.pct;
        });
        $("qtWatch").innerHTML=list.map(s=>{
            const r=peers.get(s),fav=cfg.favorites.includes(s);
            let line="";
            if(r){
                const data=r.bars.slice(-28).map(v=>+v[4]),max=Math.max(...data),min=Math.min(...data);
                line=`<svg viewBox="0 0 68 27" aria-hidden="true"><polyline points="${data.map((v,i)=>`${i*67/(data.length-1)},${24-21*(v-min)/(max-min||1)}`).join(" ")}" stroke="${data.at(-1)>=data[0]?green:red}" stroke-width="1.6" fill="none"/></svg>`;
            }
            return `<div class="qtPairRow ${s===cfg.pair?"qtActive":""}">
                <button data-star="${s}" aria-pressed="${fav}" aria-label="${fav?"取消自选":"添加自选"} ${s}">${fav?"★":"☆"}</button>
                <button data-pair="${s}" title="${r?timeStr(r.ts)+" · "+r.period+" 收盘走势":"载入中"}">
                  <span>${s.slice(0,-4)}${cfg.alarms[s]?" •":""}<small>${r&&!fresh(r)?"历史快照":names[s.slice(0,-4)]}</small></span>
                  ${line}<span>${fmt(r?.price,s)}<small class="${sign(r?.pct)}">${r?signed(r.pct)+"%":"—"}</small></span>
                </button></div>`;
        }).join("")||'<p class="qtEmpty">暂无自选，切换到全部并点星标收藏。</p>';
        const configured=Object.entries(cfg.alarms).map(([s,a])=>`<button data-edit="${s}">${s.slice(0,-4)} ${a.up?"≥":"≤"} ${fmt(a.value,s)}</button>`).join("");
        $("qtNotices").innerHTML=(configured?`<div>${configured}</div>`:"")+(alertLog.length?alertLog.slice(0,3).map(s=>`<div class="warn">${esc(s)}</div>`).join(""):"涨跌按 24h 计算，点击星标收藏。");
    }
    function checkAlert(s,r){
        const a=cfg.alarms[s];
        if(!triggered(a,r))return;
        const msg=`${t8(r.ts)} ${s.slice(0,-4)} 已${a.up?"达到":"跌至"} ${fmt(r.price,s)}`;
        alertLog=[msg,...alertLog].slice(0,10);
        delete cfg.alarms[s];save();toast(msg);
    }
    function editAlarm(s){
        const a=cfg.alarms[s],value=a?.value||peers.get(s)?.price||"";
        modal(pairName(s)+" 价格提醒",`<p class="hint">终端打开且页面可见时轮询。满足条件的首个有效最新价触发一次站内提示，历史快照不触发。快速波动可能漏报。</p>
          <label>触发条件<select id="qtDirection"><option value="up">价格达到或高于</option><option value="down" ${a&&!a.up?"selected":""}>价格跌至或低于</option></select></label>
          <label>目标价格 · USDT<input id="qtValue" type="number" min="0" step="any" value="${esc(value)}"></label>
          <div class="flex"><button id="qtAlarmSave" class="accent">保存提醒</button>${a?'<button id="qtAlarmRemove" class="outline">删除提醒</button>':""}</div>`);
        const done=()=>{save();watch();drawSoon();$("modal").close()};
        $("qtAlarmSave").onclick=()=>{
            const v=$("qtValue").valueAsNumber;
            if(!Number.isFinite(v)||v<=0)return $("errorText").textContent="请输入正数价格。";
            cfg.alarms[s]={value:v,up:$("qtDirection").value==="up"};done();
        };
        if(a)$("qtAlarmRemove").onclick=()=>{delete cfg.alarms[s];done()};
    }
    function setThreshold(){
        modal("监控单笔大额成交",`<label>单笔名义金额下限 · USDT<input type="number" id="qtFloor" min="1" step="any" value="${cfg.threshold}"></label>
         <p class="hint">从该合约最新 100 笔公开成交样本中筛查并去重，页面关闭或切换合约时结束。仅作观察，轮询可能遗漏成交。</p><button class="accent" id="qtSaveFloor">更新并重新统计</button>`);
        $("qtSaveFloor").onclick=()=>{
            const n=$("qtFloor").valueAsNumber;
            if(!Number.isFinite(n)||n<1)return $("errorText").textContent="金额应至少为 1 USDT。";
            cfg.threshold=n;large.clear();save();$("modal").close();
            $("qtThreshold").textContent=`≥ ${compact(n)} USDT`;
            updateTrades();
        };
    }
    function updateTrades(){
        const r=dataAt(cfg.tf);
        const empty='<p class="qtEmpty">暂无成交数据。</p>';
        if(!r){$("qtTape").innerHTML=$("qtFlow").innerHTML=empty;return}
        const dist=distribution(r.tape);
        const max=Math.max(...dist.map(d=>d.buy+d.sell),1);
        const buy=dist.reduce((s,d)=>s+d.buy,0),sell=dist.reduce((s,d)=>s+d.sell,0);
        const ratio=100*buy/(buy+sell||1);
        const historical=!fresh(r);
        $("qtFlow").innerHTML=`<div class="qtCaption"><div class="row"><b class="pos">主动买 ${num(ratio,1)}%</b><b class="neg">主动卖 ${num(100-ratio,1)}%</b></div>
          <div class="qtShare"><i style="width:${ratio}%"></i></div>
          ${dist.map(d=>`<div class="qtDist" title="主动买 ${num(d.buy)}　主动卖 ${num(d.sell)} USDT"><span>${fmt(d.price)}</span><div><i style="width:${100*d.buy/max}%"></i><i style="width:${100*d.sell/max}%"></i></div><b>${compact(d.buy+d.sell)}</b></div>`).join("")}
          <small>${historical?"历史":"最新"} ${r.tape.length} 笔。左侧是价格区间中点，右侧是成交额。k 表示千，m 表示百万。</small></div>`;
        if(!historical)for(const t of r.tape){
            if(+t[5]>=cfg.threshold&&Math.abs(Date.now()-t[1])<45000)large.set(t[0],t);
        }
        const display=[...large.values()].sort((a,b)=>b[1]-a[1]).slice(0,40);
        large.clear();display.forEach(t=>large.set(t[0],t));
        $("qtTape").innerHTML=historical?'<p class="qtEmpty">历史快照，实时监控已暂停。</p>':`<div class="qtCaption"><div class="qtTrade"><span>时间</span><span>成交价</span><span>成交额</span></div>
          ${display.slice(0,8).map(t=>`<div class="qtTrade"><span>${t8(t[1])}</span><b class="${t[4]==="BUY"?"pos":"neg"}">${fmt(t[2])}</b><span>${compact(+t[5])}</span></div>`).join("")||'<p class="qtEmpty">监控中，暂未观察到符合条件的成交。</p>'}
          <small>本次会话 · 仅统计已采集的大单</small></div>`;
    }
    function depth(){
        if(!liveBook()){
            $("qtStamp").textContent="暂无实时报价";
            $("qtBook").innerHTML='<p class="qtEmpty">缺少有效盘口，正在尝试重连。</p>';return;
        }
        $("qtStamp").textContent=book.source+" · "+t8(book.E);
        const bids=book.bids,asks=book.asks,max=Math.max(asks.at(-1).total,bids.at(-1).total);
        const render=(levels,side)=>levels.map(({p,q,total},i)=>`<div class="qtTrade qtDepth" style="--wx:${100*total/max}%;--bh:${side?"#173932":"#3c2532"}">
            <b class="${side?"pos":"neg"}">${fmt(p)}</b><span>${quantity(q)}</span><span>${quantity(total)}</span></div>`);
        const curve=(levels,buy)=>{
            const col=buy?green:red,origin=buy?120:124,step=(buy?-119:119)/levels.length;
            const d=`M${origin} 64 `+levels.map(({total},i)=>`V${64-56*total/max} H${origin+step*(i+1)}`).join(" ");
            return `<path d="${d} V64 Z" fill="${col}" fill-opacity=".12"/><path d="${d}" stroke="${col}" stroke-width="1.7" fill="none"/>`;
        };
        $("qtBook").innerHTML=`<div class="qtCaption"><div class="qtTrade"><span>价格</span><span>数量</span><span>累计</span></div>${render(asks,false).reverse().join("")}
            <div class="qtSpread">价差　${short(+(asks[0].p-bids[0].p).toFixed(8))}</div>${render(bids,true).join("")}
            <svg viewBox="0 0 244 66" role="img" aria-label="盘口五档累计挂单量">${curve(bids,true)}${curve(asks,false)}</svg>
            <small>上方红色为卖单，下方绿色为买单。挂单尚未成交，数量单位为 ${cfg.pair.slice(0,-4)}。</small></div>`;
    }
    function receive(d,source){
        if(d?.s!==cfg.pair||!Number.isFinite(+d.E)||Math.abs(Date.now()-d.E)>15000||book?.E>+d.E)return;
        const bids=depthSide(d.b,false),asks=depthSide(d.a,true);
        if(!bids||!asks||bids[0].p>asks[0].p)return;
        book={s:cfg.pair,E:+d.E,bids,asks,source};depth();
    }
    function closeDepth(){
        const old=ws;ws=null;
        if(old)old.close();
    }
    function streamDepth(){
        const start=Date.now();
        if(ws&&start-ws.last>10000){closeDepth();reconnect=start+20000}
        if(ws||start<reconnect)return;
        reconnect=start+20000;
        try{
            const socket=new WebSocket("wss://fstream.binance.com/public/ws/"+cfg.pair.toLowerCase()+"@depth5@500ms");
            ws=socket;socket.last=start;
            socket.onmessage=e=>{
                if(ws!==socket||!current()||document.hidden)return;
                socket.last=Date.now();
                try{receive(JSON.parse(e.data),"WS")}catch{}
            };
            socket.onerror=()=>socket.close();
            socket.onclose=()=>{if(ws===socket){ws=null;reconnect=Date.now()+18000}};
        }catch{}
    }


    function showSelection(){
        const box=$("qtSelection"),s=pairLedger();
        box.hidden=!chosen;
        box.innerHTML=chosen?`<span>选定 ${fmt(chosen)}</span><button class="qtLink" data-order="limit">模拟限价</button>
            ${s?.pos?'<button class="qtLink" data-order="stop">设止损</button><button class="qtLink" data-order="take">设止盈</button>':""}
            <button data-clear="1" aria-label="清除选价">${ico("x")}</button>`:"";
    }
    function quoteReady(q){
        return q&&Math.abs(Date.now()-q.time)<=15000&&Math.abs(Date.now()-q.markTime)<=15000;
    }
    function updateLedger(){
        const s=pairLedger(),p=s?.pos;
        const valid=quoteReady(s?.quote);
        $("qtOrders").disabled=!valid||!fresh(dataAt(cfg.tf))||submitting;
        if(!s){
            $("qtLedger").innerHTML='<p class="qtEmpty">等待模拟账本…</p>';return;
        }
        $("qtLedger").innerHTML=`<div class="qtCaption"><div class="qtPosition">
            <span>可用 <b>${num(s.available)} USDT</b></span><span>${p?(p.dir==="long"?"多仓":"空仓")+" "+short(+p.qty)+" @ "+fmt(p.entry):"本合约空仓"}</span>
            ${p?`<span>浮盈 <b class="${sign(p.floating)}">${valid&&p.floating!=null?signed(p.floating):"—"}</b></span><button class="qtLink" data-order="protect">止盈止损</button><button class="qtLink" data-order="close">模拟平仓</button>`:""}
            </div><small>${p?`止盈 ${fmt(p.take)} · 止损 ${fmt(p.stop)}　`:""}${valid&&fresh(dataAt(cfg.tf))?"模拟成交按新鲜盘口重新校验":"行情或盘口不可用，暂停模拟下单"}　B 模拟买入 / S 模拟卖出</small></div>`;
    }
    function order(mode){
        const s=pairLedger(),p=s?.pos;
        if(!quoteReady(s?.quote)||!fresh(dataAt(cfg.tf)))return toast("报价不可用，等待最新行情。");
        const protect=["protect","stop","take"].includes(mode),closing=mode==="close";
        if((protect||closing)&&!p)return;
        const q=s.quote,ver=s.version,pair=s.symbol;
        const input=(id,label,value="")=>`<label>${label}<input type="number" step="any" min="0" id="${id}" value="${esc(value)}"></label>`;
        const preview=protect?input("qtSL","止损触发价",mode==="stop"?chosen:p.stop)+input("qtTP","止盈触发价",mode==="take"?chosen:p.take):
            (closing?input("qtPct","平仓比例 %",100):`<label>模拟方向<select id="qtDir">${p?.dir==="short"?"":'<option value="long">模拟做多</option>'}${p?.dir==="long"?"":'<option value="short">模拟做空</option>'}</select></label>`+
                input("qtStake","名义金额 · USDT",1000))+input("qtLimit","限价，留空按市价",mode==="limit"?chosen:"");
        modal(pairName(pair)+(protect?" · 模拟保护":closing?" · 模拟平仓":" · 模拟下单"),`<p class="hint">买一 ${fmt(q.bid)}　卖一 ${fmt(q.ask)}　标记价 ${fmt(q.mark)}</p>${preview}
          <p class="hint">${protect?"留空取消对应保护，触发时按有效盘口尝试平仓。":"仅操作模拟账户，成交时重新校验报价，未立即成交的限价单可在模拟账户撤销。"}</p>
          <button class="accent" id="qtConfirm">确认模拟操作</button>`);
        const id=dialogSeq;
        $("qtConfirm").onclick=async()=>{
            if(submitting)return;
            if(pair!==cfg.pair||!fresh(dataAt(cfg.tf))||!quoteReady(q)||ver!==pairLedger()?.version){
                $("errorText").textContent="行情或账本已变化，请关闭后重新核对。";return;
            }
            const payload={symbol:pair,version:ver,action:protect?"protect":closing?"close":$("qtDir").value};
            if(protect){payload.stop=$("qtSL").value;payload.take=$("qtTP").value}
            else{
                if(mode==="limit"&&!$("qtLimit").value)return $("errorText").textContent="请填写限价。";
                payload.limit=$("qtLimit").value||null;
                if(closing)payload.pct=$("qtPct").value;
                else payload.stake=$("qtStake").value;
            }
            submitting=true;$("qtConfirm").disabled=true;
            try{
                const data=await post("paper",payload);
                if(current()&&pair===cfg.pair){
                    ledger=data;chosen=null;showSelection();updateLedger();drawSoon();
                }
                if(id===dialogSeq)$("modal").close();
                toast("模拟账本已更新，请在模拟账户查看详情。");
            }catch(e){
                if(id===dialogSeq)$("errorText").textContent=e.message+" 请到模拟账户核对状态。";
                else toast(e.message);
            }finally{
                submitting=false;
                if(current())updateLedger();
                if(id===dialogSeq&&$("qtConfirm"))$("qtConfirm").disabled=false;
            }
        };
    }

    // Limit concurrent requests. Only the selected chart needs per-second updates.
    function request(key,delay,job){
        const now=Date.now();
        if(busy[key]||now-(last[key]||0)<delay||Object.keys(busy).length>=4)return;
        const n=version;
        last[key]=now;busy[key]=true;
        job(n).catch(e=>{
            if(!current(n))return;
            if(key==="market"){markError=e.message;updateTop();drawSoon()}
            if(key==="depth"&&!liveBook())depth();
            if(key==="paper"){$("qtOrders").disabled=true;$("qtLedger").textContent=e.message}
        }).finally(()=>{if(current(n))delete busy[key]});
    }
    async function snapshot(n,s,tf,key){
        const r=await post("market",{symbol:s,period:tf});
        if(!current(n)||r.symbol!==s||r.period!==tf||!r.bars.length)return;
        if(key!=="peer"){
            const prev=cache.get(s+"/"+tf);
            if(key==="market"&&viewport.offset&&prev){
                const priorEnd=+prev.bars.at(-1)[0],i=inBar(r.bars,priorEnd);
                if(i>=0)viewport.offset=Math.min(Math.max(0,r.bars.length-viewport.size),viewport.offset+r.bars.length-i-1);
            }
            r.vals=indicators(r.bars);cache.set(s+"/"+tf,r);drawSoon();
        }
        if(key!=="twin"){
            peers.set(s,r);checkAlert(s,r);watch();
        }
        if(key==="market"){markError="";updateTop();updateTrades()}
    }
    function tick(){
        if(!current())return;
        if(document.hidden){closeDepth();return}
        streamDepth();
        const s=cfg.pair;
        request("market",1200,n=>snapshot(n,s,cfg.tf,"market"));
        if(!liveBook()||Date.now()-book.E>2800)request("depth",2400,async n=>{
            const data=await post("depth",{symbol:s});
            if(current(n)){receive(data,"REST");if(!liveBook())depth()}
        });
        if(!submitting)request("paper",3800,async n=>{
            const old=ledger;
            const data=await post("paper",{action:"view",symbol:s});
            if(current(n)&&!submitting&&old===ledger){
                ledger=data;updateLedger();showSelection();drawSoon();
            }
        });
        if(cfg.linked)request("twin",7000,n=>snapshot(n,s,cfg.compare,"twin"));
        request("peer",peers.size<pairs.length?500:2500,n=>{
            const others=pairs.filter(sym=>sym!==s);
            return snapshot(n,others[peerIndex++%others.length],cfg.tf,"peer");
        });
        if(!fresh(dataAt(cfg.tf))||Date.now()-ledger?.quote?.time>15000)updateTop();
        if(book&&!liveBook()){book=null;depth()}
    }
    function changePair(s,tf){
        const pairChanged=s!==cfg.pair;
        if(pairChanged){book=ledger=null;large.clear();closeDepth();reconnect=0}
        if(tf===cfg.compare)cfg.compare=cfg.tf;
        cfg.pair=s;cfg.tf=tf;save();
        reset();
    }
    function reset(){
        ++version;
        pointer=drag=chosen=null;viewport={offset:0,size:root.clientWidth<600?42:72};
        scales.clear();last={};busy={};markError="";
        $("qtPair").value=cfg.pair;
        $("qtPeriods").innerHTML=switches("tf",periods,cfg.tf);
        $("qtCompare").innerHTML=select(periods.filter(p=>p!==cfg.tf),cfg.compare);
        $("qtCompare").hidden=$("qtTwin").hidden=!cfg.linked;
        $("qtLink").setAttribute("aria-pressed",String(cfg.linked));
        explain();showSelection();updateTop();updateLedger();updateTrades();watch();depth();drawSoon();tick();
    }
    function fullscreen(flag){
        zoomed=flag;
        document.documentElement.classList.toggle("qtNoScroll",flag);
        $("qtChart")?.classList.toggle("qtZoom",flag);
        if(current()){
            $("qtFull").setAttribute("aria-pressed",String(flag));
            $("qtFull").title=flag?"退出全屏 · Esc":"切换图表全屏";
            drawSoon();
        }
    }
    function escape(e){if(e.key==="Escape"&&zoomed&&!$("modal").open)fullscreen(false)}
    function actions(e){
        const target=e.target.closest("button");
        if(!target||!root.contains(target))return;
        const b=target.dataset;
        if(b.tf)changePair(cfg.pair,b.tf);
        else if(b.pair)changePair(b.pair,cfg.tf);
        else if(b.star){
            cfg.favorites=cfg.favorites.includes(b.star)?cfg.favorites.filter(s=>s!==b.star):cfg.favorites.concat(b.star);
            save();watch();
        }else if(b.edit)editAlarm(b.edit);
        else if(b.swap)swap(b.swap);
        else if(b.zoom)zoom(+b.zoom);
        else if(b.order)order(b.order);
        else if(b.clear){chosen=null;showSelection();drawSoon()}
        else if(b.overlay){
            cfg[b.overlay]=!cfg[b.overlay];
            target.setAttribute("aria-pressed",String(cfg[b.overlay]));
            save();drawSoon();
        }else if(b.sub){
            cfg.sub=b.sub;
            explain();
            for(const btn of root.querySelectorAll("[data-sub]"))btn.setAttribute("aria-pressed",String(btn.dataset.sub===cfg.sub));
            save();drawSoon();
        }else switch(target.id){
            case "qtAlert":editAlarm(cfg.pair);break;
            case "qtThreshold":setThreshold();break;
            case "qtArrange":arrange();break;
            case "qtOrders":order("market");break;
            case "qtAccount":paperSymbol=cfg.pair;view(true,true);break;
            case "qtStars":cfg.onlyStars=!cfg.onlyStars;target.setAttribute("aria-pressed",String(cfg.onlyStars));save();watch();break;
            case "qtLink":cfg.linked=!cfg.linked;save();reset();break;
            case "qtFull":fullscreen(!zoomed);break;
            case "qtLatest":viewport.offset=0;pointer=null;drawSoon();break;
        }
    }
    window.leaveTerminal=()=>{
        if(!root)return;
        ++version;clearInterval(timer);observer?.disconnect();closeDepth();
        if(zoomed)fullscreen(false);
        document.removeEventListener("keydown",escape);
        document.removeEventListener("visibilitychange",tick);
        if(frame)cancelAnimationFrame(frame);
        frame=null;
        root.onclick=null;root.replaceChildren();root.hidden=true;root=null;
        cache.clear();peers.clear();large.clear();scales.clear();
        ledger=book=null;reconnect=0;
    };
    window.openTerminal=(pair,interval)=>{
        if(pairs.includes(pair))cfg.pair=pair;
        if(periods.includes(interval)&&interval!==cfg.tf){
            if(interval===cfg.compare)cfg.compare=cfg.tf;
            cfg.tf=interval;
        }
        openWorkspace("terminal");
        root=$("terminalPage");root.hidden=false;
        template();
        root.onclick=actions;
        $("qtPair").onchange=()=>changePair($("qtPair").value,cfg.tf);
        $("qtSort").onchange=()=>{cfg.sort=$("qtSort").value;save();watch()};
        $("qtCompare").onchange=()=>{cfg.compare=$("qtCompare").value;save();reset()};
        observer=new ResizeObserver(drawSoon);
        for(const id of ["qtMain","qtAlt"]){observer.observe($(id));attachChart(id)}
        document.addEventListener("keydown",escape);
        document.addEventListener("visibilitychange",tick);
        reset();timer=setInterval(tick,400);
    };
})();
