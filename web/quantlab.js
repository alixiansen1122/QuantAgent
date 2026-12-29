"use strict";
(()=>{
    const root = $("quantlabPage");
    const symbols = ["BTC","ETH","SOL","BNB","XRP","DOGE"];
    const contracts = symbols.map(k=>k+"USDT");
    const factorNames = ["20 期动量","低波动","相对量能","3 期反转","低资金费率"];
    const strategyNames = ["多因子","双均线","RSI 回归","梯度提升树"];
    const policies = {clock:"定时调仓",signal:"信号变化",band:"权重偏离"};
    const boosters = {builtin:"内置 GBDT",lightgbm:"LightGBM",xgboost:"XGBoost"};
    const tabs = {portfolio:"组合回测",factors:"因子评价",audit:"归因与诊断",versions:"版本对比",forward:"组合模拟"};
    const initial = {booster:"builtin",period:"1h",count:500,top:2,fee:5,slip:2,policy:"clock",every:12,band:5,
        exposure:75,drawLimit:12,factors:[35,30,20,15,0],mix:[40,25,15,20]};
    let page = 0, p = initial, tab = "portfolio", result = null, comparison = null;
    let records = {versions:[],forward:null}, timer, busy = false, running = false, dirty = false;
    const present = id=>page===id&&!root.hidden;
    const pct = (v,d=2)=>v==null?"—":`${num(v,d)}%`;
    const tinted = (v,d=2,suffix="%")=>v==null?"—":`<span class="${sign(v)}">${signed(v,d)}${suffix}</span>`;
    const when = t=>timeStr(t).slice(0,16);
    const note = t=>`<p class="qlNote">${t}</p>`;
    const block = (title,content,menu="")=>`<section class="box qlBlock"><div class="bar"><h2>${title}</h2>${menu}</div><div class="qlPad">${content}</div></section>`;
    const table = (heads,data)=>`<div class="qlScroll"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join("")}</tr></thead>
        <tbody>${data.map(row=>`<tr>${row.map(v=>`<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    const stat = (name,value)=>`<div><small>${name}</small><strong>${value}</strong></div>`;
    const input = (key,label,min,max,value=p[key])=>`<label>${label}<input name="${key}" type="number" value="${value}" required min="${min}" max="${max}" step="1"></label>`;
    const select = (key,label,options)=>`<label>${label}<select name="${key}">${Object.entries(options).map(([k,v])=>`<option value="${k}" ${p[key]===k?"selected":""}>${v}</option>`).join("")}</select></label>`;
    const rowInputs = (key,names)=>`<div class="qlControls">${names.map((label,j)=>input(key+j,label,0,100,p[key][j])).join("")}<b id="ql${key}"></b></div>`;
    const summary = q=>`${boosters[q.booster]||boosters.builtin} · ${q.period} × ${q.count} · ${policies[q.policy]}${q.policy==="clock"?` / ${q.every} 根`:q.policy==="band"?` / ${q.band} 个百分点`:""} · 仓位 ${q.exposure}% · 回撤 ${q.drawLimit}%`;
    const empty = t=>`<p class="qlNote qlEmpty">${t}</p>`;
    const explain=(title,copy)=>`<aside class="qlExplain"><strong>${title}</strong><div>${copy}</div></aside>`;
    const guide={
        portfolio:[
            ["先看最终盈亏","系统用前 70% 的行情学习，再用剩下 30% 检验。后面这段叫留出期，下面的结果主要看这段。"],
            ["再看能否跑赢基准","基准把钱平均分到六个合约上，一直持有。组合跑赢基准也可能亏钱，两项收益都要看。"],
            ["最后看风险","最大回撤是从阶段高点到之后低点跌得最深的一次。压力收益显示交易成本提高后还剩多少收益。"]
        ],
        factors:[
            ["因子是什么","给不同合约打分的依据。例如动量看过去一段时间的涨跌，低波动因子偏向波动小的合约。"],
            ["IC 怎么看","用相关系数描述得分与随后涨跌的关系。正值表示高分合约往往表现更好，接近零时关系较弱。ICIR 还考虑这种关系的稳定性。"],
            ["高减低是什么","按得分分成三组，比较高分组和低分组之后的平均收益。数值为负表示这段时间高分组表现更差。"]
        ],
        audit:[
            ["钱从哪里赚来","拆开市场整体涨跌、投入多少资金、挑选哪些合约以及交易成本对盈亏的影响。"],
            ["预测准不准","MAE 是平均绝对误差，越小越好。把模型与每次都猜不涨不跌的简单做法比较。"],
            ["什么是过拟合","如果策略在学过的历史行情里表现很好，换一段没见过的行情却变差，它可能只记住了旧数据里的巧合。"]
        ],
        versions:[
            ["保存参数","运行实验后给报告命名，保存当时的策略设置和结果。"],
            ["更改一项","比如只改调仓间隔，再运行一次。一次只改一项，更容易判断影响。"],
            ["公平对比","选择同区间对比，让新旧设置使用相同的历史行情，再比较收益和回撤。"]
        ],
        forward:[
            ["独立虚拟账户","这里按新到达的行情运行，使用单独的模拟资金，不会向交易所发送订单。"],
            ["启动前","用最新行情运行实验。检查回撤和压力测试，再决定是否确认启动。"],
            ["启动后","实际权重表示当前资金分配，目标权重表示策略希望达到的比例。行情中断时无法成交，停止后保留最后快照。"]
        ]
    };
    function showGuide(key){
        const el=$("qlGuide");
        el.innerHTML=`<summary>怎么看${tabs[key]}？<span>${guide[key].map(([k])=>k).join("　·　")}</span></summary>
          <div>${guide[key].map(([k,v],i)=>`<section><b>${i+1}　${k}</b>${v}</section>`).join("")}</div>`;
    }
    const status = (t,problem=false)=>{
        if(!$("qlStatus"))return;
        $("qlStatus").classList.toggle("warn",problem);
        $("qlStatus").textContent=t;
    };

    function setOptions(show){
        $("qlSettings").classList.toggle("qlFolded",!show);
        $("qlToggle").setAttribute("aria-expanded",String(show));
        $("qlToggle").textContent=show?"收起实验参数 ↑":"调整参数并重新运行 ↓";
    }
    function controls(){
        $("qlSettings").innerHTML=`<form class="box qlPad" id="qlForm">
            <div class="qlControls">
            ${select("period","每根 K 线时长",Object.fromEntries(periods.map(k=>[k,k.replace("m"," 分钟").replace("h"," 小时").replace("d"," 天")])))}${input("count","每个合约的根数",180,1000)}
            ${select("booster","训练引擎",boosters)}
            ${select("policy","调仓方式",policies)}${input("every","间隔 / 根",1,120)}${input("band","偏离 / 百分点",1,50)}
            ${input("exposure","仓位上限 %",1,100)}${input("drawLimit","回撤限制 %",1,80)}
            <button class="accent" id="qlRun" type="submit">${ico("activity")} 运行实验</button></div>
            <div class="qlNote" id="qlPlain"></div>
            <details id="qlAdvanced"><summary>进阶设置 · 选币依据、资金分配和交易成本</summary>
              <h3>选币因子权重 %</h3>${rowInputs("factors",factorNames)}
              ${note("费率因子使用每根 K 线收盘前 12 小时内最近已结算的费率。缺少覆盖时请降为 0。")}
              <h3>策略资金分配 %</h3>${rowInputs("mix",strategyNames)}
              <div class="qlControls">${input("top","多因子与模型入选数",1,6)}${input("fee","单边手续费 bp",0,100)}${input("slip","单边滑点 bp",0,100)}
              <button type="button" class="link" id="qlReset">恢复默认</button></div>
              ${note("1 bp 等于 0.01%。滑点表示实际成交价与参考价的差异。六个合约共享 10,000 虚拟 USDT，只做多。未发出信号的预算留作现金，调仓时先卖后买。")}
            </details></form>`;
        const form=$("qlForm");
        const update=()=>{
            const mode=form.elements.policy.value;
            form.elements.band.parentElement.hidden=mode!=="band";
            form.elements.every.parentElement.hidden=mode!=="clock";
            const n=+form.elements.count.value,cut=Math.floor(n*.7);
            const rule=mode==="clock"?`每 ${+form.elements.every.value} 根检查一次调仓机会`:mode==="signal"?"目标比例变化时调仓":`比例偏离目标达到 ${+form.elements.band.value} 个百分点时调仓`;
            $("qlPlain").textContent=`前 ${cut} 根用于训练，后 ${n-cut} 根用于检验。${rule}，目标总投入最多占账户的 ${+form.elements.exposure.value}%。`;
            for(const key of ["mix","factors"]){
                const sum=p[key].reduce((acc,_,i)=>acc+Number(form.elements[key+i].value),0);
                $("ql"+key).textContent="合计 "+sum+"%";
                $("ql"+key).className=sum===100?"pos":"warn";
            }
        };
        update();
        form.oninput=()=>{
            dirty=true; update();
            status("参数已修改。运行实验后更新下方报告。",true);
        };
        $("qlReset").onclick=()=>{
            p=initial;dirty=true;controls();$("qlAdvanced").open=true;
            status("已恢复默认参数，请重新运行。");
        };
        form.onsubmit=e=>{
            e.preventDefault();
            const read=k=>form.elements[k].value;
            p=Object.fromEntries(Object.keys(initial).map(k=>[k,
                Array.isArray(initial[k]) ? initial[k].map((_,i)=>+read(k+i)) :
                typeof initial[k]==="number"?+read(k):read(k)]));
            if(["mix","factors"].some(k=>p[k].reduce((a,b)=>a+b,0)!==100)){
                $("qlAdvanced").open=true;
                return status("两组权重需要分别合计 100%。",true);
            }
            run();
        };
    }

    async function feed(q,book=false,funding=false){
        if(!cloudDemo)return {};
        const data={};
        if(funding||q.factors[4]){
            const rates=await Promise.allSettled(contracts.map(s=>publicDemoFeed.get("fundingRate",s,{limit:1000})));
            if(rates.some(r=>r.status!=="fulfilled"))throw Error("无法读取已结算费率，请检查网络或关闭费率因子。");
            data.funding=Object.fromEntries(rates.map((r,i)=>[contracts[i],r.value.map(({symbol,fundingTime,fundingRate})=>({symbol,fundingTime,fundingRate}))]));
        }
        const candles=await Promise.allSettled(contracts.map(s=>publicDemoFeed.history(s,q.period,q.count)));
        if(candles.every(r=>r.status==="fulfilled")){
            await post("feed",{_feed:candles.map(r=>r.value)});
        }else if(book)throw Error("当前无法读取完整的六个合约，已跳过本轮调仓。");
        if(book){
            const quotes=await Promise.all(contracts.map(s=>publicDemoFeed.quote(s)));
            await post("feed",{_feed:quotes});
        }
        return data;
    }

    async function task(label,fn){
        if(busy)return;
        const id=page;
        busy=true;
        status(label);
        root.setAttribute("aria-busy","true");
        root.querySelectorAll("button,input,select").forEach(el=>{if(!el.disabled){el.disabled=true;el.dataset.qlBusy="1"}});
        try{
            await fn(id);
        }catch(e){if(present(id))status(e.message,true)}
        finally{
            if(present(id)){
                root.removeAttribute("aria-busy");
                root.querySelectorAll("[data-ql-busy]").forEach(el=>{el.disabled=false;delete el.dataset.qlBusy});
                busy=false;
            }
        }
    }

    function run(){
        return task(`正在对齐六个合约、训练 ${boosters[p.booster]} 并进行样本外回测…`,async id=>{
            const payload=await feed(p);
            if(!present(id))return;
            const data=await post("quantlab",{action:"run",p,...payload});
            if(!present(id))return;
            result=data;
            comparison=null;dirty=false;
            if(matchMedia("(max-width:720px)").matches)setOptions(false);
            render("portfolio");
            status(data.fresh?"已完成 · UTC+8 · 仅使用已收盘数据":"历史样本 · 仅供研究，不允许启动组合模拟。",!data.fresh);
        });
    }

    function lineChart(curve){
        const low=Math.min(...curve.flatMap(r=>r.slice(1)));
        const high=Math.max(...curve.flatMap(r=>r.slice(1)));
        const x=i=>16+712*i/(curve.length-1);
        const y=v=>192-170*(v-low)/(high-low||1);
        const line=(j,col)=>`<polyline fill="none" stroke-width="2" stroke="${col}" stroke-linejoin="round" points="${curve.map((r,i)=>`${x(i).toFixed(1)},${y(r[j]).toFixed(1)}`).join(" ")}"/>`;
        return `<svg class="qlChart" viewBox="0 0 822 230" role="img" aria-label="留出期组合与等权持有权益曲线">
        ${[0,.25,.5,.75,1].map(v=>`<path d="M16 ${192-170*v}H728" stroke="var(--edge)" stroke-dasharray="4 4"/><text x="816" text-anchor="end" y="${197-170*v}">${num(low+(high-low)*v,0)}</text>`).join("")}
        ${line(2,"var(--purple)")}${line(1,"var(--mint)")}
        ${[0,.5,1].map((v,i)=>`<text x="${16+712*v}" text-anchor="${["start","middle","end"][i]}" y="220">${when(curve[Math.round(v*(curve.length-1))][0]).slice(5)}</text>`).join("")}
        ${curve.map((r,i)=>`<rect fill="transparent" x="${x(i)-356/(curve.length-1)}" y="12" height="182" width="${712/(curve.length-1)}"><title>${when(r[0])}  组合 ${num(r[1])}  基准 ${num(r[2])}</title></rect>`).join("")}
        </svg>`;
    }

    function orders(data){
        if(!data.length)return empty("当前期间没有成交。");
        return table(["时间 · UTC+8","合约","操作","数量","成交价","手续费","原因"],data.map(r=>
            [when(r.ts),esc(r.symbol),r.qty>0?'<span class="pos">买入</span>':'<span class="neg">卖出</span>',
             short(Math.abs(r.qty)),short(r.price),num(r.fee,4),esc(r.why)]));
    }

    function portfolio(r){
        const s=r.stats;
        const diff=s.net-s.baseline;
        const compare=Math.abs(diff)<.005?"与平均买入并持有的收益率基本相同":`比平均买入并持有${diff>0?"高":"低"} ${num(Math.abs(diff))} 个百分点`;
        const reading=explain(`拿 10,000 虚拟 USDT 做历史检验，最后为 ${num(s.equity)} USDT`,
            `这段行情中，组合收益率${compare}。从高点到低点，最多跌过 ${pct(s.dd)}。`+
            (s.halted?"触发回撤限制后，系统已停止继续买入。":`提高交易成本再算一次，收益率为 ${tinted(s.stress)}。`));
        const metrics=`<div class="qlMetrics box">${stat("留出期净收益",tinted(s.net))}${stat("等权持有 · 基准",tinted(s.baseline))}${stat("最大回撤",pct(s.dd))}${stat("成本提高后收益",tinted(s.stress))}${stat("调仓批次",s.batches)}${stat("成本 · USDT",num(s.fees+s.slippage))}</div>`;
        const line=block("账户总值变化 · USDT",lineChart(r.curve)+note("根据上一根 K 线收盘时的信号，在下一根开盘时模拟成交，计入价格偏差和手续费。基准为平均买入后持有，不扣费用。期末按收盘价估值，不强制卖出，两者均未计资金费。"),'<div class="qlKeys"><span class="pos">━ 组合</span><span>━ 基准</span></div>');
        const ranks=block("六个合约的最新排名",table(["合约","得分","状态","目标权重"],r.ranking.map(a=>
            [a.symbol.slice(0,-4),`<b class="qlHeat" style="--qlFill:${a.score}%">${num(a.score,1)}</b>`,esc(a.regime),pct(a.weight)]))
            +note("按因子综合分排序。目标权重来自全部策略，实际调仓受规则约束。"),'<button class="link" data-ql="factors">因子详情 ↗</button>');
        const sleeves=block("策略独立表现",table(["策略","分配","净收益","等权持有","回撤","调仓","成交笔数","状态"],r.sleeves.map((a,i)=>
            [a.name,pct(r.p.mix[i],0),tinted(a.net),tinted(a.baseline),pct(a.dd),a.batches,a.fills,a.halted?"熔断":"正常"]))
            +note("每行独立使用相同初始本金、仓位上限、成本和时间窗口，可直接比较。组合会合并同合约的交易，故各行加权收益与组合收益可能不同。"));
        return reading+metrics+`<div class="qlGrid">${line}${ranks}</div>`+sleeves+
            block("留出期调仓明细",orders(r.orders),`<small>最近 ${r.orders.length} / ${s.fills} 笔</small>`);
    }

    function factors(r){
        const factorHead=["动量","波动率","相对量","反转"];
        if(r.p.factors[4])factorHead.push("费率");
        const score=block("选币因子与模型预测",table(["合约",...factorHead,"综合分","模型预测","目标权重"],r.ranking.map(a=>{
            const f=a.factors;
            return [a.symbol,tinted(100*f[0]),pct(-100*f[1],3),num(f[2])+" ×",tinted(f[3]*100),
                ...(f.length>4?[tinted(-f[4]*100,5)]:[]),num(a.score,1),tinted(a.forecast,4),pct(a.weight)];
        }))+note("20 期动量、反向波动率、当前量相对前 20 期均量、3 期反转和可选的反向费率在六个合约中排序。低波动与低费率得分更高。综合分加权汇总至 0–100，同值按平均秩处理。表中波动率和费率显示原值。"));
        const ic=block("横截面信息系数与衰减",table(["因子","IC · 1","IC · 3","IC · 6","IC · 12","ICIR","有效期数"],r.factors.map(a=>
            [a.name,...a.decay.map(x=>tinted(x,4,"")),tinted(a.icir,3,""),a.n]))+
            note("每期计算因子与未来 1、3、6、12 根收盘收益的横截面 Pearson 相关，再在留出区间取均值。ICIR 为一期 IC 均值除以总体标准差，未年化。无横截面变化时跳过该期。"));
        const groups=block("三组分层 · 每期平均收益",table(["因子","低分组","中分组","高分组","高减低"],r.factors.map(a=>
            [a.name,...a.groups.map(x=>tinted(x,4)),tinted(a.n?a.groups[2]-a.groups[0]:null,4)]))+
            note("每组两个合约，同分跨组时按同分组均值计算。只用于描述一期收益差，未扣费。样本只有六个合约，远期收益窗口存在重叠。"));
        const top=r.ranking[0];
        return explain(`这次得分最高为 ${num(top.score,1)} 分`,
            `${r.ranking.filter(a=>a.score===top.score).map(a=>esc(a.symbol)).join("、")} 在选币评分中排第一。得分是六个合约的相对排名，目标权重还要结合其他策略。评分不能当作上涨概率。`)+score+ic+groups;
    }

    function audit(r){
        const m=r.model;
        const attr=block("损益归因 · USDT",table(["来源","贡献"],[...["等权市场","仓位与择时","选币偏离","费用与滑点"].map((t,i)=>[t,tinted(r.attribution[i],3,"")]),["净损益",tinted(r.stats.equity-10000,3,"")]])+
            note("将每根的开盘跳空与盘中变化分别核算。按实持名义金额套用基准收益，超出部分计入选币，其余相对全仓基准的差异计入仓位与择时。"));
        const phases=block("按市场状态归因",table(["前一根 BTC 状态","根数","损益 · USDT"],r.phases.map(([count,gain],i)=>[["震荡","趋势","高波动"][i],count,tinted(gain,3,"")]))+
            note("近 20 期波动率超过 60 期的 1.5 倍归为高波动。其余按 20 期净价格变化绝对值占路径总长度的比例分类，达到 35% 为趋势。"));
        const model=block((boosters[m.booster]||boosters.builtin)+" · 样本外预测",table(["实际树数","训练样本","留出样本","训练 MAE","留出 MAE","预测零收益 MAE","方向命中率"],
            [[m.trees,m.train,m.test,pct(m.trainMae,4),pct(m.mae,4),pct(m.zeroMae,4),pct(m.hit)]] )+
            note("只在前 70% 数据上合并六个合约训练平方误差回归器，最多 18 棵单层树，学习率 0.15。用截至本根收盘的因子预测下一根开盘至收盘收益。预测超过往返成本才进入模型候选池。方向命中率剔除预测或实际收益为零的样本。")+
            (m.booster&&m.booster!=="builtin"?note("训练在单线程子进程内完成。已核对导出的数值分裂条件与原生训练集预测，留出期和模拟调仓使用同一份冻结参数。"):""));
        const checks=block("时序与过拟合检查",`<div class="qlChecks">
            <p><span class="pos">已核对</span> 六个合约按同一时间对齐，使用 ${r.actual} 根已收盘数据。最后一条训练标签结束于 ${timeStr(r.trainEnd)}。</p>
            <p><span class="pos">已复算</span> 截断尾部行情后，${r.checked} 个时点的因子与组合信号保持一致。</p>
            <p>训练期净收益 ${tinted(r.stats.train)}，留出期 ${tinted(r.stats.net)}。压力测试仅改变成交成本，费用翻倍，滑点翻倍后加 1 bp。</p>
            ${r.alerts.map(a=>`<p class="warn">${esc(a)}</p>`).join("")||"<p>未触发预设诊断阈值。</p>"}</div>`+
            note("训练段模型收益包含拟合数据，只作诊断。两段长度不同，重复调参会污染留出样本，截断试验无法排除全部偏差。"));
        const better=m.mae<m.zeroMae;
        return explain(better?"模型在检验期的平均误差更小":"模型在检验期未能降低平均误差",
            `模型预测与实际涨跌幅平均相差 ${num(m.mae,4)} 个百分点，每次都猜涨跌为零则相差 ${num(m.zeroMae,4)} 个百分点。预测误差和交易盈亏要分开看。`)+
            `<div class="qlGrid qlHalf">${attr}${phases}</div>`+model+checks;
    }

    function versions(){
        const list=records.versions;
        const recordsTable=list.length?table(["版本","名称","样本截止","配置","收益","回撤","操作"],list.map(v=>[
            "V"+v.version,esc(v.name),when(v.end),summary(v.p),tinted(v.stats.net),pct(v.stats.dd),
            `<button class="link" data-load-v="${v.version}">载入</button>　<button class="link" data-compare-v="${v.version}" ${result?"":"disabled"}>同区间对比</button>`])):empty("运行实验并保存版本后，可载入参数或在同一批行情上重新比较。");
        const save=result?`<div class="qlControls"><input id="qlName" maxlength="32" aria-label="版本名称" placeholder="版本名称"><button class="accent" id="qlSave">保存本次报告版本</button></div>`:"";
        let out=block("版本库",recordsTable+note("保存下方报告对应的参数和结果摘要，最多保留最近 30 版。登录后可同步到个人档案。载入版本只会填入参数，重新运行才会改变报告。"),save);
        if(comparison){
            const a=comparison, v=a.original;
            const steps=[
                ["报告设置",summary(result.p),summary(v.p)],
                ["策略分配 %",result.p.mix.join(" / "),v.p.mix.join(" / ")],
                ["因子权重 %",result.p.factors.join(" / "),v.p.factors.join(" / ")],
                ["策略入选数",result.p.top,v.p.top],
                ["费用 / 滑点 bp",`${result.p.fee} / ${result.p.slip}`,`${v.p.fee} / ${v.p.slip}`],
                ["同区间净收益",tinted(a.base.net),tinted(a.other.net)],
                ["同区间回撤",pct(a.base.dd),pct(a.other.dd)],
                ["同区间调仓",a.base.batches,a.other.batches]
            ];
            out+=block("同区间重算 · V"+v.version,table(["指标","当前报告",esc(v.name)],steps)+
                note(`原始参数列保留各自的周期和根数。对比的两组结果都按当前报告周期 ${result.p.period} 与根数 ${result.p.count} 重新训练，验证期 ${when(a.start)} 至 ${when(a.end)}。`));
        }
        return out;
    }

    function forwardPanel(){
        const a=records.forward;
        const add=`<button class="accent" id="qlStart" ${!result||(a&&!a.paused)||!result.fresh?"disabled":""}>${a?"新建模拟组合":"启动模拟组合"}</button>`;
        const controls=`<div class="qlControls">${a&&!a.paused?`<button class="outline" id="qlPause">停止组合</button><button class="outline" id="qlStep">${running?"立即同步":"继续同步"}</button>`:""}${add}</div>`;
        const notice=note("组合使用独立 10,000 虚拟 USDT，只做多。约每 25 秒检查一次，按新收盘 K 线与买卖一档调仓。模型固定，断线不补成交，未计资金费。"+(cloudDemo?"关闭实验室后需已配对且运行中的行情守护才能继续模拟。":"本机服务运行期间可离开页面，重启后暂停。")+"停止组合后只保留最后快照。");
        if(!a)return block("前台自动调仓",empty("先运行实验，再确认启动独立模拟。历史快照行情只支持回测。")+notice,controls);
        const w=a.wallet;
        const status=w.halted?"回撤熔断":a.paused?"已停止":running?"前台同步中":"等待同步";
        const summaryRow=`<div class="qlMetrics">${stat("模拟权益",num(a.equity))}${stat("现金",num(w.cash))}${stat("最大回撤",pct(w.dd))}${stat("成交笔数",w.fills)}${stat("手续费",num(w.fees))}${stat("状态",status)}</div>`;
        const positions=table(["合约","持有数量","标记价","市值","实际权重","最近目标"],symbols.map((s,i)=>{
            const v=w.qty[i]*a.marks[i];
            return [s,short(w.qty[i]),short(a.marks[i]),num(v),pct(100*v/a.equity),pct(100*a.target[i])];
        }));
        return block("前台自动调仓",note(`${summary(a.p)} · 估值 ${timeStr(a.asof)} · 信号截至 ${timeStr(a.end)} UTC+8`)+summaryRow+positions+notice,controls)+block("组合成交",orders(w.orders),"<small>最近 40 笔</small>");
    }

    function render(next=tab){
        tab=next;
        showGuide(next);
        const r=result;
        $("qlTabs").innerHTML=Object.entries(tabs).map(([k,v])=>`<button class="${k===next?"active":""}" data-ql="${k}">${v}</button>`).join("");
        $("qlMeta").innerHTML=r?`<span>${summary(r.p)} · 留出期 ${when(r.start)} 至 ${when(r.end)}</span>
            <button id="qlExport" class="link">${ico("download")} 导出报告</button>`:"";
        let body;
        if(next==="versions")body=versions();
        else if(next==="forward")body=forwardPanel();
        else if(!r)body=block("组合研究",empty("设置参数并运行实验，即可对比六个合约上的四种策略。"));
        else body={portfolio,factors,audit}[next](r);
        $("qlResults").innerHTML=body;
    }

    async function step(start=false){
        const old=records.forward;
        const cfg=start?result.p:old?.p;
        if(!cfg||busy||(!start&&old.paused))return;
        await task("核对收盘样本与最新盘口…",async id=>{
            const payload=await feed(cfg,true);
            if(!present(id)||document.hidden||(!start&&!running))return;
            const updated=await post("quantlab",{action:"forward",id:old?.id||null,
                ...(start?{confirm:true,run:result.run}:{}),...payload});
            if(!present(id))return;
            records=updated;
            running=!records.forward.paused;
            if(tab==="forward")render();
            status(records.syncError||"模拟组合已同步 · "+timeStr(records.forward.asof),!!records.syncError);
        });
    }

    function authorize(){
        const r=result;
        if(!r||!r.fresh||busy)return;
        const old=records.forward;
        modal("启动独立模拟组合",`<p>${summary(r.p)}</p><p class="hint">信号截至 ${timeStr(r.end)} · 最近留出期净收益 ${tinted(r.stats.net)}，最大回撤 ${pct(r.stats.dd)}。</p>
            ${r.alerts.map(x=>`<p class="warn">${esc(x)}</p>`).join("")}
            ${old?'<p class="warn">新组合将覆盖已停止组合的模拟账本。</p>':""}
            <p class="hint">确认后将按当前盘口立即尝试虚拟调仓。关闭页面后，运行中的本机服务或已配对的行情守护可继续模拟。请先停止组合再离开，不连接真实交易账户。</p>
            <button class="accent" id="qlConfirmed">确认启动模拟</button>`);
        $("qlConfirmed").onclick=()=>{$("modal").close();step(true)};
    }

    root.addEventListener("click",e=>{
        const btn=e.target.closest("button");
        if(!btn||busy)return;
        if(btn.dataset.ql)return render(btn.dataset.ql);
        if(btn.id==="qlExport"){
            const {run,...report}=result;
            return download(`QuantAgent-portfolio-${report.end}.json`,JSON.stringify(report,null,2),"application/json");
        }
        if(btn.id==="qlSave"){
            const name=$("qlName").value.trim();
            return task("正在保存版本…",async id=>{
                const data=await post("quantlab",{action:"save",name,run:result.run});
                if(!present(id))return;
                records=data;render();
                status(data.syncError||"已保存至版本库。",!!data.syncError);
            });
        }
        if(btn.dataset.loadV){
            p={...initial,...records.versions.find(v=>v.version===+btn.dataset.loadV).p};
            setOptions(true);
            controls();$("qlAdvanced").open=true;dirty=true;
            status("已载入新参数，点击运行实验更新报告。",true);
            return $("qlForm").scrollIntoView({block:"center"});
        }
        if(btn.dataset.compareV){
            const version=+btn.dataset.compareV;
            const other=records.versions.find(v=>v.version===version);
            return task("正在使用同一段行情重新训练两个组合…",async id=>{
                const payload=await feed(result.p,false,!!other.p.factors[4]);
                if(!present(id))return;
                const data=await post("quantlab",{action:"compare",run:result.run,version,...payload});
                if(!present(id))return;
                comparison=data;render();status("已完成同区间检验。");
                $("qlResults").lastElementChild.scrollIntoView({block:"nearest"});
            });
        }
        if(btn.id==="qlStart")return authorize();
        if(btn.id==="qlStep"){running=true;return step()}
        if(btn.id==="qlPause"){
            running=false;
            return task("正在停止组合…",async id=>{
                const data=await post("quantlab",{action:"pause",id:records.forward.id});
                if(!present(id))return;
                records=data;render();status(data.syncError||"组合已停止。",!!data.syncError);
            });
        }
    });

    window.leaveQuantlab=()=>{
        ++page;running=false;clearInterval(timer);
        busy=false;root.removeAttribute("aria-busy");
        root.hidden=true;
    };
    window.openQuantlab=async()=>{
        window.openWorkspace("quantlab");
        const id=++page;
        root.hidden=false;
        root.innerHTML=`<div class="qlTop"><div><h1>量化实验室</h1><span class="qlNote">用同一段历史行情，比较四种策略如何分配模拟资金。</span></div><div class="periods" id="qlTabs"></div></div>
            <details id="qlGuide" class="box"></details>
            <button class="outline" id="qlToggle" aria-controls="qlSettings"></button>
            <div id="qlSettings"></div><div id="qlStatus" role="status"></div>
            <div id="qlMeta" class="row"></div><div id="qlResults"></div>`;
        $("qlToggle").onclick=()=>setOptions($("qlSettings").classList.contains("qlFolded"));
        setOptions(dirty||!matchMedia("(max-width:720px)").matches);
        controls();render();
        clearInterval(timer);
        timer=setInterval(()=>{if(present(id)&&running&&!document.hidden&&!busy)step()},25000);
        await task("载入组合档案…",async key=>{
            const data=await post("quantlab",{action:"versions"});
            if(!present(key))return;
            records=data;render();
            status(dirty?"参数已载入，重新运行实验后更新报告。":"研究数据仅供模拟，时间为 UTC+8。");
            if(data.forward&&!data.forward.paused)status("存在模拟组合，请到组合模拟页点击继续同步。");
        });
        if(present(id)&&!result)run();
    };

})();
