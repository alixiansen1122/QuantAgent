"use strict";
(()=>{
    const api="https://fapi.binance.com";
    const tabs={crypto:"合约与强平",pulse:"情绪与链上",calendar:"宏观日历",stocks:"A 股与美股"};
    const lessons={
        crypto:["先看市场有多少持仓，再看多空双方各占多少。","持仓量","表示还没平仓的合约规模。它增加，只说明未平仓数量在增长。","多空账户比","用做多账户数除以做空账户数。比值为 1 时，两边账户一样多。","资金费率与强平","资金费率用于计算多空双方定期结算的费用。强平是保证金不足时发生的强制平仓。"],
        pulse:["看市场情绪和讨论热度，先核对统计范围。","恐慌与贪婪","读数靠近 0 表示恐慌，靠近 100 表示贪婪。","讨论情绪","词典只分析当前取到的英文样本。未匹配的词不会影响得分。","未确认转账","交易已经广播，尚未获得区块确认。金额可能包括转回给自己的找零。"],
        calendar:["按币种和影响级别筛选，提前了解本周有哪些数据要公布。","预期","来源给出的市场预测，公布后实际结果可能不同。","前值","上一期公布的数据，可与本期预期对照。","影响级别","标示事件的重要程度。红色的“高”表示值得留意，与涨跌方向无关。"],
        stocks:["选一只股票，看看按规则买卖和直接持有的历史差异。","前复权","把过去的价格调整到当前价格口径，减少分红、拆股带来的跳变。","基准","使用相同仓位直接买入并持有，作为简单的对照。","最大回撤","从某个历史高点到之后低点，账户价值最大的跌幅。回测只描述过去。"]
    };
    function teach(key){
        const [text,...items]=lessons[key];
        $("rdGuide").innerHTML=`<summary><b>怎么看</b><span>${text}</span></summary><div>${[0,2,4].map(i=>`<p><strong>${items[i]}</strong>${items[i+1]}</p>`).join("")}</div>`;
    }
    const presets={sh600519:"贵州茅台",sz000001:"平安银行",sh600036:"招商银行",sz300750:"宁德时代","usAAPL.OQ":"Apple","usNVDA.OQ":"NVIDIA","usMSFT.OQ":"Microsoft","usKO.N":"Coca-Cola"};
    const calendarURL="https://nfs.faireconomy.media/ff_calendar_thisweek.json";
    const stamp=t=>timeStr(t).slice(0,16);
    const choose=(map,val)=>Object.entries(map).map(([k,t])=>`<option value="${esc(k)}" ${val===k?"selected":""}>${esc(t)}</option>`).join("");
    const tag=(url,label)=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="rdLink">${esc(label)} ↗</a>`;
    const note=(url,label,body)=>`<div class="rdNote">${tag(url,label)}　${esc(body)}</div>`;
    const loadText='<div class="rdLoading" role="status">读取公开数据中…</div>';
    const shell=(name,id,extra="")=>WS.panel(name,`<div id="${id}">${loadText}</div>`,extra,"rdBlock");
    const chart=(values,times,color="#52e1b3")=>WS.chart([values],times.map(t=>stamp(t).slice(5)),[color],158);
    const sum=(xs,fn)=>xs.reduce((a,x)=>a+fn(x),0);
    const need=(flag,message="暂无可用记录，请稍后重试。")=>{if(!flag)throw Error(message)};
    let alive=()=>false,tab="crypto",pair="BTCUSDT",period="1h",stock="sh600519",epoch=0;
    let refresh,retry,socket,controller,events=[];
    const ok=n=>n===epoch&&alive();
    const errorPanel=e=>`<p class="rdError">${esc(e.message||"该数据源暂时不可用。")}</p>`;
    async function fetchJSON(url){
        try{
            const result=await fetch(url,{mode:"cors",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",
                signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8200)])});
            if(!result.ok)throw Error("http");
            return await result.json();
        }catch{
            throw Error("当前网络或来源限制了访问，请检查连接或稍后重试。");
        }
    }
    async function fill(id,n,url,label,job){
        try{
            const html=await job();
            if(ok(n))$(id).innerHTML=html;
        }catch(e){
            if(ok(n))$(id).innerHTML=errorPanel(e)+note(url,label,"本项未使用模拟数据补齐。");
        }
    }
    function stat(label,value,desc,color=""){
        return `<div class="rdStat"><div><small>${esc(label)}</small><strong class="${color}">${esc(value)}</strong></div><span>${esc(desc)}</span></div>`;
    }
    function disconnect(){
        clearTimeout(retry);
        const old=socket;socket=null;
        if(old)old.close();
    }
    function stop(){
        epoch++;
        controller?.abort();disconnect();clearTimeout(refresh);
    }
    function connect(n){
        if(!ok(n)||document.hidden||tab!=="crypto"||socket)return;
        const label=$("rdSock");
        const reconnect=()=>{
            if(!ok(n)||document.hidden)return;
            label.textContent="连接中断，15 秒后重试";
            retry=setTimeout(()=>connect(n),15000);
        };
        let s;
        try{s=new WebSocket(`wss://fstream.binance.com/market/ws/${pair.toLowerCase()}@forceOrder`)}
        catch{return reconnect()}
        socket=s;label.textContent="正在连接快照流";
        s.onopen=()=>{if(s===socket)label.textContent="已订阅 · "+t8(Date.now())};
        s.onerror=()=>s.close();
        s.onclose=()=>{if(s===socket){socket=null;reconnect()}};
        s.onmessage=e=>{
            if(!ok(n)||s!==socket||document.hidden)return;
            try{
                const o=JSON.parse(e.data).o;
                if(o.s!==pair||!["BUY","SELL"].includes(o.S)||!Number.isFinite(+o.T)||!Number.isFinite(+o.ap*o.z)||!(+o.ap>0&&+o.z>0))return;
                events=[{t:+o.T,price:+o.ap,count:+o.z,sell:o.S==="SELL"},...events].slice(0,60);
                renderEvents();
            }catch{}
        };
    }
    function renderEvents(){
        const link="https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Liquidation-Order-Streams";
        $("rdLiquid").innerHTML=(events.length?stat("观察到的成交额 · USDT",num(sum(events,x=>x.price*x.count)),`最近 ${events.length} 个快照`)+
            WS.table(["时间","强平方向","均价","数量","USDT"],events.slice(0,6).map(o=>[t8(o.t),o.sell?'<span class="neg">卖出</span>':'<span class="pos">买入</span>',short(o.price),short(o.count),num(o.count*o.price)])):
            `<div class="rdWait">${ico("activity")}<div>等待 ${esc(pair)} 强平成交<br><small>当前尚未收到有效快照</small></div></div>`)+
            note(link,"Binance WebSocket","仅统计此页收到的抽样快照，按成交均价 × 累计成交量估算。没有收到快照不代表市场没有强平。");
    }
    function visible(){
        if(!alive()||tab!=="crypto")return;
        if(document.hidden){disconnect();clearTimeout(refresh);$("rdSock").textContent="页面隐藏，已暂停"}
        else{connect(epoch);derivatives(epoch)}
    }


    function derivatives(n){
        if(!ok(n)||document.hidden)return;
        const query=new URLSearchParams({symbol:pair,period,limit:48});
        const oi=api+"/fapi/v1/openInterest?symbol="+pair;
        const oiH=api+"/futures/data/openInterestHist?"+query;
        const ratio=api+"/futures/data/globalLongShortAccountRatio?"+query;
        const funding=api+"/fapi/v1/fundingRate?symbol="+pair+"&limit=48";
        const records=async(url,key)=>{
            const response=await fetchJSON(url);
            need(Array.isArray(response));
            const values=response.filter(r=>r.symbol===pair&&Number.isFinite(+r[key])&&Number.isFinite(+(r.timestamp??r.fundingTime)));
            need(values.length>=2);return values;
        };
        const group=[
            fill("rdOpen",n,oiH,"Binance 持仓历史",async()=>{
                const [point,history]=await Promise.allSettled([fetchJSON(oi),records(oiH,"sumOpenInterest")]);
                const sample=history.value||[],p=point.value;
                const live=p?.symbol===pair&&Number.isFinite(+p.openInterest)&&Number.isFinite(+p.time);
                need(live||sample.length,"当前及历史持仓量暂不可用。");
                const values=sample.map(x=>+x.sumOpenInterest),times=sample.map(x=>+x.timestamp);
                const now=live?+p.openInterest:values.at(-1),time=live?+p.time:times.at(-1);
                const chg=values[0]>0?100*(values.at(-1)/values[0]-1):null;
                return stat((live?"持仓量":"最近历史持仓量")+" · "+pair.slice(0,-4),num(now),stamp(time))+
                    (sample.length?chart(values,times)+`<div class="rdRow"><span>历史窗口变化</span>${WS.cell(chg)}<span>末期名义价值 ${num(+sample.at(-1).sumOpenInterestValue/1e8)} 亿 USDT</span></div>`:
                    '<p class="rdError">未取到历史序列，仅显示当前读数。</p>')+
                    note(oiH,"Binance 持仓历史","未平仓合约对应的标的数量。")+tag(oi,"当前持仓量");
            }),
            fill("rdRatio",n,ratio,"Binance 账户比",async()=>{
                const data=await records(ratio,"longShortRatio"),p=data.at(-1);
                need(+p.longAccount>=0&&+p.longAccount<=1&&+p.shortAccount>=0&&+p.shortAccount<=1);
                const direction=+p.longShortRatio>1?"做多账户较多":+p.longShortRatio<1?"做空账户较多":"多空账户持平";
                return stat("多空账户比 · "+direction,num(p.longShortRatio,4),stamp(p.timestamp))+
                    chart(data.map(r=>+r.longShortRatio),data.map(r=>+r.timestamp),"#ad98ff")+
                    `<div class="rdRatio"><i style="width:${100*p.longAccount}%"></i></div>
                    <div class="rdRow"><span class="pos">多头 ${num(100*p.longAccount)}%</span><span class="neg">空头 ${num(100*p.shortAccount)}%</span></div>`+
                    note(ratio,"Binance 账户比","按账户数量统计，不能推断持仓金额占比。");
            }),
            fill("rdFunding",n,funding,"Binance 资金费率",async()=>{
                const data=await records(funding,"fundingRate"),p=data.at(-1);
                const values=data.map(x=>+x.fundingRate*100),dates=data.map(x=>+x.fundingTime);
                return stat("最近结算费率",signed(values.at(-1),5)+"%",stamp(p.fundingTime))+
                    chart(values,dates,"#efbf64")+`<div class="rdRow"><span>${data.length} 期算术合计</span>${WS.cell(sum(values,x=>x),5)}</div>`+
                    `<details><summary>查看最近 12 期</summary>${WS.table(["结算时刻","资金费率"],data.slice(-12).reverse().map(x=>[stamp(x.fundingTime),WS.cell(100*x.fundingRate,5)]))}</details>`+
                    note(funding,"Binance 资金费率","以实际结算记录为准，按结算序号排列。");
            })
        ];
        Promise.all(group).finally(()=>{
            if(!ok(n)||document.hidden)return;
            $("rdUpdated").textContent="最近检查 "+t8(Date.now());
            clearTimeout(refresh);refresh=setTimeout(()=>derivatives(n),60000);
        });
    }
    function crypto(n){
        events=[];
        $("rdContent").innerHTML=`<div class="rdToolbar"><label>永续合约<select id="rdPair">${choose(Object.fromEntries(Object.keys(coins).map(c=>[c+"USDT",c+"/USDT"])),pair)}</select></label>
            <label>持仓与账户比周期<select id="rdPeriod">${choose({"5m":"5 分钟","15m":"15 分钟","1h":"1 小时","4h":"4 小时","1d":"1 天"},period)}</select></label>
            <span class="hint" id="rdUpdated">可见时每分钟更新</span></div>
            <div class="rdGrid">${shell("未平仓合约","rdOpen","<span class='rdPill'>OI</span>")}${shell("多空分布","rdRatio")}${shell("资金成本","rdFunding")}${shell("强平快照","rdLiquid",'<small id="rdSock" class="hint"></small>')}</div>`;
        $("rdPair").onchange=()=>{pair=$("rdPair").value;show(tab)};
        $("rdPeriod").onchange=()=>{period=$("rdPeriod").value;show(tab)};
        renderEvents();connect(n);derivatives(n);
    }


    const good=new Set("bull bullrun bullish breakthrough adoption positive win gains gain improve growth growing optimism optimistic rally promising recovery support benefit good".split(" "));
    const bad=new Set("bear bearish crash decline collapse fraud scam risk risky negative loss losses failed failure fears ban bad selloff dump bubble hack".split(" "));
    function mood(text){
        const words=(String(text).slice(0,6000).replace(/<[^>]*>/g," ").toLowerCase().match(/[a-z]+/g)||[]);
        return Math.sign(sum(words,w=>Number(good.has(w))-Number(bad.has(w))));
    }
    function pulse(n){
        const fear="https://api.alternative.me/fng/?limit=30";
        const chain="https://api.blockcypher.com/v1/btc/main/txs?limit=20";
        const hn="https://hn.algolia.com/api/v1/search_by_date?query=bitcoin&tags=comment&hitsPerPage=30";
        const blog="https://dev.to/api/articles?tag=bitcoin&per_page=20";
        $("rdContent").innerHTML=`<div class="rdGrid">${shell("恐慌与贪婪指数","rdFear","<span class='rdPill'>BTC</span>")}${shell("比特币讨论情绪","rdMood")}</div>${shell("BTC 未确认转账","rdChain")}`;
        fill("rdFear",n,fear,"Alternative.me",async()=>{
            const source=await fetchJSON(fear);
            const items=source.data?.filter(t=>+t.value>=0&&+t.value<=100&&+t.timestamp>0).reverse();
            need(items?.length);
            const p=items.at(-1),label=({"Extreme Fear":"极度恐慌",Fear:"恐慌",Neutral:"中性",Greed:"贪婪","Extreme Greed":"极度贪婪"})[p.value_classification]||p.value_classification;
            return stat("市场情绪 · "+label,p.value+" / 100",stamp(p.timestamp*1000))+
                `<div class="rdGauge"><i style="left:${+p.value}%"></i></div><div class="rdRow"><span>恐慌</span><span>贪婪</span></div>`+
                chart(items.map(x=>+x.value),items.map(x=>x.timestamp*1000),"#efbf64")+
                note("https://alternative.me/crypto/fear-and-greed-index/","Alternative.me","外部综合情绪指数，按来源时间显示。");
        });
        fill("rdMood",n,hn,"Hacker News",async()=>{
            let posts=[],url=hn,label="Hacker News 评论";
            try{
                const r=await fetchJSON(hn);
                posts=r.hits.filter(x=>x.comment_text&&x.created_at_i>0).map(x=>[x.created_at_i*1000,mood(x.comment_text)]);
            }catch{}
            if(!ok(n))return "";
            if(!posts.length){
                url=blog;label="DEV Community 文章";
                const r=await fetchJSON(blog);
                posts=r.filter(x=>x.title&&Date.parse(x.published_at)).map(x=>[Date.parse(x.published_at),mood(x.title+" "+x.description)]);
            }
            need(posts.length);
            const score=100*sum(posts,p=>p[1])/posts.length;
            const times=posts.map(p=>p[0]);
            return stat(score>0?"偏正面样本较多":score<0?"偏负面样本较多":"正负样本数量相同",signed(score,1)+"%",`${posts.length} 条英文样本`,sign(score))+
                [1,0,-1].map((v,i)=>{
                    const count=posts.filter(p=>p[1]===v).length;
                    return `<div class="rdBar"><span>${["偏正面","中性或无匹配","偏负面"][i]}</span><div><i style="width:${count*100/posts.length}%;background:var(--${["mint","muted","rose"][i]})"></i></div><b>${count}</b></div>`;
                }).join("")+`<small>${stamp(Math.min(...times))} — ${stamp(Math.max(...times))}</small>`+
                note(url,label,"分数为正负样本数量之差除以全部样本数。英文词典无法识别讽刺和否定。");
        });
        fill("rdChain",n,chain,"BlockCypher",async()=>{
            const rows=await fetchJSON(chain);
            need(Array.isArray(rows));
            const txs=rows.filter(x=>+x.confirmations===0&&+x.total>=0&&Number.isFinite(+x.total)&&Date.parse(x.received)).slice(0,20);
            need(txs.length);
            const times=txs.map(t=>Date.parse(t.received));
            return stat("未确认交易输出合计 · BTC",num(sum(txs,x=>x.total/1e8),6),`${txs.length} 笔 · ${stamp(Math.max(...times))}`)+
                WS.table(["接收时间","交易哈希","输入 / 输出数","输出 BTC","费用 sat"],txs.slice().sort((a,b)=>b.total-a.total).slice(0,6).map(x=>[
                    stamp(Date.parse(x.received)),esc(String(x.hash).slice(0,12))+"…",`${+x.vin_sz} / ${+x.vout_sz}`,num(+x.total/1e8,8),num(+x.fees,0)
                ]))+note(chain,"BlockCypher","显示采样中输出额最大的六笔。统计含找零和自转账，不代表交易所净流入或已确认成交。");
        });
    }
    async function calendar(n){
        $("rdContent").innerHTML=shell("本周经济事件","rdCal");
        try{
            const r=await post("calendar",{});
            if(!ok(n))return;
            need(r.items?.length,"本周暂未发布经济日历。");
            const currencies=Object.fromEntries([...new Set(r.items.map(x=>x.currency))].sort().map(s=>[s,s]));
            const grades={High:"高",Medium:"中",Low:"低",Holiday:"假日"};
            $("rdCal").innerHTML=`<div class="rdToolbar"><label>地区 / 币种<select id="rdCurrency">${choose({"":"全部",...currencies},"")}</select></label>
                <label>影响级别<select id="rdImpact">${choose({"":"全部",...grades},"")}</select></label>
                <label><input type="checkbox" id="rdFuture"> 只看待公布</label></div><div id="rdEvents"></div>`+
                note(calendarURL,"Forex Factory","按经济日历提供的计划时刻显示，最多缓存一小时。前值与预期可为空，日程可能调整。");
            function draw(){
                const rows=r.items.filter(x=>(!$("rdCurrency").value||x.currency===$("rdCurrency").value)&&
                    (!$("rdImpact").value||x.impact===$("rdImpact").value)&&(!$("rdFuture").checked||x.at>Date.now()));
                $("rdEvents").innerHTML=!rows.length?'<p class="hint">所选条件下没有事件。</p>':WS.table(["日期 UTC+8","币种","计划事件","影响","预期","前值"],rows.map(x=>[
                    `<span class="${x.at<Date.now()?"hint":"pos"}">${stamp(x.at)}</span>`,esc(x.currency),esc(x.title),
                    `<span class="${x.impact==="High"?"neg":x.impact==="Medium"?"warn":""}">${esc(grades[x.impact]||x.impact)}</span>`,esc(x.forecast||"—"),esc(x.previous||"—")
                ]));
            }
            $("rdCal").onchange=draw;draw();
        }catch(e){if(ok(n))$("rdCal").innerHTML=errorPanel(e)+note(calendarURL,"Forex Factory","来源受限或暂未发布。")}
    }


    function stockPage(n){
        const field=(k,label,value,min,max,step)=>`<label>${label}<input name="${k}" value="${value}" type="number" min="${min}" max="${max}" required step="${step}"></label>`;
        $("rdContent").innerHTML=`<form id="rdStocks" class="box">
            <div class="rdToolbar"><label>常用标的<select id="rdPresets">${choose({"":"自定义",...presets},stock)}</select></label>
            <label>股票代码<input type="text" required id="rdCode" value="${esc(stock)}" maxlength="16"></label>
            <label>日线根数<select id="rdBars">${choose({160:"160",320:"320",500:"500"},"320")}</select></label>
            <label>只做多策略<select id="rdKind">${choose(stratNames,"ma")}</select></label>
            <button class="accent" id="rdRun">获取日线并回测</button></div>
            <details><summary>策略参数与成本</summary><div class="rdToolbar">
            ${field("fast","短窗口",7,2,119,1)}${field("slow","长窗口",25,3,120,1)}
            ${field("size","仓位 %",60,1,100,.1)}${field("fee","单边费率 bp",5,0,100,.1)}${field("slip","滑点 bp",3,0,100,.1)}
            </div></details>
            <p class="hint">代码示例　sh600519、sz000001、usAAPL.OQ、usKO.N。使用腾讯前复权日线，跳过当日行情。</p></form>
            <div id="rdStockResult"></div>`;
        const form=$("rdStocks"),box=$("rdStockResult");
        $("rdCode").oninput=()=>{$("rdPresets").value=Object.hasOwn(presets,$("rdCode").value)?$("rdCode").value:""};
        $("rdPresets").onchange=()=>{if($("rdPresets").value)$("rdCode").value=$("rdPresets").value};
        form.oninput=()=>{box.replaceChildren()};
        form.onsubmit=async e=>{
            e.preventDefault();
            const code=$("rdCode").value.trim();
            if(!/^(?:(?:sh6|sz[03])\d{5}|us[A-Z]{1,6}\.(?:OQ|N))$/.test(code)){
                box.innerHTML='<div class="rdError">代码格式有误，请按示例输入。</div>';return;
            }
            stock=code;
            const us=code.startsWith("us");
            const url=`https://web.ifzq.gtimg.cn/appstock/app/${us?"us":""}fqkline/get?param=${code},day,,,${$("rdBars").value},qfq`;
            const params={kind:$("rdKind").value};
            for(const k of ["fast","slow","size","fee","slip"])params[k]=+form.elements[k].value;
            if(params.fast>=params.slow){box.innerHTML='<div class="rdError">短窗口必须小于长窗口。</div>';return}
            box.innerHTML=loadText;
            for(const el of form.elements)el.disabled=true;
            try{
                const source=await fetchJSON(url);
                if(!ok(n))return;
                const series=source.data?.[code]?.qfqday;
                need(Array.isArray(series)&&series.length>0,"没有读到前复权日线，请检查证券代码及来源可用性。");
                const bars=series.map(b=>b.slice(0,6));
                const r=await post("stocks",{code,bars,params});
                if(!ok(n))return;
                const labels=r.curve.map(t=>stamp(t[0]).slice(0,10)),prices=r.prices.map(t=>stamp(t[0]).slice(0,10));
                const metric=(label)=>`<span class="rdPill">${esc(label)}</span>`;
                const pnl=r.trades.map(t=>[stamp(t.entry).slice(0,10),stamp(t.exit).slice(0,10),short(t.buy),short(t.sell),num(t.fee),WS.cell(+t.net,2,""),WS.cell(+t.pct)]);
                box.innerHTML=`<div class="rdGrid">${WS.panel(`${esc(presets[code]||code)} · ${esc(code)}`,
                    stat("最近完整交易日收盘 · "+(us?"USD":"CNY"),num(r.last,3),stamp(r.at).slice(0,10))+
                    WS.chart([r.prices.map(t=>+t[1])],prices)+
                    note(url,"腾讯证券","只显示已结束交易日的前复权行情。"),metric(r.count+" 根日线"),"rdBlock")}
                   ${WS.panel("模拟权益与基准",
                       stat("扣费后收益率",signed(r.net)+"%",stratNames[params.kind],sign(r.net))+
                       WS.chart([r.curve.map(t=>+t[1]),r.curve.map(t=>+t[3])],labels)+
                       '<div class="rdRow"><b class="pos">━ 策略</b><b style="color:var(--purple)">━ 等仓位持有</b></div>',metric("初始 10,000"),"rdBlock")}</div>`+
                    WS.panel("回测明细",`<p class="rdCompare">在这段历史中，策略收益率${Math.abs(r.net-r.matched)<.005?"与直接持有基本持平":`比相同仓位直接持有${r.net>r.matched?"高":"低"} <b>${num(Math.abs(r.net-r.matched))}</b> 个百分点`}。</p><div class="rdStats">${metricBox("直接持有收益",signed(r.matched)+"%")}${metricBox("最大回撤",num(r.draw)+"%")}${metricBox("往返交易",r.total+" 次")}${metricBox("模拟手续费",num(r.fees))}</div>`+
                        (pnl.length?WS.table(["开仓日","平仓日","买价","卖价","费用","净损益","收益率"],pnl.reverse()):'<p class="hint">样本内无完整往返。</p>')+
                        `<div class="rdNote">最近 20 笔往返。按通用日线引擎模拟，未单独处理 T+1、涨跌停、停牌、整手限制、税费差异与汇率。前复权价格会随公司行动改变。仅用于研究。</div>`,
                        '<button id="rdSaveStock" class="rdLink">导出 JSON ↓</button>',"rdBlock");
                $("rdSaveStock").onclick=()=>download(`QuantAgent-${code}.json`,JSON.stringify({params,source:url,...r},null,2),"application/json");
            }catch(e){
                if(ok(n))box.innerHTML=errorPanel(e)+note(url,"腾讯证券","没有以未复权价格或模拟数据替代。");
            }finally{if(ok(n))for(const el of form.elements)el.disabled=false}
        };
        form.requestSubmit();
    }
    function metricBox(title,value){
        return `<div><small>${esc(title)}</small><strong>${esc(value)}</strong></div>`;
    }
    function show(key){
        stop();
        const n=epoch;
        tab=key;controller=new AbortController();
        teach(key);
        for(const b of document.querySelectorAll("#rdTabs button"))b.setAttribute("aria-pressed",String(b.dataset.rd===tab));
        ({crypto,pulse,calendar,stocks:stockPage})[tab](n);
    }
    window.leaveRadar=()=>{
        document.removeEventListener("visibilitychange",visible);stop();events=[];alive=()=>false;
    };
    window.openRadar=()=>{
        alive=openWorkspace("radar");
        $("radarPage").innerHTML=WS.head("市场雷达","公开数据 · 时间按 UTC+8 显示，股票使用当地交易日。",WS.button("rdRefresh","刷新数据"))+
          `<div id="rdTabs">${Object.entries(tabs).map(([k,v])=>`<button data-rd="${k}">${v}</button>`).join("")}</div><details id="rdGuide"></details><div id="rdContent"></div>`;
        $("rdTabs").onclick=e=>{if(e.target.dataset.rd&&tab!==e.target.dataset.rd)show(e.target.dataset.rd)};
        $("rdRefresh").onclick=()=>show(tab);
        document.addEventListener("visibilitychange",visible);show(tab);
    };
})();
