"use strict";
const stratNames = {
    ma: "双均线趋势",
    breakout: "通道突破",
    macd: "MACD 趋势",
    rsi: "RSI 回归",
    boll: "布林带回归",
    combo: "MACD + RSI + 量能",
    factor: "动量因子回归"
};
const ruleTexts = {
    ma: "快均线高于慢均线时看多，低于时看空。",
    breakout: "收盘突破长窗口前高或前低入场，反向越过短窗口边界退出。",
    macd: "快慢 EMA 之差高于 9 期信号线时看多，低于时看空。",
    rsi: "短期 RSI 低于 30 且低于慢均线时看多，高于 70 且高于慢均线时看空，回到 50 退出。",
    boll: "收盘价穿出慢均线两倍标准差区间时反向入场，回到快均线退出。",
    combo: "MACD 方向与短期 RSI 同向，且成交量高于此前均量时入场，MACD 反向退出。",
    factor: "用长窗口滚动拟合线性回归，以短期动量预测下期收益。预测幅度须覆盖双边费用和滑点。"
};
const sideNames = {
    long: "只做多",
    short: "只做空",
    both: "多空双向"
};
const palette = ["#51dfb0", "#ab96fb", "#6caeff", "#efbd61", "#ff8896", "#70d7ed", "#da95e8"];
const baseSpec = {
    regime: "any",
    kind: "ma",
    symbol: "BTCUSDT",
    period: "1h",
    fast: 7,
    slow: 25,
    count: 500,
    size: 30,
    stop: 3,
    take: 6,
    dayLoss: 5,
    maxDD: 12,
    fee: 5,
    slip: 2,
    side: "long"
};
let draftSpec = {
        ...baseSpec
    },
    draftNote = "",
    ideaText = "",
    runNo = 0,
    arenaRows = [],
    arenaSeq = 0;
const ddval = v => v == null ? "—" : num(v);
const pctText = (v, d = 2) => v == null ? "—" : signed(v, d) + "%";
const hitText = v => v == null ? "—" : num(v, 1) + "%";
const kvOpts = (list, pick) => Object.entries(list).map(([k, v]) => `<option value="${k}" ${pick===k?"selected":""}>${esc(v)}</option>`).join("");
const inputDefs = {
    fast: ["短窗口", 2, 119, 1],
    slow: ["长窗口", 3, 120, 1],
    count: ["样本根数", 120, 10000, 1],
    size: ["仓位 %", 1, 100, .1],
    stop: ["止损 %", 0, 100, .1],
    take: ["止盈 %", 0, 100, .1],
    dayLoss: ["单日亏损 %", 0, 100, .1],
    maxDD: ["最大回撤 %", 0, 100, .1],
    fee: ["手续费 bp", 0, 100, .01],
    slip: ["滑点 bp", 0, 100, .01]
};
const fieldId = k => k === "count" ? "sample" : k;
const formVal = () => ({
    ...draftSpec,
    symbol: labSym,
    period: labPeriod,
    kind: $("strategy").value,
    regime: $("regime").value,
    side: $("tradeSide").value,
    ...Object.fromEntries(Object.keys(inputDefs).map(k => [k, +$(fieldId(k)).value]))
});
const busyNote = t => `<div class="box waitBox">${esc(t)}</div>`;

function mountStudio() {
    window.scrollTo(0, 0);
    const p = {
        ...draftSpec,
        symbol: labSym,
        period: labPeriod
    };
    $("labOptions").innerHTML = `<div class="studioGrid"><div class="stSide">
 <section class="box stAI"><div class="row"><h2>${ico("spark")} 策略生成</h2><span class="simTag">${config?"模型辅助":"本地解析"}</span></div>
 <textarea id="idea" maxlength="500" rows="3" placeholder="例如，ETH 15分钟，MACD 配合 RSI 和成交量，止损 2%，仓位 20%">${esc(ideaText)}</textarea>
 <div class="row"><button class="link" id="ideaExample">填入示例</button><button id="draft" class="outline">生成并回测 ↗</button></div><p id="draftState" class="hint">${esc(draftNote)}</p></section>
 <form class="box" id="params"><div class="bar"><h2>策略参数</h2><button class="link" id="defaultSpec" type="button">恢复默认</button></div>
 <div class="stFields"><label>策略库<select id="strategy">${kvOpts(stratNames,p.kind)}</select></label><label>交易方向<select id="tradeSide">${kvOpts(sideNames,p.side)}</select></label><label class="modeField">市场环境<select id="regime">${kvOpts(regimeNames,p.regime||"any")}</select></label>
 ${Object.entries(inputDefs).map(([k,[l,min,max,step]])=>`<label>${l}<input id="${fieldId(k)}" type="number" min="${min}" max="${max}" step="${step}" value="${p[k]}" required></label>`).join("")}</div>
 <div class="stButtons"><button class="accent" id="runTest">运行回测</button><button type="button" class="outline" id="optimize">参数寻优</button></div>
 <div class="hint stFoot">保护价填 0 表示关闭。自动模拟需启用两项亏损上限。1 bp = 0.01%。</div></form></div>
 <div id="stOutput"><div id="gridResult"></div><div id="reportPanel"></div></div></div>`;
    $("results").hidden = true;
    $("defaultSpec").onclick = () => {
        draftNote = ideaText = "";
        draftSpec = {
            ...baseSpec
        };
        openLab("test", labSym)
    };
    $("idea").oninput = e => ideaText = e.target.value;
    $("ideaExample").onclick = () => {
        $("idea").value = ideaText = "ETH 15分钟，MACD、RSI 和成交量，多空双向，快线12 慢线26，最近 7 天，仓位20%，止损2%，止盈5%";
    };
    $("draft").onclick = () => runStudio("draft");
    $("params").oninput = () => {
        if ($("params").checkValidity()) draftSpec = formVal();
        runNo++;
        $("reportPanel").innerHTML = busyNote("参数已修改，运行回测后即可创建模拟账户。");
        $("gridResult").innerHTML = "";
        $("draftState").textContent = draftNote = "";
    };
    $("params").onsubmit = e => {
        e.preventDefault();
        runStudio("validate")
    };
    $("optimize").onclick = () => runStudio("optimize");
    runStudio("validate")
}
async function runStudio(task) {
    if (!$("params").reportValidity()) return;
    const spec = formVal(),
        id = ++runNo,
        page = labSeq;
    const active = () => page === labSeq && id === runNo;
    const buttons = [$("draft"), $("runTest"), $("optimize")];
    buttons.forEach(b => b.disabled = true);
    if (task !== "optimize") $("gridResult").replaceChildren();
    const target = task === "optimize" ? $("gridResult") : $("reportPanel");
    if (task === "draft" && !ideaText.trim()) {
        $("ideaExample").click()
    }
    target.innerHTML = busyNote(task === "draft" ? "正在解析策略需求…" : task === "optimize" ? "仅使用前 70% 样本筛选参数…" : "正在加载已收盘行情并计算策略…");
    try {
        const data = await post(task, {
            spec,
            ...(task === "draft" ? {
                text: ideaText,
                config
            } : {})
        });
        if (!active()) return;
        if (task === "draft") {
            draftSpec = data.spec;
            labPeriod = data.spec.period;
            draftNote = data.mode + " · " + data.ms + " ms。" + data.warnings.join("") + "修改项　" + describeChanges(data.changes) + "。请核对参数。";
            openLab("test", data.spec.symbol);
            return
        }
        if (task === "optimize") {
            showGrid(data);
            return
        }
        draftSpec = spec;
        drawStudy(data);
    } catch (e) {
        if (active()) target.innerHTML = `<div class="box waitBox warn">${esc(e.message)}</div>`
    } finally {
        buttons.forEach(b => b.disabled = false)
    }
}


function chartSeries(series, small = false) {
    const flat = series.flatMap(s => s.data.map(t => t[1]));
    if (!flat.length) return "";
    const lo = Math.min(...flat),
        hi = Math.max(...flat),
        span = hi - lo || 1;
    const scale = small ? 1 : 0;
    const w = small ? 150 : 880,
        h = small ? 36 : 276,
        left = small ? 1 : 76,
        right = w - (small ? 1 : 29),
        top = small ? 2 : 18,
        bottom = h - (small ? 2 : 34);
    const y = v => bottom - (v - lo) / span * (bottom - top);
    const shp = series.map(({
        data,
        color
    }) => `<polyline fill="none" stroke="${color}" stroke-width="${scale?1.4:1.8}" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${data.map(([t,v],i)=>[+(left+(right-left)*i/Math.max(1,data.length-1)).toFixed(2),+y(v).toFixed(2)].join(",")).join(" ")}"/>`).join("");
    const base = series[0].data;
    const grid = small ? "" : Array.from({
        length: 5
    }, (_, i) => {
        const yy = top + (bottom - top) * i / 4,
            xx = left + (right - left) * i / 4;
        return `<path stroke="#263645" stroke-dasharray="3 4" d="M${left} ${yy}H${right}"/><text x="${left-10}" y="${yy+4}" text-anchor="end">${num(hi-i*(hi-lo)/4,1)}</text><text x="${xx}" y="${h-9}" text-anchor="${i===4?"end":i===0?"start":"middle"}">${timeStr(base[Math.round((base.length-1)*i/4)][0]).slice(5,16)}</text>`
    }).join("");
    return `<svg class="${small?'sparkline':'stChart'}" role="img" aria-label="账户权益变化" viewBox="0 0 ${w} ${h}">${grid}${shp}</svg>`
}

function showGrid(r) {
    const t = r.ranked[0],
        v = r.validation,
        z = r.control;
    $("gridResult").innerHTML = `<section class="box">
 <div class="bar"><h2>参数寻优 · ${r.ranked.length} 组</h2><button class="link" id="hideGrid">收起</button></div>
 <div class="stExplain">前 70% 用于筛选 · 后 30% 从 ${timeStr(r.split)} 开始，独立空仓验证。先比较是否达到 3 笔往返，再按净收益率 − 0.5 × 最大回撤排序。${t.total<3?'<b class="warn">样本交易过少，排名参考价值有限。</b>':""}</div>
 <div class="stOos">${metric("候选窗口",t.fast+" / "+t.slow)}${metric("训练净收益",pctText(t.net),sign(t.net))}${metric("验证净收益",pctText(v.net),sign(v.net))}${metric("原参数验证",pctText(z.net),sign(z.net))}${metric("验证回撤",num(v.draw)+"%","neg")}</div>
 <div class="stTiles">${r.ranked.map((x,i)=>`<div class="${i===0?'best':''}"><b>${x.fast} / ${x.slow}</b><strong class="${sign(x.net)}">${pctText(x.net)}</strong><small>${x.total} 次 · 回撤 ${num(x.draw)}%</small></div>`).join("")}</div>
 <div class="stBottom"><span class="hint">网格仅列训练期结果。验证期共 ${v.total} 次往返。反复选参会削弱验证意义。</span><button id="adopt" class="outline">应用候选并回测</button></div></section>`;
    $("hideGrid").onclick = () => $("gridResult").replaceChildren();
    $("adopt").onclick = () => {
        draftSpec = r.choice;
        draftNote = "已使用训练期候选，以下为全区间回测。";
        openLab("test", labSym)
    };
}

function drawStudy(r) {
    const rows = r.trades.slice().reverse(),
        p = {
            ...draftSpec
        };
    const data = [
        [r.start, 10000, 10000, 10000, 10000], ...r.curve
    ];
    const series = [{
        color: "#718399",
        data: data.map(t => [t[0], t[4]])
    }, {
        color: palette[2],
        data: data.map(t => [t[0], t[2]])
    }, {
        color: palette[1],
        data: data.map(t => [t[0], t[3]])
    }, {
        color: palette[0],
        data
    }];
    const extra = [
        ["夏普比率", ddval(r.sharpe)],
        ["索提诺比率", ddval(r.sortino)],
        ["利润因子", ddval(r.profitFactor)],
        ["最长连亏", r.lossStreak + " 次"],
        ["累计费用", num(r.fees) + " U"]
    ];
    $("reportPanel").innerHTML = `<section class="box">
 <div class="stTitle"><div><div class="small">${p.symbol}　/　${p.period}　/　${sideNames[p.side]}　/　${p.count} 根已收盘</div>
 <h2>${stratNames[p.kind]} <span class="minor">${p.fast} / ${p.slow}</span></h2></div>
 <div class="flex"><button id="debateStrategy" class="outline">多空评审</button><button id="reviewStrategy" class="outline">Agent 复核</button><button class="accent" id="createSim">创建模拟账户</button></div></div>
 <div class="testStats">${metric("策略净收益",pctText(r.net),sign(r.net))}${metric("等仓位持有",pctText(r.matched),sign(r.matched))}${metric("最大回撤",num(r.draw)+"%","neg")}${metric("胜率",hitText(r.hit))}${metric("往返交易",r.total+" 次")}</div>
 <div class="stLegend"><div class="periods"><button class="active" id="eqCurve">权益曲线</button><button id="entryMarks">买卖点</button></div><div><span class="pos">━ 策略</span>　<span style="color:#bba4ff">━ 等仓位</span>　<span style="color:#6caeff">━ 全仓 ${pctText(r.baseline)}</span>　<span style="color:#99aabd">━ 现金 0%</span></div></div>
 <div id="backtestChart">${chartSeries(series)}</div><div class="markChart" id="markChart" hidden></div>
 <div class="stOos">${extra.map(x=>metric(...x)).join("")}</div>
 <div class="stExplain"><div class="executionBar"><span>原始信号　${esc(r.rawSignal)}</span><span>风控　<b class="${r.riskState!=="未阻断"?"warn":""}">${esc(r.riskState)}</b></span><span>最终目标　<b>${esc(r.signal)}</b></span></div>${ruleTexts[p.kind]}　${regimeNames[p.regime||"any"]}
 <details><summary>计算口径与局限</summary><p>${timeStr(r.start)} 至 ${timeStr(r.end)} UTC+8，已扣除 ${r.warmup} 根预热。起始 10,000 USDT，策略使用 ${r.size}% 仓位，等仓位基准用相同初始比例买入并持有，剩余资金为现金，全仓基准使用全部本金。现金利率为零。收盘计算信号，下一根开盘执行。止盈止损同根触发时按止损，期末结算。单边费率 ${r.fee} bp、滑点 ${r.slip} bp，无资金费、强平和深度模拟。年化比率以零无风险利率估计，样本不足一周或 30 个收益观测时留空。短期表现不可外推。</p></details></div></section>
 <section class="box"><div class="bar"><h2>交易明细</h2><button class="link" id="testDownload">导出回测 CSV</button></div>
 <div class="tableWrap"><table><thead><tr><th>入场 UTC+8</th><th>退出 UTC+8</th><th>方向</th><th>入场价</th><th>退出价</th><th>净损益</th><th>退出原因</th></tr></thead><tbody>${rows.slice(0,100).map(t=>`<tr><td>${timeStr(t.entry).slice(5,16)}</td><td>${timeStr(t.exit).slice(5,16)}</td><td>${t.side>0?"多":"空"}</td><td>${short(t.buy)}</td><td>${short(t.sell)}</td><td class="${sign(t.net)}">${signed(t.net)}</td><td>${esc(t.reason)}</td></tr>`).join("")||'<tr><td colspan="7">没有成交，试试更长的历史窗口。</td></tr>'}</tbody></table></div>${rows.length>100?'<p class="stExplain">仅显示最新 100 条，完整记录可导出。</p>':""}</section>`;
    $("eqCurve").onclick = () => switchStudy(false, r);
    $("entryMarks").onclick = () => switchStudy(true, r);
    $("reviewStrategy").onclick = () => openLab("team", p.symbol);
    $("debateStrategy").onclick = () => {
        draftSpec={...p};labSym=p.symbol;labPeriod=p.period;openDesk("debate")
    };
    $("createSim").onclick = () => createSim(r, p);
    $("testDownload").onclick = () => download("QuantAgent-" + p.symbol + "-" + p.kind + ".csv", "symbol,kind,period,fast,slow,entry_UTC8,exit_UTC8,side,open,close,qty,cost,pnl,return_pct,reason\r\n" + r.trades.map(t => [p.symbol, p.kind, p.period, p.fast, p.slow, timeStr(t.entry), timeStr(t.exit), t.side, t.buy, t.sell, t.qty, t.fee, t.net, t.pct, t.reason].join(",")).join("\r\n"), "text/csv")
}


function createSim(r, p) {
    modal("创建独立模拟账户", `<label>账户名称<input id="simName" maxlength="32" value="${esc(stratNames[p.kind]+" · "+p.symbol.slice(0,-4)+" "+p.period)}"></label>
 <p>${stratNames[p.kind]} · ${p.fast}/${p.slow} · ${sideNames[p.side]} · ${regimeNames[p.regime||"any"]} · 仓位 ${p.size}%</p>
 <p class="hint">初始 10,000 虚拟 USDT。历史回测净收益 ${pctText(r.net)}，回撤 ${num(r.draw)}%，共 ${r.total} 次往返。此记录仅作参考，历史收益不带入新账户。${r.reason?'<strong class="warn"> 本次回测触发了'+esc(r.reason)+'，请复核参数后再启用。</strong>':""}</p>
 <p class="hint">账户创建后处于暂停状态。运行时只使用公开行情，不能操作个人账户。</p><div class="flex"><button id="deploy" class="accent">创建并查看</button></div>`);
    $("deploy").onclick = async e => {
        const el = e.currentTarget;
        el.disabled = true;
        const epoch = dialogSeq;
        try {
            await post("deploy", {
                proof: r.proof,
                spec: p,
                name: $("simName").value
            });
            if (epoch === dialogSeq) {
                $("modal").close();
                openLab("arena", p.symbol);
                toast("独立账户已创建，当前暂停")
            }
        } catch (e) {
            if (epoch === dialogSeq) $("errorText").textContent = e.message
        } finally {
            el.disabled = false
        }
    }
}
$("arenaNav").onclick = () => openLab("arena", !$("labPage").hidden ? labSym : paperMode ? paperSymbol : symbol);

function mountArena() {
    window.scrollTo(0, 0);
    $("labOptions").innerHTML = `<div class="box stTitle"><div><div class="small">独立虚拟资金　/　每个账户初始 10,000 USDT</div><h2>自动模拟 <span class="minor" id="runCount"></span></h2></div>
 <div class="flex"><button id="pauseAll" class="outline">全部暂停</button><button class="accent" id="newStrat">＋ 新建策略</button></div></div>`;
    $("results").innerHTML = `<div id="liveArena">${busyNote("读取模拟账户…")}</div><div id="race">${busyNote("正在用同一段行情比较七种策略…")}</div>`;
    $("pauseAll").onclick = () => performControl({
        cmd: "pauseAll"
    });
    $("newStrat").onclick = () => openLab("test", labSym);
    $("liveArena").onclick = e => {
        const b = e.target.closest("[data-cmd]");
        if (!b) return;
        const item = arenaRows.find(r => r.id === b.dataset.id);
        if (item) handleRow(item, b.dataset.cmd)
    };
    pollArena();
    compareArena()
}
async function compareArena() {
    const id = labSeq;
    try {
        const res = await post("race", {
            spec: {
                ...draftSpec,
                symbol: labSym,
                period: labPeriod
            }
        });
        if (id !== labSeq) return;
        const {
            items,
            p
        } = {
            items: res.items,
            p: res.spec
        };
        const html = items.map((r, i) => `<tr><td><b style="color:${palette[i]}">●</b>　${stratNames[r.kind]}</td><td class="${sign(r.net)}">${pctText(r.net)}</td><td>${num(r.draw)}%</td><td>${hitText(r.hit)}</td><td>${r.total}</td><td><button class="link" data-pick="${r.kind}">载入策略 ↗</button></td></tr>`).join("");
        $("race").innerHTML = `<section class="box"><div class="bar"><h2>七策略对比 <span class="simTag">历史回测</span></h2><span class="small">${p.symbol} · ${p.period} · ${p.count} 根</span></div>
 <div class="stExplain">所有策略共用当前研究参数，初始 10,000 USDT、窗口 ${p.fast}/${p.slow}、仓位 ${p.size}%、${sideNames[p.side]}，按扣费后净收益排名。下图与运行中账户独立。</div>
 <div class="raceSplit"><div class="raceVisual">${chartSeries(items.map((r,i)=>({color:palette[i],data:[[r.start,10000],...r.curve]})))}<p class="hint">历史权益 · USDT　${timeStr(items[0].start).slice(0,16)} 至 ${timeStr(items[0].end).slice(0,16)}</p></div>
 <div class="tableWrap"><table><thead><tr><th>策略</th><th>净收益</th><th>回撤</th><th>胜率</th><th>往返</th><th>操作</th></tr></thead><tbody>${html}</tbody></table></div></div></section>`;
        $("race").querySelectorAll("button").forEach(b => b.onclick = () => {
            draftSpec = {
                ...p,
                kind: b.dataset.pick
            };
            draftNote = "已载入历史对比的参数，可独立创建账户。";
            openLab("test", labSym)
        })
    } catch (e) {
        if (id === labSeq) $("race").innerHTML = busyNote(e.message)
    }
}
const stateNames = {
    running: "运行中",
    paused: "已暂停",
    halted: "已熔断"
};
async function pollArena() {
    const page = labSeq,
        call = ++arenaSeq;
    try {
        const res = await post("arena", {});
        if (page !== labSeq || call !== arenaSeq || !$("liveArena")) return;
        arenaRows = res.items;
        const count = arenaRows.filter(x => x.status === "running").length;
        $("runCount").textContent = count + " 运行 / " + arenaRows.length + " 账户";
        $("pauseAll").disabled = !count;
        $("liveArena").innerHTML = arenaRows.length ? `${exposurePanel(res)}<div class="accGrid">${arenaRows.map((r,i)=>{
 const a=r.account;
 const control=(c,t,cl="link")=>`<button data-cmd="${c}" data-id="${r.id}" class="${cl}">${t}</button>`;
 const old=r.updated&&res.asof-r.updated>15000;
 return `<section class="box simCard"><div class="row"><h2>${esc(r.name)}</h2><span class="state-${r.status}">● ${stateNames[r.status]}</span></div>
 <div class="small">${r.p.symbol} · ${r.p.period} · ${stratNames[r.p.kind]} · ${sideNames[r.p.side]} · ${regimeNames[r.p.regime||"any"]}</div>
 <div class="stBalance"><div><div class="small">模拟权益 USDT ${old?"· 上次估值":""}</div><strong>${num(r.equity)}</strong> <span class="${sign(r.net)}">${pctText(r.net)}</span></div>
 ${chartSeries([{data:[[r.created,10000],...r.curve],color:r.net>=0?palette[0]:palette[4]}],true)}</div>
 <div class="row">${metric("当前仓位",a.qty?(a.qty>0?"多 ":"空 ")+short(Math.abs(a.qty)):"空仓")}${metric("最大回撤",num(a.dd)+"%")}${metric("已平仓",a.total+" 次")}</div>
 <p class="${r.error||r.pending||a.halt?"warn":"hint"}">${esc(r.error||r.pending||a.halt||r.lastSignal||r.last.event)} · ${r.updated?t8(r.updated):"尚无估值"} UTC+8</p>
 <div class="stTools">${control("detail","查看详情") }${control("copy","复制") }${a.qty?control("exit","暂停并全平"):r.status!=="running"?control("remove","删除"):""}${r.status==="running"?control("pause","暂停","outline"):r.status==="paused"&&!r.pending?control("start","启动","accent"):""}</div></section>`}).join("")}</div>
 <p class="stExplain">暂停保留仓位和保护规则。服务运行时约每 3 秒检查报价，按最新已收盘信号交易。退出服务期间不会成交。止盈止损触发后等待方向变化。</p>` : `<div class="box emptyArena">${ico("layers")}<div><h2>还没有独立模拟账户</h2><p class="hint">从下方选一条策略，回测后点击「创建模拟账户」。每个账户独立记账，默认暂停。</p></div></div>`;
    } catch (e) {
        if (page === labSeq && $("liveArena")) $("liveArena").innerHTML = busyNote(e.message)
    }
}
setInterval(() => {
    if (!document.hidden && !$("labPage").hidden && labMode === "arena" && $("liveArena")) pollArena()
}, 3000);


async function performControl(body) {
    const id = dialogSeq;
    try {
        await post("control", body);
        if ($("modal").open && id === dialogSeq && body.cmd !== "pauseAll") $("modal").close();
        if ($("liveArena")) await pollArena();
        toast("模拟账户已更新")
    } catch (e) {
        if ($("modal").open && id === dialogSeq) $("errorText").textContent = e.message;
        else toast(e.message)
    }
}
async function handleRow(r, cmd) {
    const p = r.p,
        body = {
            id: r.id,
            version: r.version,
            cmd
        };
    if (cmd === "copy") {
        draftSpec = {
            ...p
        };
        labPeriod = p.period;
        draftNote = "已复制账户参数，不携带资金和交易历史。";
        openLab("test", p.symbol);
        return
    }
    if (cmd === "pause") {
        await performControl(body);
        return
    }
    if (cmd === "detail") {
        const pg = labSeq;
        try {
            const d = await post("control", body);
            if (pg !== labSeq) return;
            const a = d.account;
            modal(r.name, `<p>${stratNames[p.kind]} · ${p.symbol} · ${p.period} · ${p.fast}/${p.slow} · ${sideNames[p.side]} · ${regimeNames[p.regime||"any"]}</p>
 <p class="hint">仓位 ${p.size}% · 止损 ${p.stop}% · 止盈 ${p.take}% · 单日上限 ${p.dayLoss}% · 回撤上限 ${p.maxDD}% · 费用 ${p.fee} bp · 滑点 ${p.slip} bp</p>
 <p>钱包 ${num(a.wallet)} · 累计费用 ${num(a.fees,4)} USDT · 胜率 ${a.total?hitText(100*a.wins/a.total):"—"}</p>
 <p class="hint">开仓价 ${a.qty?short(a.entry):"—"} · 标记价 ${d.mark?short(d.mark):"—"}　${d.bar?"决策依据 "+timeStr(d.bar)+" UTC+8":"等待首次信号"}</p>
 <p class="hint">创建时回测净收益 ${pctText(d.history.net)}，不计入模拟账户。实时监控以报价为准。</p>
 <button class="outline" id="exportRun">导出账户与记录 JSON</button>
 <details class="runList" open><summary>模拟成交 · ${d.orders.length} 条</summary>${d.orders.slice(0,50).map(t=>`<div>${timeStr(t.exit||t.entry)} · ${t.side>0?"多":"空"} · ${esc(t.reason)} @ ${short(t.sell||t.buy)}<br>数量 ${short(t.qty)}　${t.net!=null?"扣费损益 "+signed(t.net,4):"开仓费 "+num(t.fee,4)}</div>`).join("")||'<p class="hint">暂无成交。无信号时保持空仓。</p>'}</details>
 <details class="runList" open><summary>运行日志 · UTC+8</summary>${d.log.map(l=>`<div><span class="small">${timeStr(l.at)}　</span>${esc(l.event)}<br>${esc(l.detail)}</div>`).join("")}</details>`);
            $("exportRun").onclick = () => download("strategy-" + d.id.slice(0, 8) + ".json", JSON.stringify(d, null, 2), "application/json")
        } catch (e) {
            toast(e.message)
        }
        return
    }
    const action = {
        exit: "暂停并全平",
        remove: "删除模拟账户",
        start: "启动自动模拟"
    } [cmd];
    modal(action, `<h3>${esc(r.name)}</h3><p>${p.symbol} · ${p.period} · ${stratNames[p.kind]} · ${sideNames[p.side]} · ${regimeNames[p.regime||"any"]}</p>
 <p class="hint">${cmd==="start"?`根据最新已收盘 K 线立即判断，此后每根新 K 线重新决策。单笔仓位 ${p.size}%，止损 ${p.stop}%，止盈 ${p.take}%，单日亏损 ${p.dayLoss}% 或回撤 ${p.maxDD}% 熔断。${cloudDemo?"云端会话结束或服务重启后账户重置。":"关闭页面后服务仍会运行。服务重启后停止开新仓。"}仅影响模拟资金。`:cmd==="exit"?"立即停止策略开仓，按下一笔有效盘口尝试全平。":"该空仓账户的成交与日志将一并删除。此操作无法撤销。"}</p>
 <div class="flex"><button class="quiet" id="cancelRun">取消</button><button class="accent" id="confirmRun">确认${action}</button></div>`);
    $("cancelRun").onclick = () => $("modal").close();
    $("confirmRun").onclick = async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        await performControl(body);
        btn.disabled = false
    }
}

function exposurePanel(res) {
    let long = 0,
        shortValue = 0,
        eq = 0,
        fees = 0,
        stale = 0;
    const groups = {};
    for (const r of res.items) {
        const a = r.account,
            v = (r.mark || a.entry) * a.qty;
        if (a.qty && (!r.updated || res.asof - r.updated > 15000)) stale++;
        eq += r.equity;
        long += Math.max(v, 0);
        shortValue += Math.max(-v, 0);
        fees += a.fees;
        if (v) groups[r.p.symbol] = (groups[r.p.symbol] || 0) + Math.abs(v)
    }
    const all = long + shortValue,
        net = long - shortValue,
        cap = res.items.length * 10000;
    return `<section class="box exposureBox"><div class="bar"><h2>组合风险 <span class="minor">合计 · USDT</span></h2><span class="small">${stale?stale+" 个持仓估值过期":"独立账户汇总"}</span></div>
<div class="stOos">${metric("总权益",num(eq))}${metric("合计损益",signed(eq-cap),sign(eq-cap))}${metric("多头 / 空头",num(long)+" / "+num(shortValue))}${metric("净敞口",signed(net),sign(net))}${metric("累计费用",num(fees,4))}</div>
<div class="stExplain">${all?Object.entries(groups).map(([s,v])=>s+" "+num(100*v/all,1)+"%").join("　")+"　· 按绝对持仓市值分布。":'全部空仓。'} 假设所有合约价格同步下跌 5%，按当前持仓估算权益变化 <b class="${sign(-net)}">${signed(-net*.05)} USDT</b>，未模拟交易或保护单。</div></section>`
}
