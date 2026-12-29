"use strict";
(() => {
    const page=$("deskPage");
    const sections={home:"研究工作台",debate:"多空评审",risk:"风险中心",memory:"决策记忆"};
    const money=n=>n==null?"—":num(n);
    const cell=(n,s="")=>n==null?"—":`<span class="${sign(n)}">${signed(n,s?2:3)}${s}</span>`;
    const chip=(name,icon,link)=>`<button data-go="${link}" class="deskJump">${ico(icon)}${name}<span>↗</span></button>`;
    const rows=(head,data)=>`<div class="dScroll"><table><thead><tr>${head.map(t=>`<th>${t}</th>`).join("")}</tr></thead><tbody>${data.map(r=>`<tr>${r.map(t=>`<td>${t}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    const block=(heading,body,extra="")=>`<section class="box dBox"><div class="bar"><h2>${heading}</h2>${extra}</div><div class="dPad">${body}</div></section>`;
    let rev=0,here="",profile={},weights={BTC:50,ETH:30,SOL:20},cachedRisk=null,updating=false;
    const isCurrent=id=>rev===id&&!page.hidden;
    const modelName=()=>modelLabel();
    window.leaveDesk=()=>{
        window.leaveWorkspace?.();
        ++rev;here="";
        page.hidden=true;
        page.replaceChildren();
        $("homeNav").classList.remove("active");
        $("riskNav").classList.remove("active");
    };
    window.openDesk=(section="home")=>{
        window.leaveDesk();
        here=section;
        labSeq++;
        paperMode=false;
        personal=here!=="home";
        $("market").hidden=$("labPage").hidden=document.querySelector(".columns").hidden=true;
        page.hidden=false;
        for(const btn of document.querySelectorAll("nav button,.wsLinks button"))btn.classList.toggle("active",btn.id===(here==="risk"?"riskNav":"homeNav"));
        notice("");
        status();
        page.innerHTML=`<div class="deskTop"><h1>${sections[here]}</h1><div class="periods" id="deskTabs">${Object.entries(sections).map(([key,t])=>`<button data-go="${key}" class="${key===here?"active":""}">${key==="home"?"总览":t}</button>`).join("")}</div></div><div id="deskBody"></div>`;
        if(here==="home")home();
        else if(here==="memory")memory();
        else analysis();
    };
    $("homeNav").onclick=()=>openDesk();
    $("riskNav").onclick=()=>openDesk("risk");
    document.querySelector(".brand").onclick=e=>{e.preventDefault();openDesk()};
    page.onclick=e=>{
        const dest=e.target.closest("[data-go]")?.dataset.go;
        if(!dest)return;
        if(dest==="flow")window.openFlow($("dQuestion")?.value);
        else if(dest==="showcase")window.openShowcase();
        else if(dest in sections){
            if(here==="home"&&["risk","debate"].includes(dest))labSym=symbol;
            openDesk(dest);
        }else if(dest==="market")view(false);
        else if(dest==="paper")view(true,true);
        else if(dest==="settings")openModel();
        else openLab(dest,here==="home"?symbol:labSym);
    };
    function events(items,full=false){
        if(!items.length)return `<div class="dEmpty">还没有匹配的记录。运行自主研究或多空评审后，可在此查看结论和参数。<button class="link" data-go="debate">发起评审 →</button></div>`;
        return items.map((r,i)=>`<div class="dEvent"><div><b>${esc(r.symbol)}　${esc(r.title)}</b><small>${timeStr(r.at)}</small><p>${esc(r.text)}</p></div><div><b class="${sign(r.net)}">${pctText(r.net)}</b>${full?`<button class="link" data-review="${i}">载入评审</button>`:""}</div></div>`).join("");
    }
    async function memory(){
        const seq=rev;
        $("deskBody").innerHTML=block("研究与模拟日志",`<p class="hint">按合约回看验证收益、拦截原因与模拟平仓记录。评审会读取同合约最近四条记录。${ownerSession?"本账户保存最近的研究档案。":"登录后可跨会话保留新记录。"}</p><div id="dEvents">正在加载…</div>`,`<select class="qaSelect" id="dFilter" aria-label="按合约筛选"><option value="">全部合约</option>${$("symbol").innerHTML}</select>`);
        try{
            const {items}=await post("memory",{});
            if(!isCurrent(seq))return;
            $("dFilter").onchange=()=>{
                const list=items.filter(x=>!$("dFilter").value||x.symbol===$("dFilter").value);
                $("dEvents").innerHTML=events(list,true);
                $("dEvents").querySelectorAll("[data-review]").forEach(b=>b.onclick=()=>{
                    const p=list[+b.dataset.review].spec;
                    draftSpec={...p};labSym=p.symbol;labPeriod=p.period;openDesk("debate");
                });
            };
            $("dFilter").onchange();
        }catch(e){if(isCurrent(seq))$("dEvents").textContent=e.message}
    }
    function home(){
        $("deskBody").innerHTML=`<div id="assistantEntry"></div><div id="firstStudy"></div><div class="box deskStats" id="deskStats"><div class="dPad hint">正在读取模拟账户…</div></div>
        <div class="seedNote">普通模拟账户首次打开会载入 BTC 历史交易样例。<button type="button" class="link" data-learn="示例持仓">为什么已有持仓？</button></div>
        <div class="dGrid"><section class="box dChart">
        <div class="bar"><div class="flex"><select id="dSymbol" class="qaSelect" aria-label="行情合约">${$("symbol").innerHTML}</select><span class="small">永续</span></div>
        <div id="dPeriod" class="periods">${periods.map(p=>`<button data-period="${p}">${p}</button>`).join("")}</div></div>
        <div id="dPrice" class="dPad"></div><div id="dPlot" aria-label="收盘价格走势"></div>
        <div class="row dLegend"><span id="dMark">等待行情</span><button class="link" data-go="market">查看盘口 →</button></div></section>
        ${block(ico("spark")+" 自主研究",`<p class="hint">用一句话描述你的想法。系统会先挑选策略，再用留出的 30% 历史行情检验效果。</p>
        <textarea id="dQuestion" maxlength="480" aria-label="研究任务">${esc(researchText)}</textarea>
        <div class="row dExamples"><button class="link" id="dExample">换个研究示例</button><button id="dModel" data-go="settings">${esc(modelName())}</button></div>
        <div class="wsLaunch"><button id="dStart" class="accent">${ico("spark")} 开始研究</button><button class="outline" data-go="flow">分步研究 →</button></div><p class="hint" id="dStep" role="status">只检验历史数据，不会下单。</p>`,`<button class="link" data-go="discover">研究记录 →</button>`)}
        ${block("最新决策",`<div id="dRecent">正在加载…</div>`,`<button data-go="memory" class="link">全部记录 →</button>`)}
        ${block("研究工具",`<div class="dLinks">${chip("策略回测","line","test")}${chip("多空评审","layers","debate")}${chip("新闻关联","file","news")}${chip("风险中心","activity","risk")}${chip("投研团队","spark","team")}${chip("Agent 监控","gear","monitor")}</div>`)}
        </div>`;
        window.mountAssistantEntry?.();
        window.showFirstStudy?.();
        $("dSymbol").value=symbol;
        $("dSymbol").onchange=()=>{symbol=$("symbol").value=$("dSymbol").value;switchChart();updateDeskChart()};
        $("dPeriod").onclick=e=>{if(e.target.dataset.period){period=e.target.dataset.period;switchChart();updateDeskChart()}};
        $("dExample").onclick=()=>{
            const q=$("dQuestion");
            q.value=q.value.includes("突破")?"研究 BTC 和 ETH 的双均线和 RSI 策略，1 小时周期，仓位 25%，最大回撤 8%。":"比较 BTC 和 SOL 的突破与 MACD 策略，最近 30 天，1 小时周期，止损 3%，止盈 6%。";
        };
        $("dStart").onclick=start;
        updateDeskChart();
        if(!m||unavailable())load(true);
        refreshDesk();
    }
    async function refreshDesk(){
        const seq=rev;
        if(here!=="home"||document.hidden||updating===seq)return;
        updating=seq;
        try{
            const data=await post("desk",{});
            if(!isCurrent(seq))return;
            const tile=(name,value,desc,dest)=>`<button data-go="${dest}"><small>${name}</small><strong>${value}</strong><small>${desc}</small></button>`;
            $("deskStats").innerHTML=(data.equity==null?tile("模拟余额 · USDT",money(data.wallet),"缺少报价，权益待更新","paper"):
                tile("模拟账户净值（USDT）",money(data.equity),`可用资金 ${money(data.available)}`,"paper"))+
                tile("当前持仓",`${data.positions} <em>个合约</em>`,`待成交 ${data.openOrders} 笔`,"paper")+
                tile("运行中的策略",`${data.active} <em>/ ${data.count}</em>`,`风控已暂停 ${data.halted} 个`,"arena")+
                tile("竞技场总敞口",`${num(data.exposure,1)}%`,data.count?`总净值 ${money(data.arenaEquity)} USDT`:"还没有策略账户","arena");
            $("dRecent").innerHTML=events(data.events);
            $("dModel").textContent=modelName();
        }catch(e){
            if(!isCurrent(seq))return;
            $("deskStats").innerHTML=`<div class="dPad warn">${esc(e.message)} <button class="link" id="dRetry">重试</button></div>`;
            $("dRetry").onclick=refreshDesk;
            $("dRecent").textContent="本次未能读取记录。";
        }finally{if(updating===seq)updating=false}
    }
    setInterval(refreshDesk,15000);
    async function start(){
        const seq=rev,text=$("dQuestion").value.trim();
        if(!text)return toast("请输入研究任务");
        $("dStart").disabled=true;
        $("dStep").textContent="正在识别合约和策略约束…";
        try{
            const plan=await post("plan",{text,spec:{...draftSpec,symbol,period:labPeriod},symbols:[symbol],config});
            if(!isCurrent(seq))return;
            $("dStep").textContent=`正在载入 ${plan.symbols.join(" / ")} 的历史行情…`;
            const run=await post("study",{kind:"experiment",plan:{symbols:plan.symbols,kinds:plan.kinds,spec:plan.spec,news:true}});
            if(!isCurrent(seq))return;
            currentStudy=run.id;
            researchText=text;
            labPeriod=plan.spec.period;
            openLab("discover",plan.symbols[0]);
        }catch(e){if(isCurrent(seq))$("dStep").textContent=e.message}
        finally{if(isCurrent(seq))$("dStart").disabled=false}
    }

    window.updateDeskChart=()=>{
        if(here!=="home"||!$("dPlot"))return;
        for(const b of $("dPeriod").children)b.classList.toggle("active",b.dataset.period===period);
        $("dModel").textContent=modelName();
        const plot=$("dPlot");
        if(!m?.bars?.length){
            $("dPrice").textContent="—";
            plot.innerHTML=`<div class="dEmpty">正在连接行情源… <button class="link" id="dReload">刷新</button></div>`;
            $("dReload").onclick=()=>load(true);
            $("dMark").textContent="等待行情";return;
        }
        const bars=m.bars.slice(-96),n=bars.length;
        const prices=bars.map(r=>+r[4]),lo=Math.min(...prices),hi=Math.max(...prices);
        const x=i=>10+670*i/(n-1||1),y=p=>182-164*(p-lo)/(hi-lo||1);
        const points=prices.map((p,i)=>`${x(i).toFixed(2)},${y(p).toFixed(2)}`).join(" ");
        const col=prices.at(-1)>=prices[0]?"var(--mint)":"var(--rose)";
        const normal=`${unavailable()?"历史快照":"Binance"} · ${timeStr(m.ts).slice(5)} UTC+8`;
        $("dPrice").innerHTML=`<strong>${price(m.price)}</strong><span class="${sign(m.pct)}">${signed(m.pct)}% <small>24h</small></span><small>资金费率 ${num(m.funding*100,4)}%</small>`;
        $("dMark").textContent=normal;
        plot.innerHTML=`<svg viewBox="0 0 790 215" role="img" aria-label="${base()} 最近 ${n} 根 ${period} K 线">
          <defs><linearGradient id="deskFill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${col}" stop-opacity=".29"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
          ${[0,.25,.5,.75,1].map(t=>`<path d="M10 ${182-164*t}H690" stroke="var(--edge)" stroke-dasharray="5 4"/><text x="782" text-anchor="end" y="${187-164*t}">${price(lo+(hi-lo)*t)}</text>`).join("")}
          <polygon points="10,188 ${points} 680,188" fill="url(#deskFill)"/>
          <polyline points="${points}" fill="none" stroke="${col}" stroke-linejoin="round" stroke-width="2.5"/>
          <circle cx="680" cy="${y(prices.at(-1))}" r="4" fill="${col}"/>
          ${[0,.25,.5,.75,1].map(t=>`<text x="${10+670*t}" text-anchor="${t===0?"start":t===1?"end":"middle"}" y="210">${timeStr(bars[Math.round(t*(n-1))][0]).slice(...(["1d","4h","1h"].includes(period)?[5,10]:[11,16]))}</text>`).join("")}
          <g id="dPointer" visibility="hidden"><path stroke="var(--muted)" stroke-dasharray="4 4" d="M0 10V184"/><circle r="5" fill="${col}"/></g></svg>`;
        plot.onpointermove=e=>{
            const bounds=plot.firstElementChild.getBoundingClientRect();
            const i=Math.max(0,Math.min(n-1,Math.round(((e.clientX-bounds.left)/bounds.width*790-10)*(n-1)/670)));
            const g=$("dPointer");
            g.setAttribute("visibility","visible");g.setAttribute("transform",`translate(${x(i)},0)`);
            g.lastElementChild.setAttribute("cy",y(prices[i]));
            $("dMark").textContent=`${timeStr(bars[i][0]).slice(5,16)} · ${price(prices[i])} USDT`;
        };
        plot.onpointerleave=()=>{$("dPointer")?.setAttribute("visibility","hidden");$("dMark").textContent=normal};
    };

    function analysis(){
        const risk=here==="risk",seq=rev;
        const p={...draftSpec,symbol:labSym,period:labPeriod};
        if(risk)p.count=Math.min(p.count,3000);
        const weightPanel=Object.keys(coins).map(k=>`<label>${k} %<input type="number" name="${k}" min="0" max="100" step="0.1" value="${weights[k]||0}"></label>`).join("");
        $("deskBody").innerHTML=`<form class="box dPad" id="dForm">
        <div class="dFields"><label>合约<select id="dPair">${$("symbol").innerHTML}</select></label>
        <label>策略<select id="dKind">${kvOpts(stratNames,p.kind)}</select></label>
        <label>周期<select id="dFreq">${options(periods,p.period)}</select></label>
        <label>已收盘 K 线<input type="number" id="dCount" min="120" max="${risk?3000:10000}" required value="${p.count}"></label>
        <button type="button" id="dEdit" class="link">调整参数 →</button></div>
        <p class="hint">${sideNames[p.side]} · 窗口 ${p.fast}/${p.slow} · 仓位 ${p.size}% · 止损 ${p.stop}% · 止盈 ${p.take}% · 日亏 ${p.dayLoss}% · 回撤 ${p.maxDD}% · 费率 / 滑点 ${p.fee} / ${p.slip} bp</p>
        ${risk?`<div class="dFields" id="dWeights">${weightPanel}<b id="dTotal"></b></div>`:""}
        <div class="row dRun"><span class="hint">${risk?"组合按每根 K 线再平衡，权重之和须为 100%。策略单独扣除费用与滑点。":`多方、空方和主持人将审阅同一份证据。${config?`将请求 ${esc(config.model)} 三次。`:"当前采用规则分析，可在模型设置中启用 AI。"}`}</span>
        <button class="accent" id="dRun">${risk?"计算风险":"开始评审"}</button></div></form>
        <div id="dOutput" role="status"></div>`;
        $("dPair").value=p.symbol;
        const read=()=>({...p,symbol:$("dPair").value,period:$("dFreq").value,kind:$("dKind").value,count:+$("dCount").value});
        function apply(){
            draftSpec=read();labPeriod=draftSpec.period;labSym=draftSpec.symbol;
        }
        $("dEdit").onclick=()=>{if($("dForm").reportValidity()){apply();openLab("test",labSym)}};
        const change=()=>{
            if(risk){
                weights=Object.fromEntries([...$("dWeights").querySelectorAll("input")].map(i=>[i.name,+i.value]));
                const total=Object.values(weights).reduce((a,b)=>a+b,0);
                $("dTotal").className=Math.abs(total-100)<.001?"pos":"warn";
                $("dTotal").textContent=`合计 ${num(total,1)}%`;
            }
            $("dOutput").replaceChildren();
        };
        $("dForm").oninput=change;
        change();
        const allocation=()=>Object.fromEntries(Object.entries(weights).filter(([,n])=>n>0).map(([k,n])=>[k+"USDT",n]));
        const identity=()=>JSON.stringify([read(),allocation()]);
        if(risk&&cachedRisk?.key===identity())renderRisk(cachedRisk.data);
        $("dForm").onsubmit=async e=>{
            e.preventDefault();
            apply();
            const key=identity();
            const output=$("dOutput");
            if(risk&&Math.abs(Object.values(weights).reduce((a,b)=>a+b,0)-100)>.001)return toast("权重合计须为 100%");
            const busy=t=>output.innerHTML=`<div class="box dPad dProgress">${esc(t)}</div>`;
            busy("正在读取历史行情…");
            $("dForm").querySelectorAll("button,input,select").forEach(i=>i.disabled=true);
            try{
                const data=await post(here,{spec:draftSpec,...(risk?{weights:allocation()}:{config})},evt=>{
                    if(isCurrent(seq)&&evt.type==="step")busy(evt.text);
                });
                if(!isCurrent(seq))return;
                if(risk){
                    cachedRisk={key,data};
                    renderRisk(data);
                }else renderDebate(data);
            }catch(err){output.innerHTML=`<div class="box dPad warn">${esc(err.message)}</div>`}
            finally{if(isCurrent(seq))$("dForm").querySelectorAll("button,input,select").forEach(i=>i.disabled=false)}
        };
    }
    function renderRisk(d){
        const pct=v=>v==null?"—":num(v,3)+"%";
        const names=d.symbols.map(s=>s.slice(0,-4));
        const facts=[
            ["净收益","net",v=>cell(v,"%")],["历史 VaR 95%","var",pct],["历史 CVaR 95%","cvar",pct],
            ["最大回撤","dd",pct],["最长水下期","span",v=>v+" 根"],["年化波动","vol",pct],["年化收益","annual",pct],
            ["Sharpe","sharpe",ddval],["Sortino","sortino",ddval],["Calmar","calmar",ddval]
        ];
        const stats=rows(["指标","策略","组合"],facts.map(([name,k,fn])=>[name,fn(d.strategy[k]),fn(d.portfolio[k])]));
        const corr=rows(["合约",...names],d.matrix.map((r,i)=>[names[i],...r.map(n=>n==null?"—":`<span class="dCorr" style="background:rgba(${n>=0?"82,225,179":"255,113,133"},${.05+Math.abs(n)*.32})">${num(n,2)}</span>`)]));
        const factors=rows(["因子","IC · 1","Rank IC","IC · 3","IC · 6","IC · 12","样本"],d.factors.map(f=>[f.name,cell(f.ic),cell(f.rank),...f.decay.slice(1).map(n=>cell(n)),f.n]));
        const folds=rows(["验证起点","验证终点","窗口","往返","净收益","压力收益","回撤"],d.folds.map(f=>[timeStr(f.start).slice(0,16),timeStr(f.end).slice(0,16),`${f.fast}/${f.slow}`,f.total,cell(f.net,"%"),cell(f.stress,"%"),pct(f.draw)]));
        $("dOutput").innerHTML=`<div class="dGrid">
        ${block("策略与组合",`${stats}<p class="hint">${timeStr(d.start)} 至 ${timeStr(d.end)} UTC+8，已扣除预热期。VaR 和 CVaR 按单根损失计，尾部取最差 5%。不足 7 天时隐藏年化指标。策略手续费 ${num(d.fees)} USDT，最长连亏 ${d.worst} 次。</p>`,`<button class="link" id="dExport">导出数据 ↓</button>`)}
        <div class="dStack">${block("组合相关性",`${corr}<p class="hint">截至 ${timeStr(d.end)}，按共同的 ${d.overlap} 个 ${d.spec.period} 收益计算 Pearson 相关性，组合未扣再平衡成本。</p>`)}
        ${block("策略重采样",`<div class="dSim">${d.mc.interval.map((n,i)=>metric(["P05","中位数","P95"][i],pctText(n),sign(n))).join("")}</div><p>亏损路径占比 <b>${num(d.mc.negative)}%</b></p><p class="hint">将历史策略收益按连续 5 根分块抽样，构造 300 条长度 ${d.mc.horizon} 根的路径。分位数仅描述样本。</p>`)}</div></div>
        ${block("因子分析 · "+d.spec.symbol,`${factors}<p class="hint">时间序列 IC 比较当期因子和未来 1、3、6、12 根累计收益。Rank IC 使用下一根的秩相关。重叠样本间存在依赖。</p>`)}
        ${block("滚动样本外验证",`${d.folds.length?folds:"窗口太短，无法验证。"}<p class="hint">仅用每段之前的数据选择短窗口，各验证段独立起算。压力情景将手续费翻倍，滑点翻倍再加 1 bp，上限均为 100 bp。</p>`,`<button data-go="debate" class="link">多空评审 →</button>`)}`;
        $("dExport").onclick=()=>download("risk-"+d.spec.symbol+".json",JSON.stringify(d,null,2),"application/json");
    }
    function renderDebate(d){
        const side=(evidence,opinion)=>`${evidence.map(x=>`<p>${esc(x)}</p>`).join("")}<p class="hint">${esc(opinion||(d.model?"模型未返回可用意见，保留规则证据。":"由程序根据历史数据计算。"))}</p>`;
        $("dOutput").innerHTML=`<div class="dGrid dEqual">
        ${block('<span class="pos">多方 · 支持证据</span>',side(d.good,d.bull))}
        ${block('<span class="neg">空方 · 风险质疑</span>',side(d.bad,d.bear))}</div>
        ${block("风控结论 · "+esc(d.verdict),`<p>${esc(d.chair||(d.model?"主持人未返回意见。":"规则汇总"))}</p>
        <div class="hint">验证截至 ${timeStr(d.end)} UTC+8 · ${esc(d.signal)}</div>
        ${d.reasons.length?`<ul class="warn">${d.reasons.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:`<p>验证通过。你可以在三分钟内确认启动独立模拟策略。</p>`}
        <div class="flex"><button class="accent" id="dAuthorize" ${d.proof?"":"disabled"}>授权自动模拟</button><button data-go="test" class="outline">重新回测</button></div>`)}
        ${block("新闻与历史决策",`<p>${esc(d.news)}</p>${d.prev.length?events(d.prev):'<p class="hint">本合约暂无历史决策。</p>'}`,`<button class="link" data-go="memory">决策记忆 →</button>`)}`;
        if(!d.proof)return;
        $("dAuthorize").onclick=()=>{
            const p=d.spec;
            modal("确认启动自动模拟",`<p>${esc(p.symbol)} · ${stratNames[p.kind]} · ${p.period} · ${sideNames[p.side]}</p><p>仓位 ${p.size}% · 止损 ${p.stop}% · 止盈 ${p.take}% · 日亏 ${p.dayLoss}% · 回撤 ${p.maxDD}%</p><p class="hint">在竞技场创建独立模拟账户，按信号尝试虚拟开平仓。不会向交易所发送订单。报价失效或服务停止会影响执行，可在竞技场手动暂停。</p><button id="dConfirm" class="accent">确认启动模拟</button>`);
            $("dConfirm").onclick=async()=>{
                $("dConfirm").disabled=$("dAuthorize").disabled=true;
                try{
                    await post("automate",{spec:p,proof:d.proof,confirm:true});
                    $("modal").close();openLab("arena",p.symbol);
                }catch(e){if($("dConfirm"))$("errorText").textContent=e.message+" 请重新评审或在竞技场核对状态。"}
            };
        };
    }

    window.openReviewedStrategy=data=>{
        draftSpec={...data.spec};labSym=data.spec.symbol;labPeriod=data.spec.period;
        openDesk("debate");renderDebate(data);
    };
    function credentials(action="login"){
        const reg=action==="register";
        modal(reg?"注册研究账户":"登录研究账户",`<form id="dLogin">
        <label>账号<input autocomplete="username" id="dUser" required minlength="3" maxlength="30" placeholder="3–30 位汉字、字母、数字、_ 或 -"></label>
        <label>密码<input type="password" autocomplete="${reg?"new":"current"}-password" id="dPass" required minlength="10" maxlength="128" placeholder="至少 10 位，请用独立密码"></label>
        <p class="hint">登录后保存模拟账本、策略和研究记录。访客记录不会合并，模型密钥和实盘数据不会存入档案。${reg?"演示账户暂不支持找回密码。":""}</p>
        <div class="flex"><button id="dSubmit" class="accent">${reg?"注册并登录":"登录"}</button><button type="button" class="link" id="dToggle">${reg?"已有账户，去登录":"注册新账户"}</button></div></form>`);
        $("dToggle").onclick=()=>credentials(reg?"login":"register");
        $("dLogin").onsubmit=async e=>{
            e.preventDefault();
            const id=dialogSeq;
            $("dSubmit").disabled=$("dToggle").disabled=true;
            try{
                const a=await post("profile",{action,name:$("dUser").value.trim(),password:$("dPass").value});
                if(id!==dialogSeq)return;
                sessionStorage.setItem("qa-profile-v1",a.token);
                location.reload();
            }catch(e){
                if(id===dialogSeq){
                    $("errorText").textContent=e.message;
                    $("dSubmit").disabled=$("dToggle").disabled=false;
                }
            }
        };
    }
    function guest(){
        sessionStorage.removeItem("qa-profile-v1");
        sessionStorage.removeItem("quantagent-tab-v1");
        location.reload();
    }
    async function profileAction(action,show=true){
        try{
            profile=await post("profile",{action});
            if(!profile.name)return guest();
            $("profileBtn").textContent=profile.error?"同步异常":profile.name;
            if(!show)return;
            modal("我的研究账户",`<p>${esc(profile.name)} · ${cloudDemo?"云端档案":"本机档案"}</p>
               <p class="hint">${profile.synced?"最近同步 "+timeStr(profile.synced):"正在准备档案"}<br>仅保存模拟与研究数据。退出后，需重新登录才能继续查看。</p>
               <p class="warn">${esc(profile.error)}</p><div class="flex"><button class="accent" id="dSync">立即同步</button><button class="outline" id="dLogout">同步并退出</button></div>`);
            $("dSync").onclick=()=>profileAction("sync");
            if(profile.error){
                $("dLogout").parentElement.insertAdjacentHTML("afterend",'<button class="link" id="dDiscard">放弃未同步更改并退出</button>');
                $("dDiscard").onclick=async()=>{
                    if(!window.confirm("确认放弃本页未同步的更改？已保存的档案会保留。"))return;
                    try{
                        await post("profile",{action:"discard",confirm:true});
                        guest();
                    }catch(e){toast(e.message)}
                };
            }
            $("dLogout").onclick=async()=>{
                $("dLogout").disabled=true;
                for(let i=0;i<6;i++){
                    try{
                        await post("profile",{action:"logout"});
                        guest();return;
                    }catch(e){
                        if(i===5||!e.message.includes("请求")){
                            if($("dLogout")){
                                $("errorText").textContent=e.message;
                                $("dLogout").disabled=false;
                            }
                            return;
                        }
                        await new Promise(done=>setTimeout(done,400));
                    }
                }
            };
        }catch(e){toast(e.message)}
    }
    $("profileBtn").onclick=()=>ownerSession?profileAction("status"):credentials();
    if(ownerSession){
        $("profileBtn").textContent="我的账户";
        if(cloudDemo){
            $("demoNote").firstElementChild.nextSibling.textContent=" 登录账户自动同步模拟与研究记录，空闲 20 分钟后需重新登录。";
            document.querySelector("footer span:last-child").textContent="仅限模拟 · 页面可见时同步行情";
        }
        profileAction("status",false);
    }
    openDesk();
})();
