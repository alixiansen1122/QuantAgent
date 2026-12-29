"use strict";
(() => {
    const {panel,head,table,metrics,cell,jview,fail,button,chart,report}=WS;
    const ids=["规划","取证","筛选","验证","因子与风险","多空评审","风控决策"];
    const icons=["spark","layers","activity","line","candles","spark","lock"];
    const explain=[
        ["先把想法写成可以检查的条件，包括研究哪种资产、看多长时间、愿意承担多大风险。","量化交易"],
        ["先让工具计算行情，再让模型解释数字。这里的市场价格变化和策略的收益是两回事。","MCP"],
        ["只比较前一段历史上的候选规则。选出一套规则后，固定参数再去考试。","过拟合"],
        ["看留出的数据。先检查能否跑赢不交易和同等资金买入持有，再看提高成本后还能否盈利。","样本外验证"],
        ["回撤衡量资金从高点跌了多少。因子是用来观察市场的特征，相关性不能证明因果。","回撤"],
        ["同一份证据分别交给支持方和质疑方，主持人汇总分歧。观点不会直接变成订单。","Agent"],
        ["自动模拟要先通过程序检查，再由用户确认。任何一项未通过，都可以展开证据寻找原因。","拦截"]
    ];
    let secondary=null,last=null,playing=null;
    const model=()=>config?.format==="shared"?modelLabel():config?.model||"规则计算";
    window.refreshModelPanel=next=>{
        if(!next)secondary=null;
        const tab=document.querySelector("#toolsPage .wsTabs .active")?.dataset.tooltab;
        if(["prefs","bench"].includes(tab))openTools(tab);
    };
    function quotaText(d){
        if(config?.format!=="shared")return "";
        return Number.isInteger(d.sharedRemaining)?
          " 共享额度今日还可用 "+Math.min(d.sharedRemaining,Math.max(0,d.prefs.maxCalls-d.calls))+" 次。":" 共享额度由全站与个人上限共同限制。";
    }
    const reviewModel=()=>secondary?.model||model();
    const delay=ms=>new Promise(r=>setTimeout(r,ms));
    const onePair=(id,val)=>`<select class="qaSelect" id="${id}" aria-label="合约">${coinSet().map(c=>`<option value="${c}" ${val===c?"selected":""}>${c}</option>`).join("")}</select>`;
    const viewCard=(label,value)=>`<div class="wsNote"><small>${esc(label)}</small><div>${esc(value)}</div></div>`;
    function pipeline(state,active){
        return `<div class="wsChain">${ids.map((label,i)=>{
            const row=state[i]||{};
            return `<button type="button" data-node="${i}" class="${i===active?"wsFocus":""} ${row.error?"wsBad":row.done?"wsDone":row.start?"wsLive":""}">
                 <span>${ico(icons[i])}<b>0${i+1}</b></span><strong>${label}</strong>
                 <small>${row.error?"中止":row.done?row.ms!=null?row.ms+" ms":"已完成":row.start?"执行中":"等待"}</small></button>`;
        }).join("")}</div>`;
    }
    function decision(review){
        return `<div class="wsTwo">${viewCard("多方 · 支持条件",review.bull||review.good.join(" "))}${viewCard("空方 · 反方证据",review.bear||review.bad.join(" "))}</div>`+
          viewCard("主持人 · 综合意见",review.chair||"未取得模型意见，由程序直接核对风控条件。");
    }
    function riskBody(risk){
        const r=risk.strategy;
        return metrics([["VaR 95%",num(r.var,3)+"%"],["CVaR 95%",num(r.cvar,3)+"%"],["最大回撤",num(r.dd)+"%"],["重采样亏损占比",num(risk.mc.negative)+"%"]])+
        table(["因子","IC","Rank IC","样本"],risk.factors.map(f=>[esc(f.name),cell(f.ic,3,""),cell(f.rank,3,""),f.n]))+
        '<p class="hint">按单根收益计算历史损失。因子 IC 使用下一根收益，缺少变动时不计算相关性。</p>';
    }
    const compare=rs=>table(["合约","候选","验证收益","持有对照","压力收益","结论"],rs.map(x=>x.spec?[x.symbol,esc(stratNames[x.spec.kind]),cell(x.validation.net),cell(x.validation.matched),cell(x.stress.net),x.eligible?"通过":"未通过"]:[esc(x.symbol),"—","—","—","—","数据不足"]));
    function mount(parent,state,active,onPick){
        const repaint=idx=>{
            const step=state[idx]||{};
            parent.innerHTML=pipeline(state,idx)+panel(`0${idx+1}　${ids[idx]}`,
              `<div class="stepReading">${explain[idx][0]}<button type="button" data-learn="${explain[idx][1]}">什么是${explain[idx][1]}？</button></div><p class="${step.error?"warn":step.done?"":"wsRunning"}">${esc(step.text||"等待前置步骤完成")}</p>`+
              (step.html||"")+(step.input?jview(step.input,"输入参数"):"")+(step.output?jview(step.output,"输出证据"):""),
              `<span class="hint">${esc(step.tool||"")}</span>`);
            parent.querySelectorAll("[data-node]").forEach(b=>b.onclick=()=>(onPick||repaint)(+b.dataset.node));
        };
        repaint(active);
    }
    function drawResult(ctx,doc){
        const {task,review}=ctx;
        doc.innerHTML=panel("研究完成 · "+esc(review.verdict),
            `<p>${esc(review.reasons.join("。")||"通过当前风控检查，需手动授权才会启动独立模拟。")}</p>`+
            compare(task.results)+`<div class="wsBtns">${button("wfReview","查看风控与授权","accent")}${button("wfStudy","完整研究记录")}${button("wfPdf","下载 PDF 研报")}</div>`);
        $("wfPdf").onclick=()=>report(task,ctx);
        $("wfStudy").onclick=()=>{currentStudy=task.id;openLab("discover",review.spec.symbol)};
        $("wfReview").onclick=()=>openReviewedStrategy(ctx.review);
    }
    window.openFlow=async preset=>{
        const alive=openWorkspace("flow"),host=$("flowPage");
        host.innerHTML=head("AI 投研","输入想检验的买卖规则，逐步查看证据。研究本身不会下单。",button("toTools","模型与预算")+button("toDemo","回放历史案例"))+
            panel("研究目标",`<textarea id="wfText" maxlength="500" aria-label="研究目标">${esc(preset||last?.text||"研究 ETH 最近 30 天的策略，1 小时周期，最大回撤不超过 10%。")}</textarea>
            <div class="wsRow"><div class="wsFields">${onePair("wfPair",labSym)}<label class="wsCheck"><input type="checkbox" id="wfRepair" checked> 数据不足时允许缩短样本并重试一次</label></div>
            ${button("wfStart","运行投研工作流","accent")}</div>
            <div id="wfMemory" class="hint"></div><p id="wfCost" class="hint"></p>`) +
            `<div id="wfTrace"></div><div id="wfResult"></div>`;
        $("toTools").onclick=()=>openTools("prefs");
        $("toDemo").onclick=()=>openShowcase();
        $("wfPair").onchange=refresh;
        mount($("wfTrace"),last?.state||[],last?6:0);
        if(last)drawResult(last,$("wfResult"));
        async function refresh(){
            const value=$("wfPair").value;
            try{
                const d=await post("workspace",{symbol:value,sharedUsage:config?.format==="shared"});
                if(!alive()||value!==$("wfPair").value)return;
                const a=d.memory;
                $("wfMemory").textContent=`未指定合约时使用 ${value}。该合约最近 ${a.n} 项记录，${a.blocked} 项未通过或亏损。默认仓位 ${a.size}%${a.adapted?"（按记忆调低）":""}，文本中的明确数值优先。`;
                $("wfCost").textContent=`规划 · ${model()}　评审 · ${reviewModel()}　最多 ${Number(!!config)+(config||secondary?3:0)} 次模型请求。个人预算已用 ${d.calls}/${d.prefs.maxCalls} 次。${quotaText(d)}${reportQuotaText(d)}`;
            }catch(e){if(alive())$("wfMemory").textContent=e.message}
        }
        refresh();
        $("wfStart").onclick=async()=>{
            const text=$("wfText").value.trim();
            if(!text)return toast("请填写目标");
            const pair=$("wfPair").value,repair=$("wfRepair").checked;
            $("wfStart").disabled=true;
            $("wfResult").replaceChildren();
            try{
                const ctx=await runResearch({text,pair,repair,alive,
                    progress:(state,i)=>mount($("wfTrace"),state,i)});
                if(alive()){
                    drawResult(ctx,$("wfResult"));
                    window.assistantStudyReady?.(ctx);
                }
            }catch(e){
                if(alive())$("wfResult").innerHTML=fail("流程已停止。已创建的历史任务可在自主研究页查看。");
            }finally{if(alive()){$("wfStart").disabled=false;refresh()}}
        };
    };

    async function runResearch({text,pair,previous,repair=false,progress,control={},alive=()=>true,targeted=false}){
        function check(){
            if(control.cancelled||!alive())throw Error("研究已停止。");
        }
        const primary=config,analyst=secondary||config;
        const repairLog=[],state=[];
        let i=-1;
        const update=()=>{
            check();
            progress(state,i,ids);
        };
        function begin(tool,message,input){
            state[++i]={start:Date.now(),tool,text:message,input};update();
        }
        function done(message,html="",output=null){
            Object.assign(state[i],{text:message,html,output,done:true,ms:Date.now()-state[i].start});
            update();
        }
        function step(e){
            if(alive()&&e.type==="step"){state[i].text=e.text;update()}
        }
        try{
            begin("Intent · "+(previous?"沿用上次参数":model()),"读取同合约历史与偏好，解析研究目标。",{目标:text,默认合约:pair});
            let account=await post("workspace",{symbol:pair});
            check();
            if(account.reports>=account.reportLimit)throw Error("今日研报任务已达上限，北京时间零点重置。仍可下载已有研报。");
            const {stop,take,maxDD,dayLoss}=account.prefs;
            const base=previous?.spec||{...baseSpec,size:account.memory.size,stop,take,maxDD,dayLoss};
            const plan=await post("plan",{text,spec:base,symbols:previous?.symbols||[pair],targeted,config:previous?null:primary});
            if(previous&&!/均线|SMA|通道|动量|因子|突破|布林|BOLL|MACD|RSI|全策略|全部策略|所有策略|自适应|组合/i.test(text)){
                plan.kinds=previous.kinds;
            }
            const {symbols,kinds,spec}=plan;
            check();
            if(symbols[0]!==pair){
                account=await post("workspace",{symbol:symbols[0]});
                if(!/仓位|持仓比例|头寸|position/i.test(text))spec.size=account.memory.size;
            }
            const trace=account.memory;
            done(`${plan.mode} · ${symbols.join(" / ")}，${kinds.length} 个候选模板。${plan.warnings.join(" ")}`,
               viewCard("记忆与默认约束",`按首个合约 ${trace.symbol} 的近 ${trace.n} 项记录设置默认仓位 ${trace.size}%。当前研究仓位 ${spec.size}%，回撤上限 ${spec.maxDD}%。${trace.notes.join("。")}`),plan);
            begin("MCP · price_trend + trade_flow","读取已收盘行情和最近成交。",{symbol:symbols[0],period:spec.period});
            const calls=[];
            for(const name of ["price_trend","trade_flow"]){
                check();
                try{calls.push(await post("mcp",{name,symbol:symbols[0],period:spec.period}))}
                catch(e){repairLog.push(name+" 读取失败，跳过实时背景，继续历史验证。")}
            }
            done(`取回 ${calls.length} 项行情证据。${repairLog.join(" ")}`,calls.map(c=>jview(c.facts,c.name)).join(""),calls);
            begin("Research · screen","准备按合约读取连续行情并对比训练段表现。",{symbols,kinds,spec,repair});
            const created=await post("study",{kind:"experiment",repair,plan:{symbols,kinds,spec,news:true}});
            control.taskId=created.id;
            if(control.cancelled)await post("task",{id:created.id,cancel:true}).catch(()=>{});
            check();
            currentStudy=created.id;
            let t=created;
            while(isBusy(t.status)){
                await delay(650);
                check();
                t=await post("task",{id:t.id});
                state[i].text=t.message;
                state[i].html=table(["步骤","状态","耗时"],t.steps.map(x=>[esc(x.title),esc(x.state),x.ms+" ms"]));
                update();
            }
            control.taskId=null;
            if(t.status!=="完成")throw Error(t.message);
            done(`完成 ${t.steps.length} 个步骤，${t.passed} 个合约通过。`,state[i].html,t.steps);
            begin("Time split · holdout","核对留出段和成本压力。",{研究编号:t.id});
            const candidate=t.results.find(r=>r.eligible)||t.results.find(r=>r.spec);
            if(!candidate)throw Error("样本不足，请缩短周期。");
            const p=candidate.spec;
            done(`按合约顺序复核${candidate.eligible?"首个通过项":"首个可计算项，当前无通过项"} ${p.symbol}，共 ${p.count} 根。`,compare(t.results),t.results.map(x=>({symbol:x.symbol,spec:x.spec,validation:x.validation,reasons:x.reasons})));
            begin("Risk · IC / CVaR","检查因子与重采样波动。",p);
            const risk=await post("risk",{spec:{...p,count:Math.min(3000,p.count)},weights:{[p.symbol]:100}},step);
            done(`风险窗口截至 ${timeStr(risk.end)}，使用最多 3,000 根样本。`,riskBody(risk),risk.folds);
            begin("Debate · "+(analyst?.model||"规则计算"),"并行检查多空证据与新闻。",p);
            const review=await post("debate",{spec:p,config:analyst},step);
            done("单独复核历史验证、事件风险及报价时效。",decision(review),{good:review.good,bad:review.bad,news:review.news});
            begin("Gate · 只读风控","汇总验证结果。",{信号:review.signal});
            done(review.verdict,viewCard("最终依据",review.reasons.join("。")||"历史验证及实时风控已通过，等待模拟确认。"),{截止:timeStr(review.end),通过:!!review.proof});
            last={state,text,task:t,review,plan};
            return last;
        }catch(e){
            if(alive()&&!control.cancelled&&state[i]){
                Object.assign(state[i],{error:true,text:e.message,ms:Date.now()-state[i].start});
                update();
            }
            throw e;
        }finally{control.taskId=null}
    }
    window.runAssistantResearch=runResearch;
    window.openResearchResult=async ctx=>{
        last=ctx;
        await openFlow(ctx.text);
        $("wfPair").value=ctx.review.spec.symbol;
        $("wfPair").onchange();
        $("wfResult").scrollIntoView({block:"center"});
    };

    window.leaveShowcase=()=>clearInterval(playing);
    window.openShowcase=async()=>{
        const alive=openWorkspace("showcase"),box=$("showcasePage");
        box.innerHTML=head("项目演示","历史回放 · 不调用模型，不产生订单。",button("goLive","运行新研究","accent")+button("goDocs","技术架构"));
        $("goLive").onclick=()=>openFlow();
        $("goDocs").onclick=()=>openTools("docs");
        try{
            const d=await (await fetch("/case.json")).json();
            if(!alive())return;
            const r={...d,spec:d.choice,symbol:d.choice.symbol},rows=d.chart;
            const count=d.calls.filter(x=>x.output!=null).length;
            const cards=[
                {text:d.label,html:viewCard("研究设计","用 720 根一小时 K 线研究以太币合约。先用前约 70% 的数据挑选方案，最后约 30% 的数据留到验证时再用。"),tool:"Research · plan"},
                {text:d.question,html:viewCard("千问 Flash · 已记录的回复",d.answer)+chart([rows.map(x=>x[1])],rows.map(x=>timeStr(x[0]).slice(5,16)))+'<p class="hint">图中展示最后 72 根收盘价。回复使用有符号回撤，工具记录的是回撤幅度。</p>',output:d.tools,tool:"MCP · "+d.tools.map(x=>x.name).join(" / "),ms:d.ms},
                {text:`选定 ${stratNames[d.choice.kind]} 策略，窗口 ${d.choice.fast}/${d.choice.slow}。`,html:table(["步骤","状态","耗时"],d.steps.map(x=>[esc(x.title),x.state,x.ms+" ms"])),output:d.choice,tool:"screen"},
                {text:`全区间净收益 ${signed(d.full.net)}%，留出验证期却是 ${signed(d.validation.net)}%。同期用相同仓位一直持有，收益为 ${signed(d.validation.matched)}%。`,html:compare([r])+viewCard("淘汰依据",d.reasons.join("。")),output:d.validation,tool:"holdout"},
                {text:"单合约策略风险与因子相关性。",html:riskBody({...d,strategy:d.metrics}),ms:d.elapsed,tool:"risk"},
                {text:"千问 Flash 的三个角色复核同一份市场证据。",html:decision(d),output:{good:d.good,bad:d.bad},tool:"3 × qwen-flash"},
                {text:d.verdict,html:viewCard("为什么停下来？",`留出期净收益 ${signed(d.validation.net)}%，跑输现金（0%）和同仓位持有（${signed(d.validation.matched)}%）。把手续费和滑点调高后，净收益降至 ${signed(d.stress.net)}%。`)+viewCard("执行边界","未创建模拟策略，未发送交易指令。这个案例没有启动凭证。"),output:d.calls,tool:"gate"}
            ];
            box.insertAdjacentHTML("beforeend",`<div class="wsHero"><div><div class="wsKicker">ETHUSDT　/　${timeStr(d.at)} UTC+8</div><h2>这次研究为什么没有启动交易？</h2>
            <p>先看第 04 步的验证成绩，再看第 07 步为什么暂停。也可以从头自动回放。</p></div>
            <div class="wsBtns">${button("casePlay","▶ 自动回放","accent")}${button("caseNext","下一步")}${button("casePdf","下载研报")}</div></div>
            <div id="caseNodes"></div>`+panel("模型调用记录",metrics([["模型",d.mode],["总调用",d.calls.length+" 次"],["返回用量",count+" 次"],["实际运行",num((d.finished-d.at)/1000,1)+" 秒"]])+table(["调用","状态","耗时","输入 Token","输出 Token"],[...d.calls].reverse().map((x,i)=>[i+1,x.state,x.duration+" ms",x.input??"—",x.output??"—"]))+'<p class="hint">回放按阅读速度播放。部分接口未报告用量，表中保留空缺。</p>'));
            let step=0;
            const display=()=>{
                mount($("caseNodes"),cards.map((r,i)=>({...r,done:true})),step,i=>{step=i;stop();display()});
                $("caseNext").textContent=step===6?"从头开始":"下一步";
            };
            function stop(){clearInterval(playing);playing=null;$("casePlay").textContent=step>0&&step<6?"▶ 继续回放":"▶ 自动回放"}
            $("caseNext").onclick=()=>{step=(step+1)%7;stop();display()};
            $("casePlay").onclick=()=>{
                if(playing)return stop();
                if(step===6)step=0;
                display();$("casePlay").textContent="暂停";
                playing=setInterval(()=>{if(!alive())return clearInterval(playing);step++;display();if(step===6)stop()},6500);
            };
            $("casePdf").onclick=()=>report({results:[r],started:d.at},{review:{...r,spec:d.choice,reasons:d.blocks}});
            stop();display();
        }catch(e){if(alive())box.insertAdjacentHTML("beforeend",fail(e))}
    };

    const tabs={ops:"运行监控",mcp:"MCP 工具",prefs:"模型与预算",bench:"对比评测",runner:"后台运行",docs:"技术架构"};
    function aggregate(events){
        const finished=events.filter(x=>x.state!=="运行中"),ok=finished.filter(x=>x.state==="完成").length;
        const durations=finished.map(x=>x.duration).sort((a,b)=>a-b);
        return {total:events.length,success:finished.length?num(100*ok/finished.length,1)+"%":"—",
            fail:finished.length-ok,p95:durations.length?durations[Math.ceil(durations.length*.95)-1]+" ms":"—"};
    }
    window.openTools=async (tab="ops")=>{
        const alive=openWorkspace("tools"),host=$("toolsPage");
        host.innerHTML=head("工具与评测","查看当前会话轨迹、管理研究偏好与计量。",button("wsReload","刷新")+button("wsFlow","前往 AI 投研","accent"))+
            `<div class="periods wsTabs">${Object.entries(tabs).map(([key,name])=>`<button data-tooltab="${key}" class="${tab===key?"active":""}">${name}</button>`).join("")}</div><div id="wsOutlet">正在读取…</div>`;
        $("wsReload").onclick=()=>openTools(tab);
        $("wsFlow").onclick=()=>openFlow();
        host.querySelectorAll("[data-tooltab]").forEach(b=>b.onclick=()=>openTools(b.dataset.tooltab));
        const root=$("wsOutlet");
        try{
            if(tab==="docs")return docs(root);
            if(tab==="runner")return await runner(root,alive);
            const d=await post("workspace",{symbol,sharedUsage:config?.format==="shared"});
            if(!alive())return;
            if(tab==="prefs")return prefsPanel(root,d,alive);
            if(tab==="bench")return benchmarks(root,d,alive);
            const {events}=await post("monitor",{});
            if(!alive())return;
            if(tab==="mcp"){
                const result=await post("mcp",{});
                if(!alive())return;
                root.innerHTML=panel("只读工具库 · stdio",`<div class="wsFields">${onePair("wsToolPair",symbol)}<select id="wsToolPeriod" aria-label="周期">${options(periods,period)}</select></div>`+
                    table(["工具","说明","调用","成功率","P95",""],result.definitions.map(tool=>{
                        const a=aggregate(events.filter(x=>x.tool==="mcp/"+tool.name));
                        return [esc(tool.name),esc(tool.description),a.total,a.success,a.p95,`<button class="link" data-run="${esc(tool.name)}">试运行 →</button>`];
                    }))+`<p class="hint">统计以本会话最近 250 条轨迹为限。批量执行时，各工具的耗时包含同一次子进程启动与往返。个人复盘工具仅在授权上下文提供。</p><div id="wsToolOut"></div>`+jview(result.definitions,"输入参数与类型"),`<span class="hint">MCP ${esc(result.version)}</span>`);
                root.querySelectorAll("[data-run]").forEach(b=>b.onclick=async()=>{
                    const out=$("wsToolOut");
                    b.disabled=true;out.textContent="等待工具结果…";
                    try{
                        const r=await post("mcp",{name:b.dataset.run,symbol:$("wsToolPair").value,period:$("wsToolPeriod").value});
                        out.innerHTML=table(["字段","工具返回"],Object.entries(r.facts).map(([k,v])=>[esc(k),esc(v)]));
                    }catch(e){out.innerHTML=fail(e)}
                    finally{b.disabled=false}
                });
                return;
            }
            const a=aggregate(events),failed=events.filter(x=>!["完成","运行中"].includes(x.state));
            const render=rs=>table(["开始时间","步骤","工具","状态","耗时","输入 / 输出"],rs.map(e=>[timeStr(e.started).slice(5),esc(e.title),esc(e.tool),`<span class="${e.state==="完成"?"pos":"warn"}">${esc(e.state)}</span>`,e.duration+" ms",`${e.input??"—"} / ${e.output??"—"}`]));
            root.innerHTML=panel("当前会话 · 最近 250 条轨迹",metrics([["调用记录",a.total],["完成率",a.success],["P95 耗时",a.p95],["异常与降级",a.fail]]))+
              usage(d)+panel("调用明细",`<div id="wsRows">${render(events.slice(0,60))}</div>`,button("wsErrors","仅看异常"));
            let only=false;
            $("wsErrors").onclick=()=>{
                only=!only;$("wsErrors").textContent=only?"显示全部":"仅看异常";
                $("wsRows").innerHTML=only&&!failed.length?"暂无异常":render((only?failed:events).slice(0,60));
            };
        }catch(e){if(alive())root.innerHTML=fail(e)}
    };
    function usage(d){
        const names=Object.entries(d.models);
        return panel("当日模型用量",metrics([["请求 / 个人上限",`${d.calls} / ${d.prefs.maxCalls}`],["输入 Token",num(d.inputs,0)],["输出 Token",num(d.outputs,0)],["估算费用",d.reported&&(d.prefs.inRate||d.prefs.outRate)?num(d.cost,6):"—"]])+
          (names.length?table(["模型","请求","成功","平均耗时","有用量记录","估算费用"],names.map(([n,r])=>[esc(n),r.calls,r.ok,Math.round(r.duration/r.calls)+" ms",r.reported,r.reported&&(d.prefs.inRate||d.prefs.outRate)?num(r.cost,6):"—"])):"")+
          `<p class="hint">${esc(d.day)} UTC+8 · ${d.reported}/${d.calls} 次返回用量。${quotaText(d)}${reportQuotaText(d)}新建任务时计次，重复下载不扣次数。单价由用户配置，未报告部分不计入估算，实际费用以服务提供方为准。</p>`);
    }
    function prefsPanel(root,d,alive){
        const names={size:"默认仓位 %",stop:"止损 %",take:"止盈 %",maxDD:"最大回撤 %",dayLoss:"日亏 %",maxCalls:"每日请求上限",inRate:"每百万输入单价",outRate:"每百万输出单价",maxCost:"每日估算费用阈值"};
        const fields=(a,b)=>`<div class="wsFields">${Object.entries(names).slice(a,b).map(([k,t])=>`<label>${t}<input name="${k}" type="number" min="0" step="any" required value="${d.prefs[k]}"></label>`).join("")}</div>`;
        root.innerHTML=usage(d)+panel("模型分工",`<div class="wsTwo">${viewCard("规划、提问与工具选择",model())}${viewCard("投研工作流 · 多空评审与总结",reviewModel())}</div>
          <div class="wsBtns">${button("wsPrimary","设置主模型")}${button("wsSecondary","配置评审模型")}${secondary?button("wsClearModel","改为共用主模型"):""}</div><p class="hint">评审模型仅用于 AI 投研和指定的评测。密钥只在当前页面使用，刷新后清除。公开站点通过后端转发到选定的官方接口。</p>`)+
          panel("研究偏好与用量保护",`<form id="wsPrefs">${fields(0,5)}<label class="wsCheck"><input name="adapt" type="checkbox" ${d.prefs.adapt?"checked":""}> 根据历史记录降低默认研究仓位</label>
          <p class="hint">同合约最近八项记录至少两项亏损或被拦截，且占比过半或恰好一半时，把默认仓位减半。仅影响 AI 投研的默认参数，输入明确数值时以输入为准。</p>
          ${fields(5)}<p class="hint">请求上限设为 0 可停用模型。金额阈值设为 0 关闭费用检查，使用统一单价。达到阈值后拦截新请求，已发出、未报告用量或跨会话的调用可能导致超额。请另设供应商额度限制。</p>
          <button class="accent" type="submit">保存偏好</button> <span class="warn" id="wsSaveMsg"></span></form>`);
        $("wsPrimary").onclick=openModel;
        if(secondary)$("wsClearModel").onclick=()=>{secondary=null;openTools("prefs")};
        $("wsSecondary").onclick=()=>{
            modal("评审模型",`<label>服务<select id="wsProvider"><option value="dash">阿里云百炼 · 北京</option><option value="deep">DeepSeek</option><option value="glm">智谱</option><option value="openai">OpenAI</option><option value="claude">Anthropic</option></select></label>
              <label>模型 ID<input id="wsModel" autocomplete="off" maxlength="60"></label><label>专用 API Key<input id="wsKey" autocomplete="off" type="password"></label>
              <p class="hint">只使用你自己的限额密钥，不在此处请求模型。不要与他人共享密钥。</p>${button("wsOpt","使用此模型","accent")}`);
            const providers={
                dash:["openai","https://dashscope.aliyuncs.com/compatible-mode/v1","qwen-plus"],
                deep:["openai","https://api.deepseek.com/v1","deepseek-chat"],
                glm:["zhipu","https://open.bigmodel.cn/api/paas/v4","glm-4.7-flash"],
                openai:["openai","https://api.openai.com/v1",""],
                claude:["anthropic","https://api.anthropic.com/v1",""]
            };
            $("wsProvider").onchange=()=>{
                $("wsModel").value=providers[$("wsProvider").value][2];
                $("wsModel").readOnly=$("wsProvider").value==="glm";$("wsKey").value="";
            };
            $("wsProvider").onchange();
            $("wsOpt").onclick=()=>{
                const [format,url]=providers[$("wsProvider").value],model=$("wsModel").value.trim(),key=$("wsKey").value.trim();
                if(!model||!key||model.startsWith("sk-"))return $("errorText").textContent="请检查模型名称和密钥。";
                secondary={format,url,model,key,share:false};
                $("modal").close();openTools("prefs");
            };
        };
        $("wsPrefs").onsubmit=async e=>{
            e.preventDefault();
            const form=e.target.elements;
            const prefs=Object.fromEntries(Object.keys(names).map(k=>[k,+form.namedItem(k).value]));
            prefs.adapt=form.namedItem("adapt").checked;
            try{await post("workspace",{action:"save",prefs});if(alive()){toast("研究偏好已保存");openTools("prefs")}}
            catch(e){if(alive())$("wsSaveMsg").textContent=e.message}
        };
    }
    function benchmarks(root,d,alive){
        const b=d.bench;
        root.innerHTML=panel("策略参数理解评测",`<p>使用相同的三条合成指令，其中一条重复两次。比较四次完整参数的精确匹配率、重复一致性和延迟。调用失败或未执行的用例按未通过统计。</p>
            <div class="wsFields"><label>评测对象<select id="benchSelect"><option value="rules">本地规则</option>${config?`<option value="primary">主模型 · ${esc(model())}</option>`:""}${secondary?`<option value="secondary">评审 · ${esc(reviewModel())}</option>`:""}</select></label>
            <label>提示词版本<select id="benchVer"><option value="B">B · 约束与否定</option><option value="A">A · 基础提取</option></select></label>${button("wsEvaluate","运行四次评测","accent")}</div>
            <p class="hint" id="benchStatus">未配置模型时可测试规则。个人预算剩余 ${Math.max(0,d.prefs.maxCalls-d.calls)} 次。${quotaText(d)}</p>`,button("benchModel","配置模型"))+
            panel("近期结果",b.length?table(["时间","模型","版本","精确匹配率","重复一致","平均耗时"],b.map(x=>[timeStr(x.at),esc(x.model),esc(x.version),x.accuracy+"%",x.stable==null?"—":x.stable?"是":"否",x.mean+" ms"]))+b.map(x=>jview(x.trials,`${x.model} · ${x.version} · ${timeStr(x.at)}`)).join(""):'<p class="hint">还没有评测记录。</p>')+usage(d);
        $("benchModel").onclick=()=>openTools("prefs");
        $("wsEvaluate").onclick=async()=>{
            const cfg=({primary:config,secondary})[$("benchSelect").value]||null;
            if(cfg&&!confirm("确认向 "+cfg.model+" 发送最多四次合成指令？会使用模型额度。"))return;
            $("wsEvaluate").disabled=true;
            try{
                await post("benchmark",{config:cfg,version:$("benchVer").value,confirm:true},e=>{if(alive())$("benchStatus").textContent=e.text});
                if(alive())openTools("bench");
            }catch(e){if(alive()){$("benchStatus").textContent=e.message;$("wsEvaluate").disabled=false}}
        };
    }
    async function runner(root,alive){
        root.innerHTML=panel("行情守护",`<p>关闭网页后，已授权运行的模拟策略仍需持续获取行情。行情守护只为现有模拟账户提供公开数据。</p>
            <ol><li>使用本机版时，保持 Python 服务和电脑运行即可。服务重启后请重新确认模拟策略。</li>
            <li>云端用户先登录并启用所需模拟策略，再生成配对码，在自己的电脑上运行「启动行情守护.cmd」并输入配对码。</li>
            <li>配对码有效期两分钟。守护需保持电脑联网并持续运行，最多八小时。断开两分钟、退出账户或服务重启后需重新配对。</li></ol>
            <p class="warn">持续运行会使用网络和云端计算资源。停止守护不会平掉已有模拟仓位，网页还在运行时仍可能更新报价。</p>
            <div id="wsPairState" class="hint"></div><div class="wsBtns">${cloudDemo&&ownerSession?button("wsPair","生成配对码","accent")+button("wsRevoke","撤销授权"):""}<a class="outline" href="https://github.com/alixiansen1122/QuantAgent" target="_blank" rel="noreferrer">源码与脚本 ↗</a></div><div id="wsCode"></div>`);
        if(!cloudDemo||!ownerSession){$("wsPairState").textContent=cloudDemo?"请先登录云端账户。":"本机版无需云端配对。";return}
        async function run(action){
            try{
                const r=await post("companion",{action});
                if(!alive())return;
                if(action==="pair"){
                    $("wsCode").innerHTML=viewCard("仅显示一次，请勿转发",r.code);
                    $("wsPairState").textContent="等待配对…";
                }else{
                    $("wsPairState").textContent=r.active?`已连接 · 最近上报 ${timeStr(r.last)}`:r.pairing?"等待配对…":"尚未连接";
                    $("wsCode").replaceChildren();
                }
            }catch(e){if(alive())$("wsPairState").textContent=e.message}
        }
        $("wsPair").onclick=()=>run("pair");
        $("wsRevoke").onclick=()=>run("revoke");
        await run("status");
    }
    function docs(root){
        root.innerHTML=panel("系统架构",`<div class="wsArch">
            ${viewCard("浏览器 · 原生 JS / Canvas","交易终端、Agent 节点、模拟账本、PDF 导出")}
            <div>↓　HTTPS / JSON / NDJSON　↑</div>
            ${viewCard("Python 服务 · 会话隔离","云端使用独立进程。路由、请求校验、模型预算、轨迹与凭证管理。")}
            <div>↓</div><div class="wsThree">
            ${viewCard("MCP 子进程 · stdio","读取公开快照，执行报价、趋势和成交工具。")}
            ${viewCard("模型与投研","解析目标、工具选择、多空评审、数字核验。")}
            ${viewCard("量化计算","按时间分段回测、因子检验、组合配置、模拟成交。")}</div>
            <div>↓　限定字段同步　↓</div>
            ${viewCard("数据持久化","本机 SQLite 与文件账本，云端 PostgreSQL 版本校验。登录令牌和模型密钥不写入研究档案。")}
            </div>`)+panel("可复现的技术验证",`<div class="wsTwo">${viewCard("数据中断","实时接口不可用时标记历史快照，禁止使用旧盘口撮合。行情来自浏览器，云端结果仅作演示。")}
            ${viewCard("模型失败","保留程序算出的证据，工具和模型调用记录成功、耗时和异常。")}
            ${viewCard("防止未来数据泄漏","先锁定候选，再查看留出段结果。实验室含截断检查和参数版本对比。")}
            ${viewCard("授权与隔离","复核参数和样本指纹，重复提交或行情换线将使评审凭证失效。仅支持模拟。")}</div>
            <div class="wsBtns"><a class="outline" target="_blank" rel="noreferrer" href="https://github.com/alixiansen1122/QuantAgent#readme">GitHub 技术文档 ↗</a>
            <a class="outline" target="_blank" rel="noreferrer" href="https://github.com/alixiansen1122/QuantAgent/actions">自动化测试 ↗</a>${button("archCase","演示回放","accent")}</div>`);
        $("archCase").onclick=()=>openShowcase();
    }
    if(location.hash==="#showcase"){
        history.replaceState(null,"",location.pathname);
        openShowcase();
    }
})();
