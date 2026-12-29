
"use strict";
(()=>{
    const examples=[
        ["查行情","分析 ETH 的 1 小时走势"],
        ["跑研究","研究 ETH 最近 30 天的策略，1 小时周期，最大回撤不超过 10%，生成研报"],
        ["看新闻","查看 BTC 相关新闻"],
        ["查持仓","查看我的模拟账户持仓"],
        ["打开页面","打开风险中心"]
    ];
    const panel=document.createElement("section"),launch=document.createElement("button");
    panel.id="qaAssistant";
    panel.hidden=true;
    panel.setAttribute("aria-labelledby","qaTitle");
    panel.innerHTML=`
      <div class="qaHead">
        <div class="qaMark">${ico("spark")}</div>
        <div><h2 id="qaTitle">AI 助手</h2><button id="qaModel" title="管理模型和额度"></button></div>
        <button id="qaReset" type="button" title="清空本页对话" aria-label="清空本页对话">${ico("erase")}</button>
        <button id="qaClose" type="button" title="收起（Esc）" aria-label="收起助手">${ico("x")}</button>
      </div>
      <div id="qaLog" tabindex="0" role="log" aria-label="任务与回复" aria-live="polite"></div>
      <div class="qaFoot">
        <div id="qaChips"></div>
        <form id="qaForm">
          <textarea id="qaInput" rows="2" maxlength="480" aria-label="向全局助手提问" placeholder="说出要做的事，也可以接着问…" required></textarea>
          <div><small id="qaContext"></small><button id="qaStop" type="button" hidden>停止</button>
          <button id="qaSubmit" type="submit" aria-label="发送任务">${ico("up")}</button></div>
        </form>
        <div id="qaPrivacy"></div>
      </div>`;
    launch.id="qaLaunch";
    launch.innerHTML=ico("spark")+'<span>问 AI</span>';
    launch.setAttribute("aria-controls",panel.id);
    launch.setAttribute("aria-expanded","false");
    launch.setAttribute("aria-label","打开全局 AI 助手");
    launch.title="打开 AI 助手（Ctrl / ⌘ + K）";
    document.body.append(launch,panel);

    let focusFrom=null,active=null,context=null,study=null,prior=null,history=[];
    const log=$("qaLog"),input=$("qaInput");
    const help="我可以查行情和新闻、比较策略、解释风控结果，或打开工作台中的功能。模拟操作需要写明币种并由你手动确认。";
    const pagePair=()=>$("qtPair")?.value||$("mxPair")?.value||$("wfPair")?.value||
        (!$("labPage").hidden?labSym:paperMode?paperSymbol:symbol)||"BTCUSDT";
    const activePair=()=>context?.symbol||pagePair();
    const activePeriod=()=>context?.period||($("qtPeriods")?.querySelector(".active")?.textContent||(!personal&&$("deskPage").hidden?period:"1h")).trim();
    const followups={
        research:[["解释结论","为什么得出这个结论？"],["换合约","换成 BTC 再跑一次"],["改参数","最大回撤改为 5% 再跑一次"],["导出研报","下载 PDF 研报"]],
        market:[["相关消息","查看相关新闻"],["看买卖盘","买卖谁更活跃？"],["做回测","研究最近 30 天的策略，1 小时周期"]],
        news:[["查走势","分析当前走势"],["打开雷达","打开市场雷达"]],
        portfolio:[["看模拟账户","打开模拟账户"],["指令示例","帮助"]]
    };
    function refresh(){
        const running=!!active;
        launch.classList.toggle("running",running);
        launch.querySelector("span").textContent=running?"进行中":"问 AI";
        $("qaModel").textContent=modelLabel()+"  ›";
        $("qaPrivacy").textContent=config?"问题和相关工具摘要可发送给模型。请勿输入密钥。":"正在使用规则计算。模拟操作需确认。";
        $("qaContext").textContent=running?"处理中，可收起助手":(context?"沿用 ":"当前 ")+activePair().replace("USDT","")+" · 本页会话";
        $("qaSubmit").hidden=running;
        $("qaStop").hidden=!running;
        $("qaReset").disabled=running;
        $("qaModel").disabled=running;
        input.readOnly=running;
        if($("qaGo"))$("qaGo").disabled=running;
        const chips=$("qaChips");
        chips.replaceChildren();
        if(!running)for(const [title,task] of followups[context?.type]||examples.slice(0,4)){
            const text=title==="换合约"&&activePair()==="BTCUSDT"?task.replace("BTC","ETH"):task;
            addButton(chips,title,()=>submit(text)).title=text;
        }
    }
    window.updateAssistantModel=refresh;
    function addButton(parent,title,action){
        const b=document.createElement("button");
        b.type="button";b.textContent=title;b.onclick=action;parent.append(b);
        return b;
    }
    function welcome(){
        log.innerHTML=`<div class="qaWelcome"><h3>今天想研究什么？</h3><p>可以直接发起任务，也可以问我怎么用。</p></div>`;
        const box=log.firstChild;
        for(const [title,task] of examples){
            const b=addButton(box,title,()=>submit(task));
            b.innerHTML=`<b>${esc(title)}</b><span>${esc(task)}</span>${ico("up")}`;
        }
    }
    window.mountAssistantEntry=()=>{
        const host=$("assistantEntry");
        if(!host)return;
        host.innerHTML=`<form id="qaHome">
          <label for="qaQuery">${ico("spark")}<span>问 AI</span></label>
          <input id="qaQuery" aria-label="输入任务" maxlength="480" autocomplete="off" placeholder="查行情、回测策略、解释风险…" />
          <kbd>Ctrl K</kbd><button id="qaGo" type="submit">发送 ${ico("up")}</button>
        </form><div id="qaHomeExamples"><span>试一试</span></div>`;
        $("qaGo").disabled=!!active;
        for(const [title,task] of [["研究 ETH 近 30 天",examples[1][1]],["比较 BTC 和 ETH","比较 BTC 和 ETH 的行情"],["查看模拟持仓",examples[3][1]],["更多示例",""]]){
            addButton($("qaHomeExamples"),title,()=>{open();if(task)submit(task);else if(!active)showHelp()});
        }
        $("qaHome").onsubmit=e=>{
            e.preventDefault();
            const text=$("qaQuery").value.trim();
            if(!active)$("qaQuery").value="";
            open();if(text)submit(text);
        };
    };
    function open(){
        if(panel.hidden)focusFrom=document.activeElement;
        panel.hidden=false;launch.hidden=true;launch.classList.remove("unread");
        launch.setAttribute("aria-expanded","true");
        refresh();log.scrollTop=log.scrollHeight;
        if(!active&&matchMedia("(pointer:fine)").matches)input.focus({preventScroll:true});
        else $("qaClose").focus({preventScroll:true});
    }
    function close(){
        panel.hidden=true;launch.hidden=false;launch.setAttribute("aria-expanded","false");
        (focusFrom?.isConnected?focusFrom:launch).focus({preventScroll:true});
    }
    function reset(){
        if(active)return;
        context=study=prior=null;history=[];input.value="";
        welcome();refresh();input.focus();
    }
    launch.onclick=open;
    $("qaClose").onclick=close;
    $("qaModel").onclick=openModel;
    $("qaReset").onclick=reset;
    $("qaForm").onsubmit=e=>{e.preventDefault();submit(input.value)};
    input.onkeydown=e=>{
        if(e.key==="Enter"&&!e.isComposing&&!e.shiftKey){e.preventDefault();submit(input.value)}
    };
    document.addEventListener("keydown",e=>{
        if(document.querySelector("dialog[open]")||e.isComposing)return;
        if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"){
            e.preventDefault();panel.hidden?open():close();
        }else if(e.key==="Escape"&&!panel.hidden){e.preventDefault();close()}
    });
    const scroll=()=>{log.scrollTop=log.scrollHeight};
    function bubble(question){
        log.querySelector(".qaWelcome")?.remove();
        while(log.childElementCount>=16)log.firstChild.remove();
        const row=document.createElement("article");row.className="qaTurn";
        row.innerHTML=`<div class="qaUser">${esc(question)}</div>
            <div class="qaAgent">${ico("spark")}<b>QuantAgent</b><small role="status">正在识别任务…</small></div>
            <div class="qaTrace"></div><div class="qaOutput"></div><div class="qaActions"></div>`;
        log.append(row);scroll();
        const status=row.querySelector("small"),trace=row.querySelector(".qaTrace"),
            out=row.querySelector(".qaOutput"),buttons=row.querySelector(".qaActions");
        return {status,trace,out,buttons,
            show(label,text,html=""){
                status.textContent=label;
                out.innerHTML=(text?`<p>${esc(text)}</p>`:"")+html;
                scroll();
            },
            step(text){status.textContent=text;scroll()},
            button:(title,fn)=>addButton(buttons,title,fn)
        };
    }
    function showHelp(row){
        if(!row&&!log.querySelector(".qaWelcome"))row=bubble("还有哪些用法？");
        if(!row)return;
        row.show("功能说明",help);
        for(const [label,text] of [...examples,["模拟预览","模拟开多 ETH 100 USDT"],["查额度","还剩几次"]]){
            row.button(label,()=>{input.value=text;input.focus()});
        }
    }
    function jump(page,pair,tf){
        const tabs={mcp:"mcp",prefs:"prefs",bench:"bench",tools:"ops",runner:"runner",docs:"docs"};
        if(Object.hasOwn(tabs,page))openTools(tabs[page]);
        else if(["risk","debate","memory"].includes(page)){labSym=pair;openDesk(page)}
        else if(page==="settings"){openModel();return}
        else if(page==="learn"){$("learnNav").click();return}
        else if(["news","discover","lab","arena","team","monitor"].includes(page))openLab(page==="lab"?"test":page,pair);
        else if(page==="paper"){paperSymbol=pair;view(true,true)}
        else if(page==="market"){
            view(false);
            if(symbol!==pair||period!==tf){$("symbol").value=symbol=pair;period=tf;switchChart()}
        }else if(["home","showcase","flow","terminal","account","margin","quantlab","radar"].includes(page)){
            if(page==="flow")labSym=pair;
            $(page+"Nav").click();
            const select=page==="terminal"?$("qtPair"):page==="margin"?$("mxPair"):null;
            if(select&&select.value!==pair){select.value=pair;select.onchange?.()}
        }else return;
        close();window.scrollTo(0,0);
    }
    function remember(type,pair,tf,question,summary){
        context={type,symbol:pair,period:tf};
        if(summary)history=[...history,question.slice(0,230)+"\n"+summary.slice(0,650)].slice(-3);
    }
    const brief=ctx=>{
        const {task,review}=ctx,p=review.spec;
        const rows=task.results.map(r=>r.spec?
            `${r.symbol} · ${stratNames[r.spec.kind]}，留出收益 ${signed(r.validation.net,2)}%，同仓位持有 ${signed(r.validation.matched,2)}%，加压收益 ${signed(r.stress.net,2)}%，最大回撤 ${num(r.validation.draw,2)}%。`:
            `${r.symbol} 样本不足。`);
        return `${rows.join("\n")}\n${p.symbol} 回撤上限 ${p.maxDD}%，${review.verdict}。${review.reasons.join("。")}`;
    };
    function saveStudy(ctx){
        prior=study;study=ctx;
        remember("research",ctx.review.spec.symbol,ctx.review.spec.period,ctx.text,brief(ctx));
    }
    window.assistantStudyReady=ctx=>{if(!active){saveStudy(ctx);refresh()}};
    function reportActions(row,ctx){
        row.button("查看七步证据",()=>{close();openResearchResult(ctx)});
        row.button("下载 PDF",()=>WS.report(ctx.task,ctx));
        row.button("风控详情",()=>{close();openReviewedStrategy(ctx.review)});
    }
    function displayResearch(row,ctx){
        const {review:r,task}=ctx,p=r.spec;
        const rows=task.results.filter(x=>x.spec).map(x=>`<div class="qaResult">
            <b>${esc(x.symbol)} · ${esc(stratNames[x.spec.kind])}</b>
            <div>${metric("留出收益",pctText(x.validation.net),sign(x.validation.net))}${metric("持有对照",pctText(x.validation.matched),sign(x.validation.matched))}${metric("加压收益",pctText(x.stress.net),sign(x.stress.net))}</div></div>`).join("");
        row.show("研究完成",`${p.symbol} · ${r.verdict}\n${r.reasons.join("。")||"已通过本轮检查，未启动自动模拟。"}`,
            rows+`<small>回撤上限 ${p.maxDD}% · ${p.period} × ${p.count} 根 · 截至 ${esc(timeStr(r.end))}</small>`+
            `<details><summary>查看多空评审和新闻</summary><p>${esc(r.bull||r.good.join("。"))}</p><p>${esc(r.bear||r.bad.join("。"))}</p><p>${esc(r.chair||"未取得主持人意见，保留规则证据。")}</p><p>${esc(r.news)}</p></details>`);
        reportActions(row,ctx);
        if(prior)row.button("比较两次",()=>submit("比较最近两次研究"));
    }
    async function research(row,plan,job){
        const previous=plan.reuse?study?.plan:null;
        const pair=plan.explicit?plan.symbol:previous?.symbols[0]||plan.symbol;
        const ctx=await runAssistantResearch({text:plan.text,pair,previous,targeted:true,control:job,progress:(steps,i,ids)=>{
            row.step(`${i+1} / 7 · ${ids[i]}`);
            row.trace.innerHTML=ids.map((name,k)=>{
                const step=steps[k];
                const flag=step?.error?"err":step?.done?"ok":step?"live":"todo";
                return `<div class="${flag}"><i>${step?.done?"✓":k+1}</i><span>${name}</span><small>${step?.done?step.ms+" ms":step?.error?"已停止":step?"执行中":"等待"}</small></div>`;
            }).join("")+`<p>${esc(steps[i].text)}</p>`;
            scroll()
        }});
        if(job.cancelled)return;
        saveStudy(ctx);displayResearch(row,ctx);
    }
    async function markets(row,plan,text,job){
        const {symbol:pair,period:tf,symbols}=plan;
        row.step("正在读取行情…");
        const quotes=await Promise.all(symbols.map(symbol=>post("market",{symbol,period:tf})));
        if(job.cancelled)return;
        const summary=quotes.map(m=>{
            const source=m.stale||Date.now()-m.ts>45000?"历史快照":"行情";
            return `${m.symbol} · ${source} ${timeStr(m.ts)}\n价格 ${short(m.price)} USDT，24 小时 ${signed(m.pct,2)}%，${tf} 收盘价最大回撤 ${m.trend["收盘价最大回撤%"]}%。`;
        }).join("\n\n");
        let label="行情工具",explanation="";
        row.show(label,summary);
        if(quotes.length===1&&/趋势|走势|分析|总结|成交|买卖|买盘|卖盘|资金|均线|主动|回撤/.test(text)){
            const a=await post("ask",{id:quotes[0].id,symbol:pair,question:text,config},e=>{
                if(!job.cancelled&&e.type==="step")row.step(e.text)
            }).catch(e=>({mode:"行情工具",warning:e.message,tools:[]}));
            if(job.cancelled)return;
            label=a.mode;
            explanation=[a.answer,a.warning].filter(Boolean).join("\n");
            row.show(label,summary+"\n\n"+explanation,a.tools?.length?WS.jview(a.tools,"查看行情工具结果"):"");
        }
        remember("market",pair,tf,text,summary+"\n"+explanation);
        for(const s of symbols)row.button("查看 "+s.slice(0,-4)+" 图表",()=>jump("market",s,tf));
        row.button("查看新闻",()=>submit("查看 "+pair+" 相关新闻"));
    }
    async function respond(row,text,job){
        await modelReady;
        if(job.cancelled)return;
        const pair=activePair(),tf=activePeriod();
        const plan=await post("assist",{text,symbol:pair,period:periods.includes(tf)?tf:"1h",config,
            hasStudy:!!study,last:context?.type,recent:[...history,study?brief(study).slice(0,950):""].join("\n").slice(-3950)});
        if(job.cancelled)return;
        const {symbol:s,period:t}=plan;
        switch(plan.action){
        case "research":return research(row,plan,job);
        case "market":return markets(row,plan,text,job);
        case "navigate":{
            const title=$(plan.page+"Nav")?.textContent||({runner:"后台运行",docs:"技术架构",team:"投研团队",monitor:"Agent 监控",news:"新闻关联",prefs:"模型与预算",mcp:"MCP 工具",bench:"对比评测",discover:"研究记录",memory:"决策记忆",debate:"多空评审"})[plan.page]||"功能页";
            const visible=!panel.hidden;
            row.show("页面导航",(visible?"已打开":"找到")+title+"。");
            row.button(visible?"再次打开":"打开页面",()=>jump(plan.page,s,t));
            if(visible)jump(plan.page,s,t);
            return;
        }
        case "explain":{
            if(!study)return showHelp(row);
            const current=study;
            const reasons=current.review.reasons;
            row.show(plan.text?"证据解读":"研究证据",plan.text||brief(current),
                plan.text?`<details><summary>核对原始结论</summary><p>${esc(brief(current))}</p></details>`:
                reasons.length?`<p>有任一项未通过就会暂停自动模拟。留出收益只看选好策略之后、没有参与筛选的历史数据。</p>`:"");
            reportActions(row,current);
            remember("research",current.review.spec.symbol,current.review.spec.period,text,brief(current));
            return;
        }
        case "compare":{
            if(!prior||!study){
                row.show("研究对比","需要本页内两次完成的研究。可以先跑一轮，再换个合约或调整回撤上限。");
                return;
            }
            const before=prior,after=study;
            row.show("研究对比","上一次\n"+brief(before)+"\n\n这一次\n"+brief(after),
                "<small>两次研究的标的、策略或样本区间可能不同，请核对报告后再比较。</small>");
            row.button("上一次报告",()=>WS.report(before.task,before));
            row.button("本次报告",()=>WS.report(after.task,after));
            return;
        }
        case "report":
            if(!study){
                row.show("研报","本页还没有研究结果。先做一次研究，完成后即可下载 PDF。");
                row.button("填入研究示例",()=>{input.value=examples[1][1];input.focus()});
            }else{
                row.show("研报","已准备好 "+study.review.spec.symbol+" 的研究报告。");
                reportActions(row,study);
            }
            return;
        case "term":{
            const term=findTerm(text);
            row.show("名词解释",term?term.name+"\n"+term.text:"没有精确匹配的词条，打开词典可以按主题查看。");
            const b=row.button("打开词典",null);b.dataset.learn=term?.name||"";return;
        }
        case "quota":{
            const d=await post("workspace",{symbol:s,sharedUsage:config?.format==="shared"});
            const left=Math.max(0,d.prefs.maxCalls-d.calls);
            row.show("模型与预算",config?.format==="shared"?Number.isInteger(d.sharedRemaining)?
                `今天共享 AI 最多还可请求 ${Math.min(d.sharedRemaining,left)} 次。一次完整研究最多用 4 次，北京时间零点重置。`:"暂时无法读取共享额度。":
                config?`个人请求上限内还可用 ${left} 次。`:"正在使用规则计算，不消耗模型额度。");
            row.button("模型设置",openModel);return;
        }
        case "news":{
            row.step("正在关联新闻与行情…");
            const r=await post("news",{symbol:s});
            const items=r.items.slice(0,4).map(a=>`${timeStr(a.time).slice(5,16)} · ${a.source}\n${a.title}`+
                (a.after==null?"":`\n发布后 15 分钟 ${signed(a.after,3)}%`));
            const summary=items.join("\n\n")||"当前没有可核对的相关标题。";
            row.show(s+" · 新闻关联",summary,`<small>${esc(r.unavailable?.length?"部分来源暂不可用。":"")}涨跌只描述时间上的变化，不能证明因果。</small>`);
            row.button("完整新闻与来源",()=>jump("news",s,t));
            if(!job.cancelled)remember("news",s,t,text,summary);return;
        }
        case "portfolio":
        case "preview":{
            row.step("核对普通模拟账本…");
            const d=await post("paper",{action:"view",symbol:s});
            if(job.cancelled)return;
            if(plan.action==="preview"){
                const r=await post("command",{question:plan.command,symbol:s,version:d.version});
                if(job.cancelled)return;
                row.show("模拟预览 · 尚未执行",r.plan.title+"\n方案有效至 "+t8(r.plan.expires)+"，需要再次确认。");
                row.button("核对模拟方案",()=>{close();showPlan(r.plan,r.mode)});
            }else{
                const positions=Object.entries(d.positions).map(([key,p])=>`${key} · ${p.dir==="long"?"多":"空"} ${short(p.qty)}，均价 ${short(p.entry)}，浮盈亏 ${p.floating==null?"待更新":signed(p.floating,2)+" USDT"}`);
                row.show("普通模拟账户",`可用 ${num(d.available)} USDT · 净值 ${d.equity==null?"暂无有效报价":num(d.equity)+" USDT"}\n挂单 ${d.orders.length} 笔，持仓 ${positions.length} 个\n${positions.join("\n")}`,
                    "<small>仅虚拟资金，首次体验包含 BTC 历史样例。账本明细不进入后续模型上下文。</small>");
                remember("portfolio",s,t);
            }
            row.button("查看模拟账户",()=>jump("paper",s,t));
            return;
        }
        case "answer":
            row.show(plan.generated?"助手解读":"操作提示",plan.text);
            if(plan.generated)history=[...history,text.slice(0,230)+"\n"+plan.text.slice(0,650)].slice(-3);
            return;
        default:showHelp(row)
        }
    }
    async function submit(raw){
        const text=raw.trim();
        if(!text||active)return;
        if(/sk-[\w.-]{12,}|(?:api.?key|secret|密码|私钥|密钥)\s*[:：=]\s*\S+/i.test(text)){
            toast("请勿在对话中填写密钥或密码。");return;
        }
        const job={cancelled:false};
        active=job;input.value="";refresh();
        const row=bubble(text);
        try{
            await respond(row,text,job);
        }catch(e){
            if(!job.cancelled){
                row.show("未完成",e.message);
                row.button("编辑后重试",()=>{input.value=text;input.focus()});
            }
        }finally{
            if(job.cancelled){
                row.buttons.replaceChildren();
                row.show("已停止","不会再继续下一步。已发送的请求仍可能计入额度。");
            }
            if(panel.hidden&&row.status.textContent!=="页面导航")launch.classList.add("unread");
            active=null;refresh();scroll();
            if(!panel.hidden&&matchMedia("(pointer:fine)").matches)input.focus({preventScroll:true});
        }
    }
    $("qaStop").onclick=()=>{
        if(!active||active.cancelled)return;
        active.cancelled=true;
        if(active.taskId)post("task",{id:active.taskId,cancel:true}).catch(()=>{});
        $("qaContext").textContent="已请求停止，等待当前步骤结束";
    };
    welcome();refresh();window.mountAssistantEntry();
})();
