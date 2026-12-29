"use strict";
(() => {
    const host=$("marginPage");
    const modes={isolated:"逐仓",cross:"全仓"};
    const kinds={market:"市价",limit:"限价",stop:"突破触发"};
    const ratesAt=new Map();
    let selected="BTCUSDT",data=null,visible=false,flight=null,mutating=false;
    const fmt=(v,d=2)=>v==null?"—":num(v,d);
    const px=v=>v==null?"—":short(v);
    const colour=v=>v==null?"—":`<span class="${sign(v)}">${signed(v,4)}</span>`;
    const table=(heads,rows)=>`<div class="mxScroll"><table><thead><tr>${heads.map(x=>`<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    const empty=text=>`<p class="mxEmpty">${text}</p>`;
    const fields=()=>({
        kind:$("mxType").value,mode:$("mxMode").value,lev:+$("mxLev").value,
        stake:+$("mxStake").value,price:+$("mxPrice").value,delay:+$("mxDelay").value,
        count:+$("mxCount").value,gap:+$("mxGap").value
    });
    const field=(label,id,value,min,max,step)=>`<label>${label}<input id="${id}" type="number" min="${min}" max="${max}" step="${step}" value="${value}" required></label>`;
    async function feed(pair){
        if(!cloudDemo)return {};
        const syms=new Set([pair,...(data?.watched||[]),...Object.keys(data?.requests||{})]);
        const result={};
        await Promise.all([...syms].map(async sym=>{
            const due=data?.requests?.[sym];
            const calls=[
                publicDemoFeed.get("premiumIndex",sym),
                publicDemoFeed.get("depth",sym,{limit:20})
            ];
            if(due&&Date.now()>(ratesAt.get(sym)||0)){
                ratesAt.set(sym,Date.now()+12000);
                calls.push(publicDemoFeed.get("fundingRate",sym,{startTime:Math.max(1,due-15000),limit:101}));
            }
            const [m,b,r]=await Promise.allSettled(calls);
            result[sym]={mark:m.value,depth:b.value,rates:r?.value};
        }));
        return result;
    }
    async function refresh(action="view",params={}){
        const read=action==="view", version=params.version||data?.version;
        if(mutating||read&&flight)return;
        if(!read)mutating=true;
        const pair=selected;
        try{
            if(flight)await flight;
            if(!read&&version!==data?.version)throw Error("状态已变化，请核对最新持仓。");
            const request=(async()=>post("margin",{action,symbol:pair,version,...params,feed:await feed(pair)}))();
            flight=request;
            data=await request;
            if(visible&&selected===pair)render();
            if(!read){
                if($("modal").open&&$("mxConfirm"))$("modal").close();
                toast(action==="reset"?"高级模拟账户已重置":"模拟账户已更新");
            }
        }catch(e){
            if(!visible)return;
            if($("mxConfirm"))$("errorText").textContent=e.message;
            if($("mxFeed"))$("mxFeed").textContent="更新失败 · "+e.message;
            if(!read)toast(e.message);
            else for(const id of ["mxLong","mxShort"])$(id).disabled=true;
        }finally{
            flight=null;
            if(!read)mutating=false;
            if($("mxConfirm"))$("mxConfirm").disabled=false;
            if(selected!==pair&&visible)queueMicrotask(()=>refresh());
        }
    }
    function preview(){
        const v=fields(),q=data?.symbol===selected?data.quote:null;
        $("mxLimitWrap").hidden=$("mxPrice").disabled=v.kind==="market";
        $("mxLimitWrap").firstChild.textContent=v.kind==="stop"?"突破触发价":"委托限价";
        $("mxGap").disabled=v.count<2;
        $("mxLevOut").textContent=v.lev+"×";
        const nominal=v.lev*v.stake;
        $("mxPreview").innerHTML=`<div class="row"><span>模拟交易金额</span><b>${num(nominal)} USDT</b></div>
          <div class="row"><span>预计手续费</span><b>${num(nominal*.0005,4)} USDT</b></div>
          <div class="row"><span>单批数量约</span><b>${q&&v.count>0?px((nominal/v.count)/(v.kind==="market"?q.mark:v.price||q.mark)):"—"} ${selected.slice(0,-4)}</b></div>`;
        const halted=!q||Math.abs(Date.now()-q.markTime)>15000||data?.metrics.free==null||!!Object.keys(data?.requests||{}).length;
        const unavailable=!q||Math.abs(Date.now()-q.markTime)>15000;
        const caution=nominal*.0005+v.stake>(data?.metrics.free??Infinity);
        $("mxImpact").innerHTML=v.stake>0&&Number.isFinite(nominal)?
            `<b>${num(v.stake)} × ${v.lev} 倍杠杆</b>，满额成交后，价格每变动 1%，盈亏约变动 <strong>${num(nominal*.01)} USDT</strong>，未扣费用。`:"请输入有效的保证金金额。";
        $("mxModeHelp").textContent=(v.mode==="cross"?"全仓会动用账户共享资金。":"逐仓只使用本笔划入的保证金。")+
            ({market:"市价单会尝试按当前报价成交。",limit:"限价单只在指定价格或更优价格成交。",stop:"开多等价格向上突破，开空等价格向下突破。"}[v.kind]);
        $("mxBlock").textContent=unavailable?"等待实时买卖报价，暂时无法开仓。":halted?"等待全部持仓报价或资金费结算。":caution?"可用金额不足，请为手续费留出余额。":"点击后可先查看成交估算，再确认。";
        $("mxBlock").className=halted||caution?"warn":"hint";
        for(const id of ["mxLong","mxShort"])$(id).disabled=halted||caution;
    }
    function confirm(title,summary,action,params){
        const version=data.version;
        modal(title,`<p>${summary}</p><p class="hint">仅影响高级模拟账户。盘口变动、延迟或深度不足可能导致部分成交或无法成交。</p><button id="mxConfirm" class="accent">确认模拟操作</button>`);
        $("mxConfirm").onclick=()=>{
            const form=$("mxDialog");
            if(form&&!form.reportValidity())return;
            $("mxConfirm").disabled=true;
            refresh(action,{version,...(typeof params==="function"?params():params)});
        };
    }
    function submit(side){
        if(!$("mxForm").reportValidity()||!data||data.symbol!==selected)return;
        const v=fields(),title=side===1?"模拟开多":"模拟开空";
        const levels=side===1?data.quote.asks:data.quote.bids;
        const requested=v.stake*v.lev/(v.kind==="market"?data.quote.mark:v.price)/v.count;
        let amount=0,cost=0;
        for(const [price,depth] of levels){
            if(amount>=requested||v.kind==="limit"&&side*(price-v.price)>0)break;
            const n=Math.min(depth,requested-amount);
            amount+=n;
            cost+=n*price;
        }
        const previewCost=v.kind==="stop"?"触发后再按实际深度定价。":
            amount>0?`首批按当前深度可成交约 ${px(amount)}，均价 ${px(cost/amount)}，相对最优报价滑点 ${num(Math.max(0,side*(cost/amount/levels[0][0]-1)*10000))} bp。`:
                "当前限价无法成交，将等待合适盘口。";
        confirm(title,`${selected} · ${modes[v.mode]} ${v.lev}× · ${kinds[v.kind]}${v.kind!=="market"?" @ "+px(v.price):""}<br>
          计划保证金 ${num(v.stake)} USDT，预计名义金额 ${num(v.stake*v.lev)} USDT。分 ${v.count} 批${v.count>1?"，间隔 "+v.gap+" 秒":""}，最少延迟 ${v.delay} 毫秒。<br><br>${previewCost}`,"order",{...v,side});
    }
    function operate(e){
        const b=e.target.closest("button[data-mx]");
        if(!b||!data)return;
        const {mx,sym,id}=b.dataset;
        if(mx==="cancel")return confirm("撤销模拟挂单",`${sym} · 仅撤销该笔未成交余量。`,"cancel",{id});
        const p=data.positions.find(p=>p.symbol===sym);
        if(!p)return;
        if(sym!==selected){
            selected=$("mxPair").value=sym;
            $("mxPrice").value="";
            $("mxDepth").innerHTML=empty("正在切换盘口…");
            preview();
        }
        const note=`${sym} · ${modes[p.mode]} ${p.lev}× · 标记价 ${px(p.mark)}<br>`;
        if(mx==="collateral"){
            const free=Math.floor((data.metrics.free||0)*100)/100;
            confirm("追加逐仓保证金",note+`<form id="mxDialog">
                ${field("追加金额 USDT · 可用 "+num(free),"mxAmount",Math.min(free,100),.01,free,.01)}</form>
                <span class="hint">从可用余额划入该逐仓持仓。不会增加持仓数量。</span>`,
                "collateral",()=>({symbol:sym,amount:+$("mxAmount").value}));
        }else if(mx==="close"){
            confirm("减仓 / 平仓",note+`<div id="mxFields"><form id="mxDialog">
                ${field("平仓比例 %","mxPct",100,.01,100,.01)}</form></div>
                <span class="hint">平仓时会撤销本合约剩余开仓委托。最少延迟 ${fields().delay} 毫秒。</span>`,
                "close",()=>({symbol:sym,pct:+$("mxPct").value,delay:fields().delay}));
        }else{
            confirm("联动止盈止损",note+`<form id="mxDialog">
                ${field("止损触发价","mxStop",p.stop,0,1e12,"any")}
                ${field("止盈触发价","mxTake",p.take,0,1e12,"any")}
                ${field("追踪回撤 %","mxTrail",p.trail,0,50,.01)}</form>
                <span class="hint">输入 0 关闭该项。更新后按当前标记价重设追踪峰值。任一项触发即撤销其余条件和本合约挂单，按后续可用深度尝试全平。</span>`,
                "protect",()=>({symbol:sym,stop:+$("mxStop").value,take:+$("mxTake").value,trail:+$("mxTrail").value}));
        }
        if($("mxDialog"))$("mxDialog").onsubmit=e=>e.preventDefault();
    }
    function ladder(q){
        if(!q)return empty("正在等待有效盘口。历史快照不参与撮合。");
        const asks=q.asks.slice(0,4),bids=q.bids.slice(0,4);
        const peak=Math.max(...asks.concat(bids).map(v=>v[1]));
        const side=(arr,c)=>arr.map(([price,qty])=>`<div class="row mxLevel ${c}"><i style="width:${qty/peak*100}%"></i><b>${px(price)}</b><span>${px(qty)}</span><span>${num(price*qty,0)}</span></div>`).join("");
        return `<div class="row hint"><span>价格</span><span>数量</span><span>金额 USDT</span></div>
          <div class="mxBookLabel neg">卖方报价 · 开多时买入</div>
          ${side(asks.reverse(),"neg")}
          <div class="row mxMark"><strong>${px(q.mark)}</strong><span>标记价 · 用于计算盈亏</span></div>
          <div class="mxBookLabel pos">买方报价 · 开空时卖出</div>
          ${side(bids,"pos")}
          <div class="mxQuote row"><span>当前资金费率</span><b>${signed(q.rate*100,5)}%</b></div>
          <p class="mxFunding">${q.rate>0?"费率为正时，持有多仓向空仓付费。":q.rate<0?"费率为负时，持有空仓向多仓付费。":"费率为零时不收取资金费。"}以实际结算为准。</p>
          <div class="row"><span>预计下次结算</span><b>${timeStr(q.next).slice(5)}</b></div>`;
    }
    function positions(list){
        return list.length?list.map(p=>`<article class="mxCard">
          <div class="row"><strong>${p.symbol}　<span class="${sign(p.side)}">${p.side===1?"多":"空"} ${p.lev}×</span> · ${modes[p.mode]}</strong>
          <span>${p.closing?esc(p.closing)+"执行中":p.mark?"浮盈亏 "+colour(p.pnl):"缺少行情"}</span></div>
          <div class="mxCols">${metric("入场均价",px(p.entry))}${metric("标记价",px(p.mark))}${metric("持仓数量",px(p.qty))}
          ${metric("已占保证金",fmt(p.initial,4))}${metric("预估强平价",px(p.liq))}${metric("保证金缓冲",fmt(p.cushion))}</div>
          ${p.mark&&p.liq?`<div class="mxRiskRead">假设其他价格不变，标记价再${p.side===1?"下跌":"上涨"}约 <b>${num(Math.abs(1-p.liq/p.mark)*100)}%</b> 可能触发强制平仓。</div>`:""}
          <div class="row"><span class="hint">止损 ${px(p.stop||null)}　止盈 ${px(p.take||null)}　追踪 ${p.trail?p.trail+"% · 极值 "+px(p.peak):"—"}</span>
          <div class="flex">${p.mode==="isolated"?`<button class="link" data-mx="collateral" data-sym="${p.symbol}" ${!p.mark||p.closing||data.metrics.free<.01?"disabled":""}>追加保证金</button>`:""}
          <button class="link" data-mx="protect" data-sym="${p.symbol}" ${!p.mark||p.closing?"disabled":""}>联动保护</button><button class="outline" data-mx="close" data-sym="${p.symbol}" ${!p.mark||p.closing?"disabled":""}>减仓 / 平仓</button></div></div>
          </article>`).join(""):empty("还没有持仓。模拟成交后，这里会显示盈亏、可能被强制平仓的价格和止盈止损设置。");
    }
    function render(){
        if(!visible||!data||!$("mxFeed"))return;
        const {metrics:a,orders,quote,events,errors,requests}=data;
        const issues=Object.entries(errors).map(([k,v])=>k+" "+v);
        if(Object.keys(requests).length)issues.push("资金费结算记录待核实，暂停开仓。");
        $("mxFeed").className=issues.length?"warn":"pos";
        $("mxFeed").textContent=issues.join(" · ")||`盘口已更新 · ${t8(data.at)} UTC+8`;
        $("mxTotals").innerHTML=metric("账户总值 · USDT",fmt(a.equity))+metric("钱包余额",fmt(a.wallet))+
            metric("可用保证金",fmt(a.free))+metric("挂单预占",fmt(a.pending))+metric("维持保证金",fmt(a.maintenance))+
            metric("浮动盈亏",a.floating==null?"—":signed(a.floating),sign(a.floating));
        $("mxDepth").innerHTML=ladder(quote);
        $("mxPositions").innerHTML=positions(data.positions);
        $("mxOrders").innerHTML=orders.length?table(["合约","委托","价格条件","未成交量","最早撮合","操作"],orders.map(o=>[
            o.symbol,esc(o.title)+(o.count>1?` ${o.part}/${o.count}`:""),
            o.limit?"限 "+px(o.limit):o.trigger?"触发 "+px(o.trigger):"市价",px(o.remaining),t8(o.ready),
            o.title==="模拟强平"?"强平中":`<button class="link" data-mx="cancel" data-sym="${o.symbol}" data-id="${o.id}">撤销</button>`
        ])):empty("没有等待撮合的委托");
        $("mxPnl").textContent=`已实现 ${signed(a.realized,4)}　手续费 ${fmt(a.fees,4)}　资金费 ${signed(a.funding,4)} USDT`;
        $("mxLog").innerHTML=events.length?table(["时间 UTC+8","合约","事件","数量","均价 / 标记价","档数","滑点 bp","费率 / 手续费","净额 USDT"],events.map(r=>[
            timeStr(r.settled||r.at).slice(5),r.symbol,esc(r.title),px(r.quantity),px(r.price),r.levels??"—",
            fmt(r.slip),r.rate==null?fmt(r.fee,5):signed(r.rate*100,5)+"%",colour(r.pnl)
        ])):empty("成交及资金费记录会显示在此处");
        preview();
    }
    window.leaveMargin=()=>{visible=false};
    window.openMargin=()=>{
        window.openWorkspace("margin");
        visible=true;
        host.innerHTML=`<div class="row mxHeader"><div><h1>合约模拟</h1><span class="hint">用 10,000 虚拟 USDT 体验杠杆如何放大盈亏。与普通模拟账户分开记账。</span></div>
        <div class="flex"><button class="link" id="mxDownload">导出账本 ↓</button><button class="outline" id="mxReset">重置本账户</button></div></div>
        <details class="mxIntro box"><summary>怎么看合约模拟？<span>先看可用资金，再试着调杠杆</span></summary>
          <div><section><b>1　看账户</b>钱包余额加上未平仓的盈亏，就是账户总值。可用保证金是还能用于新交易的金额，挂单预占是已为委托留出的资金。</section>
          <section><b>2　选方向</b>开多时涨价获利，开空时跌价获利。拖动杠杆，先看价格变动 1% 对模拟盈亏的影响。确认前不会下单。</section>
          <section><b>3　看风险</b>维持保证金是保持仓位所需的最低金额。低于它时系统会尝试强制平仓。你也可以在持仓卡片设置止盈、止损或手动平仓。</section></div>
        </details>
        <div class="box mxTotals" id="mxTotals">正在读取独立账本…</div>
        <div class="mxGrid">
          <section class="box">
            <div class="bar"><h2>模拟下单</h2><select id="mxPair" class="qaSelect" aria-label="合约">${$("symbol").innerHTML}</select></div>
            <form class="mxPad" id="mxForm">
              <div class="mxInputs"><label>保证金模式<select id="mxMode"><option value="isolated">逐仓</option><option value="cross">全仓</option></select></label>
              <label>委托类型<select id="mxType"><option value="market">市价</option><option value="limit">限价</option><option value="stop">突破触发</option></select></label>
              <div class="mxWide" id="mxModeHelp"></div>
              <label class="mxWide"><span class="row">杠杆倍数 <b id="mxLevOut">3×</b></span><input id="mxLev" type="range" min="1" max="20" value="3"></label>
              ${field("保证金 USDT","mxStake",100,1,100000,.01)}
              <label id="mxLimitWrap">委托限价<input id="mxPrice" type="number" min="0.00000001" step="any" required></label>
              ${field("下单延迟 · 毫秒","mxDelay",0,0,5000,1)}
              ${field("分几批下单","mxCount",1,1,5,1)}
              ${field("批次间隔 秒","mxGap",5,1,180,1)}
              </div>
              <div id="mxImpact"></div><div id="mxPreview"></div>
              <div class="mxTrade"><button type="button" class="accent" disabled id="mxLong">模拟开多 · 看涨</button><button type="button" class="accent" disabled id="mxShort">模拟开空 · 看跌</button></div>
              <div id="mxBlock"></div>
            </form>
          </section>
          <section class="box">
            <div class="bar"><h2>实时盘口</h2><span class="small">展示 4 档 · 撮合最多 20 档</span></div>
            <div class="mxPad" id="mxDepth"></div><p id="mxFeed" role="status">请求公开行情中…</p>
          </section>
          <div class="mxStack"><section class="box"><div class="bar"><h2>当前持仓</h2><span class="small">标记价风控</span></div><div id="mxPositions"></div></section>
          <section class="box"><div class="bar"><h2>待成交委托</h2></div><div id="mxOrders"></div></section></div>
        </div>
        <section class="box"><div class="bar"><h2>账本流水</h2><span id="mxPnl" class="hint"></span></div><div id="mxLog"></div></section>
        <details class="mxRules box"><summary>模拟规则与风险边界</summary>
        <p>以虚拟 USDT 结算。开仓名义金额按保证金乘杠杆估算，用参考价换算委托数量，实际占用按成交均价重算。每笔成交收费 0.05%，维持保证金率固定 0.5%。全仓共享账户可用资金，逐仓仅使用本仓保证金。亏损按可用抵押金封顶，不计阶梯保证金、保险基金或实际强平手续费。</p>
        <p>预估强平价假设其他持仓标记价不变。触发后尝试用实际可见盘口平仓，跳空和部分成交可能导致偏差。止盈、止损和追踪止损任一触发时取消同合约其余委托。突破开多须向上穿越，突破开空须向下穿越。</p>
        <p>市价和触发后的委托逐档吃单，余量等候新盘口或手动撤销。滑点相对成交时最优同向报价。延迟是最短等待，撮合取决于轮询与行情更新时间。超过 15 秒、价差异常或价格偏离时暂停相应撮合。资金费依据实际公布的结算时刻、费率和结算标记价计算，正费率多付空收，负费率相反。缺少结算记录时暂停开仓。</p>
        <p>${cloudDemo?"云端模拟依赖本页可见时转发的行情，或已配对的行情守护。行情中断时无法撮合。":"本机服务运行时后台约每两秒复核行情。"} 该账户不连接真实交易所账户。</p></details>`;
        $("mxPair").value=selected;
        $("mxPair").onchange=()=>{
            selected=$("mxPair").value;
            $("mxPrice").value="";
            $("mxDepth").innerHTML=empty("正在切换盘口…");
            preview();refresh();
        };
        $("mxForm").onsubmit=e=>e.preventDefault();
        $("mxForm").oninput=preview;
        $("mxLong").onclick=()=>submit(1);
        $("mxShort").onclick=()=>submit(-1);
        $("mxOrders").onclick=$("mxPositions").onclick=operate;
        $("mxReset").onclick=()=>{if(data)confirm("重置高级模拟账户","将清除本账户的持仓、挂单、流水和待结算记录，恢复 10,000 虚拟 USDT。","reset",{confirm:true})};
        $("mxDownload").onclick=()=>{if(data)download("QuantAgent-margin.json",JSON.stringify(data,null,2),"application/json")};
        preview();refresh();
    };
    setInterval(()=>{
        if(!document.hidden&&(visible||cloudDemo&&data?.watched.length))refresh();
    },2000);
})();
