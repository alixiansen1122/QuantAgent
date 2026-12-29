
"use strict";
(()=>{
    const topics={
  "先看这几个": [
    [
      "量化交易",
      "把交易想法写成能重复执行的规则，再用数据检验。例如短期均价超过长期均价时才考虑买入。"
    ],
    [
      "策略与信号",
      "策略是一组条件。行情满足条件时产生信号，例如提示开仓。信号还需要过风控，未必会变成订单。"
    ],
    [
      "回测",
      "把规则放进过去的行情，按时间顺序模拟一次。它只能说明当时会怎样，不能保证未来赚钱。"
    ],
    [
      "模拟交易与实盘",
      "模拟用虚拟资金记账。实盘会动用真金白银。本站不会下真实订单，本机的实盘连接只读。"
    ],
    [
      "收益率与净收益",
      "看起点到终点资金变了多少。模拟账户从 10,000 变成 9,800，收益率是 −2%。回测净收益已考虑设定的手续费和滑点。"
    ],
    [
      "最大回撤",
      "从一个高点跌到之后低点，最深跌了多少。净值从 100 涨到 120 再跌到 90，回撤为 25%，全程收益为 −10%。"
    ],
    [
      "风控与拦截",
      "程序按事先设定的限制检查结果。样本不足、表现过差或行情过期都可能拦下自动模拟。看清拦截原因也是研究成果。"
    ],
    [
      "持仓、仓位与敞口",
      "持仓是未结束的交易。仓位表示投入比例。竞技场总敞口把各策略持仓价值取绝对值相加，再除以总净值，多空不会抵消。"
    ],
    [
      "净值、权益与余额",
      "余额是账上已结算的资金，权益还计入未平仓的浮动盈亏。可用资金扣除了持仓或挂单占用的部分。"
    ]
  ],
  "看懂行情": [
    [
      "BTC、ETH 与 USDT",
      "BTC 是比特币，ETH 是以太币，USDT 在这里用作计价单位。ETH/USDT 报 1,500，表示一单位 ETH 对应约 1,500 USDT。"
    ],
    [
      "现货与永续合约",
      "现货涉及资产本身。永续合约跟随标的价格，没有固定到期日。系统里看到的合约数量是模拟头寸。"
    ],
    [
      "K 线与周期",
      "一根蜡烛图记录一段时间的开盘、最高、最低、收盘。15m 表示 15 分钟，1h 是一小时，1d 是一天。最右边未收盘的一根仍会变化。"
    ],
    [
      "盘口、深度与价差",
      "盘口列出等待成交的买卖报价，深度显示每个价位的挂单量。最低卖价减最高买价是价差，数量不足时大单可能跨价位成交。"
    ],
    [
      "成交量、成交额与 OI",
      "成交量记录成交数量，成交额记录金额。OI 是还未平掉的合约总量，单看 OI 无法判断下一步涨跌。"
    ],
    [
      "MA、EMA 与双均线",
      "MA 是滚动平均价，EMA 更重视近期价格。双均线比较两个窗口的均价，例如 6 小时与 20 小时。"
    ],
    [
      "MACD、RSI 与 KDJ",
      "MACD 比较快慢均线的差及变化，RSI 比较近期上涨与下跌的力度，KDJ 反映收盘价在近期价格区间中的位置。"
    ],
    [
      "BOLL 与 ATR",
      "布林带 BOLL 描出均价及上下波动范围。ATR 衡量包含跳空在内的典型波幅，数值大不代表一定上涨。"
    ],
    [
      "历史快照与实时行情",
      "快照是某一时刻保存的数据。网络不可用时仍可读历史记录，但不会用旧报价撮合新订单。"
    ]
  ],
  "模拟下单": [
    [
      "做多、做空与平仓",
      "忽略费用时，做多在价格上涨时获利，做空在下跌时获利。开仓建立头寸，平仓结束全部或部分头寸，空仓是没有持仓。"
    ],
    [
      "市价、限价与挂单",
      "市价单按当前可成交报价依次撮合。限价单只接受指定价或更优价格，可能一直在等待。撤单仅取消未成交部分。"
    ],
    [
      "止盈、止损与追踪止损",
      "达到盈利目标或亏损界限时尝试退出。追踪止损会跟随有利价格移动。触发价与实际模拟成交价可能不同。"
    ],
    [
      "杠杆与保证金",
      "假设用 100 保证金承担 500 的持仓，杠杆为 5 倍。价格反向变化 2%，忽略费用会损失 10，相当于保证金的 10%。"
    ],
    [
      "逐仓与全仓",
      "逐仓主要用该仓位分配的保证金承担损失。全仓让多个仓位共享账户担保资金，一笔亏损可能影响其他仓位。"
    ],
    [
      "标记价格、强平与爆仓",
      "标记价格是估算未实现盈亏和检查风险的参考价。担保资金不够维持仓位时系统会尝试强制平仓，俗称爆仓。"
    ],
    [
      "资金费率",
      "永续合约多空双方按结算时点交换的费用比例。正费率一般由多头支付给空头，负费率相反。它与成交手续费分开计算。"
    ],
    [
      "手续费、滑点与基点 bp",
      "手续费按成交收费。滑点指实际成交价与预期价格的偏差。1 bp 是 0.01%，成交额 1,000 时，5 bp 手续费是 0.5。"
    ]
  ],
  "研究与风险": [
    [
      "训练集、留出期与样本外验证",
      "把较早的数据用于筛选策略，把后面一段留作考试。只用没参与选择的数据评价效果，才叫样本外验证。"
    ],
    [
      "基准与等仓位持有",
      "比较对象。策略用 30% 资金时，对照组也只用 30% 买入并持有。现金对照在这个回测中按 0% 计算。"
    ],
    [
      "压力测试",
      "把手续费或滑点调高再算一次，看看条件变差会怎样。历史案例中单边手续费从 5 bp 提到 10 bp，滑点从 2 bp 提到 5 bp。"
    ],
    [
      "胜率与往返",
      "一次完整的开仓和平仓算一次往返。赚了 2 次、共 8 次，胜率是 25%。盈亏金额不同，胜率不能单独决定结果。"
    ],
    [
      "过拟合与未来数据",
      "反复调参数直到历史结果漂亮，可能只是在记旧题。用当时还看不到的价格做决定，则相当于提前偷看答案。"
    ],
    [
      "夏普比率 Sharpe",
      "衡量每承担一份收益波动得到多少平均回报。本系统按周期换算成年化值，短样本的数值容易大幅变化。"
    ],
    [
      "VaR 与 CVaR",
      "历史 VaR 95% 看最差约 5% 的单期损失门槛，CVaR 看这些极端情况的平均损失。两者都不代表最大可能亏损。"
    ],
    [
      "因子、IC 与 Rank IC",
      "因子是用来打分的特征，如过去涨幅。IC 衡量分数与之后收益的相关性，Rank IC 比较排列顺序。相关性可能随时间改变。"
    ],
    [
      "ICIR、分组与衰减",
      "ICIR 用平均 IC 除以其波动来观察稳定性。分组比较高低分组表现，衰减检查不同预测间隔下信号是否减弱。"
    ],
    [
      "组合、调仓与归因",
      "组合把资金分给多项策略。调仓是改变分配比例。归因把总体盈亏拆开，查看各个部分贡献了多少。"
    ]
  ],
  "AI 与模型": [
    [
      "Agent 与多空评审",
      "Agent 是能按任务调用工具的 AI 助手。评审时多方找支持证据，空方挑风险，主持人汇总。可以共用同一模型，最终由程序检查执行条件。"
    ],
    [
      "MCP 与工具",
      "MCP 是应用连接工具的一套通用约定。比如 price_trend 能计算一段行情的涨跌和回撤，便于核对模型说的数字。"
    ],
    [
      "API、密钥与 Token",
      "API 是程序调用服务的接口，密钥像通行证，不要发给别人。Token 是模型处理文本的计量单位，输入和输出可分别收费。"
    ],
    [
      "提示词与评测",
      "提示词告诉模型要完成什么、遵守哪些限制。评测用同一批问题检查参数是否提取正确、回答是否稳定和耗时多久。"
    ],
    [
      "GBDT、LightGBM 与 XGBoost",
      "梯度提升树让多棵小决策树依次修正误差。实验室提供内置实现和两个可选训练引擎，用历史特征估算下一根 K 线的收益。"
    ],
    [
      "MAE 与方向命中率",
      "MAE 是预测值与实际值相差多少的平均绝对值，越小越好。方向命中率统计涨跌方向猜对的比例。还要和始终预测零收益的结果比较。"
    ]
  ]
};
    topics["先看这几个"].push(["示例持仓","普通模拟账户初始有 10,000 虚拟 USDT。首次加载会根据历史行情演示五笔操作，留下一个比特币合约仓位。它与上方的 ETH 研究案例相互独立。"]);
    topics["研究与风险"].push(["案例图表","零线左边代表亏损，右边代表盈利。第一行看整个研究区间，第二行只看没参与挑选的数据，第三行在第二行基础上提高交易成本。三行结果独立比较，不能相加。"]);
    const groups=Object.keys(topics);
    const norm=s=>s.normalize("NFKC").toLowerCase().replace(/\s/g,"");
    const all=Object.entries(topics).flatMap(([group,rows])=>rows.map(([name,text])=>({group,name,text})));
    window.findTerm=question=>{
        const q=norm(question).replace(/什么是|什么叫|是什么意思|怎么理解|指的是什么|科普|一下|名词解释|请问|[？?。]/g,"");
        if(!q)return null;
        const match=all.filter(t=>norm(t.name).includes(q)||q.includes(norm(t.name))).sort((a,b)=>Math.abs(norm(a.name).length-q.length)-Math.abs(norm(b.name).length-q.length));
        return match[0]||null;
    };
    const dialog=document.createElement("dialog");
    dialog.id="learnDialog";
    dialog.setAttribute("aria-labelledby","learnTitle");
    dialog.innerHTML=`<div class="learnHead"><h2 id="learnTitle">${ico("book")} 名词解释</h2>
        <button class="icon" type="button" aria-label="关闭名词解释" id="learnClose">${ico("x")}</button></div>
        <div class="learnFilter"><label>${ico("search")}<input type="search" id="learnQuery" placeholder="搜回撤、ETH、MCP 或其他名词" maxlength="64" aria-label="搜索名词" autocomplete="off"></label>
        <div id="learnGroups" role="group" aria-label="按主题查找">${groups.map((k,i)=>`<button type="button" data-topic="${i}">${k}</button>`).join("")}</div></div>
        <div id="learnList" tabindex="0"></div>
        <div class="learnFoot"><span id="learnCount" role="status"></span><button class="link" id="learnClear">清空搜索</button></div>`;
    document.body.append(dialog);
    const query=$("learnQuery"),list=$("learnList");
    let topic=0;
    function filter(){
        const word=norm(query.value);
        const rows=word?all.filter(t=>norm(t.name+t.text).includes(word)).sort((a,b)=>Number(norm(b.name).includes(word))-Number(norm(a.name).includes(word))):all.filter(t=>t.group===groups[topic]);
        for(const b of $("learnGroups").children)b.setAttribute("aria-pressed",String(!word&&Number(b.dataset.topic)===topic));
        $("learnCount").textContent=word?`找到 ${rows.length} 条解释`:`${groups[topic]}　共 ${rows.length} 条`;
        $("learnClear").hidden=!word;
        list.innerHTML=rows.map(t=>`<article><h3>${t.name}</h3><p>${t.text}</p></article>`).join("")||
            '<p class="noMatch">没有匹配项。试试更短的关键词，或选择上方的主题。</p>';
        list.scrollTop=0;
    }
    function open(word=""){
        const key=document.querySelector("header button.active")?.id;
        topic=({terminalNav:1,radarNav:1,marketNav:1,marginNav:2,paperNav:2,arenaNav:2,labNav:3,riskNav:3,quantlabNav:3,showcaseNav:3,flowNav:4,toolsNav:4})[key]??0;
        if(groups.includes(word)){topic=groups.indexOf(word);word=""}
        query.value=word;filter();dialog.showModal();
        if(matchMedia("(pointer:fine)").matches)query.focus();
    }
    $("learnClose").onclick=()=>dialog.close();
    $("learnClear").onclick=()=>{query.value="";filter();query.focus()};
    query.oninput=filter;
    dialog.addEventListener("keydown",e=>{
        if(e.key==="Escape"&&!e.isComposing){e.preventDefault();dialog.close()}
    });
    dialog.addEventListener("click",e=>{
        if(e.target!==dialog)return;
        const r=dialog.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
    });
    $("learnGroups").onclick=e=>{
        if(!e.target.matches("button"))return;
        topic=Number(e.target.dataset.topic);query.value="";filter();
    };
    document.addEventListener("click",e=>{
        const el=e.target.closest("[data-learn]");
        if(el)open(el.dataset.learn);
    });
    document.addEventListener("keydown",e=>{
        if(e.key!=="/"||e.altKey||e.ctrlKey||e.metaKey||document.querySelector("dialog[open]")||e.target.closest("input,textarea,select,[contenteditable]"))return;
        e.preventDefault();open();
    });
    let collapsed=false,record;
    try{collapsed=localStorage.getItem("qa-intro-compact")==="yes"}catch{}
    const compact=()=>{
        $("firstStudy").classList.toggle("isCompact",collapsed);
        $("introToggle").setAttribute("aria-expanded",String(!collapsed));
        $("introToggle").textContent=collapsed?"展开入门案例 ＋":"收起";
    };
    window.showFirstStudy=async()=>{
        const host=$("firstStudy");
        if(!host)return;
        host.innerHTML=`<section class="startHere"><div class="introLeft">
            <div class="introLabel">${ico("play")} 新手入门 <span>ETH 历史案例</span></div>
            <h2>历史上赚过钱的策略，能通过下一次检验吗？</h2>
            <p>先用前 70% 的行情挑选规则，再用最后 30% 检验。看看结果为什么变了。</p>
            <div class="introActions"><button class="accent" data-go="showcase">${ico("play")} 看七步演示</button>
            <button class="outline" data-learn="先看这几个">${ico("book")} 先读基础名词</button></div></div>
            <div id="introChart" role="group" aria-label="历史策略收益对比"></div>
            <button id="introToggle" aria-controls="introChart"></button></section>`;
        $("introToggle").onclick=()=>{
            collapsed=!collapsed;compact();
            try{localStorage.setItem("qa-intro-compact",collapsed?"yes":"no")}catch{}
        };
        compact();
        try{
            record??=await (await fetch("/case.json")).json();
            if(!host.isConnected)return;
            const a=[["全区间",record.full.net],["留出验证",record.validation.net],["成本加压",record.stress.net]];
            const max=Math.max(1,...a.map(r=>Math.abs(r[1])));
            $("introChart").innerHTML=`<div class="introCaption">双均线策略净收益 <button data-learn="案例图表">怎么读？</button></div>`+
                a.map(([label,n])=>`<div class="introRow"><span>${label}</span><div class="introBase"><i class="${n<0?"negative":"positive"}" style="width:${Math.abs(n)*48/max}%"></i></div><b>${signed(n,2)}%</b></div>`).join("");
        }catch{
            if(host.isConnected)$("introChart").textContent="案例数据暂时不可用，可先读基础名词。";
        }
    };
    window.showFirstStudy();
})();
