"use strict";
const regimeNames = {
    any: "全部行情",
    range: "仅震荡",
    trend: "仅趋势",
    adaptive: "趋势用所选策略，震荡切换 RSI"
};
const keyNames = {
    kind: "模板",
    side: "方向",
    symbol: "合约",
    period: "周期",
    regime: "市场",
    ...Object.fromEntries(Object.entries(inputDefs).map(([k, v]) => [k, v[0]]))
};
const paramValue = (k, v) => ({
    kind: stratNames,
    side: sideNames,
    regime: regimeNames
} [k]?.[v] ?? v);

function describeChanges(diff) {
    return Object.entries(diff || {}).map(([k, [a, b]]) => `${keyNames[k]||k} ${paramValue(k,a)} → ${paramValue(k,b)}`).join("，") || "与当前参数一致"
}
let currentStudy = "",
    currentEval = "",
    researchText = "比较 BTC 和 ETH 最近 90 天的策略，1 小时周期，仓位 30%，最大回撤限制 10%，单日亏损上限 4%。",
    monitorTick = 0,
    monitorEvents = [],
    focusRow = null;
const isBusy = s => ["运行中", "排队中", "正在取消"].includes(s);
const finishedColor = s => s === "完成" || s === "重试成功" ? "pos" : s === "失败" ? "neg" : "warn";
const coinSet = () => Array.from($("symbol").options).map(o => o.value);

async function refreshReportQuota() {
    const hint = $("studyQuota");
    if (!hint) return;
    try {
        const usage = await post("workspace", {symbol: labSym});
        hint.textContent = reportQuotaText(usage);
    } catch {
        hint.textContent = "暂时无法读取研报额度。";
    }
}

function mountResearch(mode) {
    $("labOptions").innerHTML = mode === "discover" ? `<section class="box proposal">
 <div class="row"><h2>${ico("spark")} 自主研究</h2><span class="simTag">${config?"模型辅助规划":"本地规则规划"}</span></div>
 <div class="composeResearch"><textarea id="researchText" rows="2" maxlength="500" aria-label="研究目标">${esc(researchText)}</textarea>
 <button class="accent" id="planStudy">预览研究计划 ↗</button></div>
 <div class="row presetRow"><div class="flex"><span class="hint">试试</span><button class="link" id="rangeIdea">震荡行情</button><button class="link" id="switchIdea">动态切换</button><button class="link" id="scanIdea">扫描六个合约</button></div>
 <span class="hint"><span id="studyQuota"></span>${config?"预览会将研究文字和参数发送给所选模型。":"先筛选，再验证。仅生成报告。"}</span></div><div id="planArea"></div></section>` :
        `<section class="box proposal"><div class="row"><div><h2>${ico("activity")} Agent 监控</h2><p class="hint">最近 250 条运行记录 · 每 2 秒刷新 · 无请求正文或密钥</p></div>
 <div class="flex"><button class="outline" id="comparePrompts">提示词 A/B</button><button class="accent" id="runEval">运行本地评测</button></div></div>
 <div id="traceSummary" class="stOos"></div><details><summary>Token 费用估算</summary>
 <div class="flex costInputs"><label>每百万输入 Token 单价<input id="costInput" type="number" step="any" min="0" placeholder="未设置"></label><label>每百万输出 Token 单价<input id="costOutput" type="number" step="any" min="0" placeholder="未设置"></label><span id="costNote"></span></div><p class="hint">使用填写的统一单价和服务返回的实际用量估算，单位与输入一致。未报告用量的调用不计入估算。</p></details></section>`;
    $("results").innerHTML = `<div class="experimentLayout"><div class="experimentBody"><div id="activeStudy"></div>${mode==="monitor"?`<section class="box"><div class="bar"><h2>工具调用轨迹</h2><select class="qaSelect" id="traceFilter"><option value="">全部状态</option><option>运行中</option><option>失败</option><option>降级</option><option>完成</option></select></div><div id="traceLog"></div></section>`:""}</div>
 <div class="box historyView"><div class="bar"><h2>${mode==="monitor"?"评测记录":"实验记录"}</h2><span class="small">${cloudDemo?"当前会话":"本机"}</span></div><div id="runHistory"></div></div></div>`;
    if (mode === "discover") {
        refreshReportQuota();
        const text = $("researchText");
        const change = () => {
            researchText = text.value;
            $("planArea").replaceChildren()
        };
        text.oninput = change;
        for (const [id, input] of Object.entries({
                rangeIdea: "研究 BTC 和 ETH 最近 60 天的震荡行情，1 小时周期，仓位 25%，止损 2%，最大回撤 8%。",
                switchIdea: "SOL 15分钟 最近 30 天，多空双向，按趋势和震荡自动切换，仓位 20%，止损 2%。",
                scanIdea: "全市场扫描，最近 30 天，1 小时，多空双向，仓位 20%，最大回撤 10%。"
            })) {
            $(id).onclick = () => {
                text.value = input;
                change();
                text.focus()
            }
        }
        $("planStudy").onclick = previewResearch
    } else {
        $("runEval").onclick = () => startStudy({
            kind: "eval"
        });
        $("comparePrompts").onclick = () => {
            if (!config) return toast("请先在模型设置中测试并应用模型。");
            modal("运行提示词 A/B 评测", `<p>用 4 条固定合成指令对比基础提示词和带有否定、改写规则的提示词。评测模型直接输出，不做本地修正。</p><p class="hint">最多向已选模型发送 8 次请求，可能产生费用。不发送你的研究文本、账户或成交。</p><div class="flex"><button class="accent" id="confirmEval">确认并开始</button></div>`);
            $("confirmEval").onclick = () => {
                $("modal").close();
                startStudy({
                    kind: "eval",
                    config,
                    compare: true
                })
            }
        };
        $("traceFilter").onchange = () => drawTrace(monitorEvents);
        $("costInput").oninput = $("costOutput").oninput = () => drawTrace(monitorEvents)
    }
    focusRow = null;
    pollStudy(true)
}
async function previewResearch() {
    const page = labSeq,
        btn = $("planStudy"),
        q = researchText;
    btn.disabled = true;
    $("planArea").innerHTML = '<p class="hint">正在解析合约和约束…</p>';
    try {
        const info = await post("plan", {
            text: q,
            spec: {
                ...draftSpec,
                period: labPeriod,
                symbol: labSym
            },
            symbols: [labSym],
            config
        });
        if (page !== labSeq || q !== researchText) return;
        const p = info.spec;
        const pick = (name, k, v, on) => `<label><input type="checkbox" name="${name}" value="${k}" ${on?"checked":""}>${esc(v)}</label>`;
        $("planArea").innerHTML = `<div class="planDetails"><div class="row"><h3>核对计划</h3><span class="hint">${esc(info.mode)} · 未指定的参数沿用回测页</span></div>
 <div class="checkRow"><b>研究合约</b>${coinSet().map(k=>pick("pair",k,k.slice(0,-4),info.symbols.includes(k))).join("")}</div>
 <div class="checkRow"><b>候选模板</b>${Object.entries(stratNames).map(([k,v])=>pick("template",k,v,info.kinds.includes(k))).join("")}</div>
 <div class="stOos">${metric("历史窗口",p.period+" × "+p.count)}${metric("方向 / 仓位",sideNames[p.side]+" · "+p.size+"%")}${metric("止损 / 止盈",p.stop+"% / "+p.take+"%")}${metric("日亏 / 回撤",p.dayLoss+"% / "+p.maxDD+"%")}${metric("费率 / 滑点",p.fee+" / "+p.slip+" bp")}</div>
 <p class="hint">${regimeNames[p.regime]} · 窗口 ${p.fast}/${p.slow} · 前 70% 初筛，训练期前两名调整窗口，每个合约仅验证一个候选。验证不通过也会记录。训练按相对等仓位持有的超额收益减半倍回撤筛选，验证须同时超过现金与等仓位持有。${esc(info.warnings.join(""))}</p>
 <div class="row"><label class="hint"><input type="checkbox" id="withNews"> 附近期新闻，仅作背景，不参与历史选参</label><button class="accent" id="startStudy">运行研究</button></div></div>`;
        $("startStudy").onclick = () => {
            const select = n => Array.from($("planArea").querySelectorAll('input[name="' + n + '"]:checked'), x => x.value);
            startStudy({
                kind: "experiment",
                plan: {
                    symbols: select("pair"),
                    kinds: select("template"),
                    spec: p,
                    news: $("withNews").checked
                }
            })
        }
    } catch (e) {
        if (page === labSeq) $("planArea").innerHTML = `<p class="warn">${esc(e.message)}</p>`
    } finally {
        btn.disabled = false
    }
}
async function startStudy(body) {
    const page = labSeq;
    const btn = body.kind === "experiment" ? $("startStudy") : $("runEval");
    if (btn) btn.disabled = true;
    try {
        const result = await post("study", body);
        if (result.kind === "experiment") currentStudy = result.id;
        else currentEval = result.id;
        if (page === labSeq) {
            if ($("planArea")) $("planArea").replaceChildren();
            await pollStudy(true)
        }
    } catch (e) {
        toast(e.message)
    } finally {
        if (btn) btn.disabled = false;
        if (page === labSeq && body.kind === "experiment") refreshReportQuota()
    }
}


async function pollStudy(force = false) {
    const page = labSeq,
        turn = ++monitorTick,
        monitor = labMode === "monitor";
    try {
        const res = await post("monitor", {});
        if (page !== labSeq || turn !== monitorTick) return;
        const runs = res.runs.filter(j => j.kind === (monitor ? "eval" : "experiment"));
        const selected = monitor ? currentEval : currentStudy;
        const item = runs.find(j => j.id === selected) || runs[0];
        if (monitor) {
            monitorEvents = res.events;
            drawTrace(res.events)
        }
        const hist = runs.map(j => `<button data-job="${j.id}" class="${item?.id===j.id?"picked":""}"><span class="row"><b>${monitor?"指令评测":j.plan.symbols.map(x=>x.slice(0,-4)).join(" · ")}</b><small class="${finishedColor(j.status)}">${esc(j.status)}</small></span><span class="small">${timeStr(j.started).slice(5,16)}　${monitor?"":j.plan.spec.period+" / "+j.plan.spec.count+" 根"}</span></button>`).join("") || '<p class="stExplain">暂无记录，首次运行后自动保存。</p>';
        if ($("runHistory").innerHTML !== hist) $("runHistory").innerHTML = hist;
        $("runHistory").onclick = e => {
            const id = e.target.closest("[data-job]")?.dataset.job;
            if (!id) return;
            if (monitor) currentEval = id;
            else currentStudy = id;
            pollStudy(true)
        };
        if (!item) {
            if (!monitor) $("activeStudy").innerHTML = `<section class="box welcomeStudy"><h2>一次研究如何完成</h2>
 ${[["规划","选择合约、方向和风险上限，确认后才开始计算。"],["初筛与迭代","先在前 70% 行情比较候选，再调整排名靠前的窗口。"],["独立验证","锁定候选，在最后 30% 的行情复测并提高费用与滑点。"],["复核","查看未通过的原因，导出报告或将通过项载入策略回测。"]].map(([t,d],i)=>`<div><b>0${i+1}</b><span><h3>${t}</h3><p class="hint">${d}</p></span></div>`).join("")}</section>`;
            return
        }
        if (!force && focusRow === item.id + item.updated && !isBusy(item.status)) return;
        const task = await post("task", {
            id: item.id
        });
        if (page !== labSeq || turn !== monitorTick) return;
        focusRow = item.id + task.updated;
        drawTask(task)
    } catch (e) {
        if (page === labSeq && $("activeStudy")) $("activeStudy").innerHTML = busyNote(e.message)
    }
}
setInterval(() => {
    if (!document.hidden && !$("labPage").hidden && ["discover", "monitor"].includes(labMode) && $("activeStudy")) pollStudy()
}, 2000);

function drawTask(task) {
    const busy = isBusy(task.status),
        evaluation = task.kind === "eval";
    const spec = task.plan?.spec,
        elapsed = (task.finished || Date.now()) - task.started;
    const title = evaluation ? "指令理解评测" : task.plan.symbols.map(x => x.slice(0, -4)).join(" / ") + "　" + spec.period + " · " + spec.count + " 根";
    const flow = task.steps.slice().reverse().map(t => `<div class="traceStep"><span class="${finishedColor(t.state)}">${esc(t.state)}</span><b>${esc(t.title)}</b><small>${esc(t.tool)}</small><small>${t.state==="运行中"?Math.max(0,Date.now()-t.start):t.ms} ms</small></div>`).join("");
    const rows = task.results.map((r, i) => {
        if (!r.spec) return `<section class="box proposal"><b>${esc(r.symbol)}</b><p class="warn">${esc(r.reasons.join(" · "))}</p></section>`;
        const v = r.validation,
            t = r.rank[0],
            p = r.spec;
        return `<section class="box expResult">
 <div class="stTitle"><div><div class="small">${r.symbol} · 最近环境为${r.regime==="trend"?"趋势":"震荡"} · 趋势占比 ${r.trendRatio}%</div>
 <h2>${stratNames[p.kind]} <span class="minor">${p.fast}/${p.slow} · ${sideNames[p.side]}</span></h2></div>
 <span class="verdict ${r.eligible?"pos":"warn"}">${r.eligible?"通过验证":"未通过"}</span></div>
 <div class="testStats">${metric("训练净收益",pctText(t.net),sign(t.net))}${metric("验证净收益",pctText(v.net),sign(v.net))}${metric("等仓位基准",pctText(v.matched),sign(v.matched))}${metric("压力净收益",pctText(r.stress.net),sign(r.stress.net))}${metric("验证回撤",num(v.draw)+"%","neg")}</div>
 <div class="stExplain"><p class="${r.eligible?"pos":"warn"}">${esc(r.reasons.join(" · ")||"通过本次模拟研究条件。可载入当前行情复核，不自动交易。")}</p>
 <p>训练段相对等仓位持有 ${pctText(t.net-t.matched)}，扣除半倍回撤后评分 ${num(t.score,2)}。验证段从 ${timeStr(v.start)} 开始，共 ${v.total} 次往返。压力情景使用单边手续费 ${r.stress.fee} bp、滑点 ${r.stress.slip} bp。</p>
 ${r.news?`<p>新闻附注　${r.news.unavailable?"暂时不可用":esc(r.news.count+" 条 · "+r.news.titles.join(" ｜ "))}</p>`:""}</div>
 <details class="expFold"><summary>候选比较 · ${r.rank.length} 组</summary>
 <div class="tableWrap"><table><thead><tr><th>轮次</th><th>策略与窗口</th><th>训练收益</th><th>回撤</th><th>往返</th><th>判断</th></tr></thead><tbody>
 ${r.rank.map(x=>`<tr><td>${x.phase===1?"初筛":"调整"}</td><td>${stratNames[x.kind]} ${x.fast}/${x.slow}</td><td class="${sign(x.net)}">${pctText(x.net)}</td><td>${num(x.draw)}%</td><td>${x.total}</td><td>${esc(x.note)}</td></tr>`).join("")}</tbody></table></div></details>
 ${!busy&&task.status==="完成"?`<div class="stBottom"><span class="hint">研究结果仅供模拟复核。</span><button class="outline" data-discuss="${i}">多空评审</button>${r.eligible?`<button class="accent" data-promote="${i}">载入策略回测 ↗</button>`:""}</div>`:""}</section>`
    }).join("");
    $("activeStudy").innerHTML = `<section class="box"><div class="stTitle"><div><div class="small">${timeStr(task.started)} UTC+8 · ${num(Math.max(0,elapsed)/1000,1)} s</div><h2>${esc(title)}</h2></div><div class="flex"><b class="${finishedColor(task.status)}">${esc(task.status)}</b>
 ${busy?'<button class="outline" id="stopStudy">取消任务</button>':(!evaluation?'<button id="exportPdf" class="accent">PDF 研报</button>':'')+'<button id="exportStudy" class="outline">导出报告</button><button class="link" id="exportData">JSON</button>'}</div></div>
 <div class="stExplain">${esc(task.message)}${evaluation?"":`<p>${regimeNames[spec.regime]} · 仓位 ${spec.size}% · 回撤上限 ${spec.maxDD}% · 单日亏损 ${spec.dayLoss}% · 单边手续费 ${spec.fee} bp · 滑点 ${spec.slip} bp</p>`}</div>
 <details class="expFold" ${busy?"open":""}><summary>执行过程 · ${task.steps.length} 步</summary><div class="traceSteps">${flow}</div></details></section>
 ${evaluation?drawEvaluation(task.evaluation):performanceMatrix(task.results)+rows}`;
    if ($("stopStudy")) $("stopStudy").onclick = async () => {
        try {
            await post("task", {
                id: task.id,
                cancel: true
            });
            pollStudy(true)
        } catch (e) {
            toast(e.message)
        }
    };
    if ($("exportStudy")) {
        if($("exportPdf"))$("exportPdf").onclick=()=>window.WS.report(task);
        $("exportData").onclick = () => download("QuantAgent-" + task.id.slice(0, 8) + ".json", JSON.stringify(task, null, 2), "application/json");
        $("exportStudy").onclick = () => download("QuantAgent-" + task.id.slice(0, 8) + ".md", studyMarkdown(task), "text/markdown")
    }
    document.querySelectorAll("[data-discuss]").forEach(btn => btn.onclick = () => {
        draftSpec={...task.results[+btn.dataset.discuss].spec};
        labPeriod=draftSpec.period;
        labSym=draftSpec.symbol;
        openDesk("debate")
    });
    document.querySelectorAll("[data-promote]").forEach(btn => btn.onclick = () => {
        const r = task.results[+btn.dataset.promote];
        if (!r.eligible) return;
        draftSpec = {
            ...r.spec
        };
        labPeriod = r.spec.period;
        ideaText = "";
        draftNote = "已从研究记录载入参数，正在以最新行情复核。";
        openLab("test", r.symbol)
    })
}


function concise(obj) {
    return obj ? Object.entries(obj).map(([k, v]) => (keyNames[k] || k) + " " + paramValue(k, v)).join("，") || "保持不变" : "拒绝生成"
}

function performanceMatrix(results) {
    const items = results.filter(r => r.validation);
    if (items.length < 2) return "";
    const high = Math.max(.01, ...items.flatMap(r => [r.rank[0], r.validation, r.stress]).map(v => Math.abs(v.net)));
    const bar = n => `<div class="resultBar"><div><i style="left:${n<0?50+n*48/high:50}%;width:${Math.abs(n)*48/high}%;background:var(--${n<0?"rose":"mint"})"></i></div><b class="${sign(n)}">${pctText(n)}</b></div>`;
    return `<section class="box"><div class="bar"><h2>分段收益对照</h2><span class="small">净收益率 · %</span></div><div class="tableWrap"><table class="studyMatrix"><thead><tr><th>合约</th><th>训练期</th><th>验证期</th><th>成本压力</th><th>判定</th></tr></thead><tbody>${items.map(r=>`<tr><td>${r.symbol.slice(0,-4)}</td><td>${bar(r.rank[0].net)}</td><td>${bar(r.validation.net)}</td><td>${bar(r.stress.net)}</td><td class="${r.eligible?"pos":"warn"}">${r.eligible?"通过":"未通过"}</td></tr>`).join("")}</tbody></table></div></section>`
}

function drawEvaluation(items) {
    const heading = ["local", "A", "B"].map(k => {
        const list = items.filter(e => e.method === k);
        if (!list.length) return "";
        const count = list.filter(e => e.match).length;
        return metric((k === "local" ? "本地规则" : "Prompt " + k) + " · " + count + "/" + list.length, hitText(100 * count / list.length), count === list.length ? "pos" : "warn")
    }).join("");
    return `<section class="box"><div class="testStats">${heading}</div><div class="tableWrap"><table>
 <thead><tr><th>方式</th><th>测试指令</th><th>预期</th><th>实际</th><th>判定</th></tr></thead><tbody>${items.map(e=>`<tr><td>${e.method==="local"?"本地":e.method}</td><td>${esc(e.question)}</td><td>${esc(concise(e.wanted))}</td><td>${e.unavailable?"不可用":e.invalid?"无效输出":esc(concise(e.actual))}</td><td class="${e.match?"pos":"neg"}">${e.match?"通过":"未通过"}</td></tr>`).join("")}</tbody></table></div>
 <p class="stExplain">核对完整参数，额外修改也视为未通过。A 为基础字段说明，B 增加否定、改写与排除条件。模型对比只使用本地评测中的四道相同题目。</p></section>`
}

function drawTrace(events) {
    const done = events.filter(e => e.state !== "运行中" && e.tool !== "LLM");
    const model = events.filter(e => e.tool === "LLM"),
        reported = model.filter(e => e.input != null && e.output != null);
    const input = reported.reduce((n, x) => n + x.input, 0),
        output = reported.reduce((n, x) => n + x.output, 0);
    const delays = done.map(x => x.duration).sort((a, b) => a - b);
    $("traceSummary").innerHTML = metric("已结束工具调用", done.length) + metric("无降级成功率", done.length ? hitText(100 * done.filter(e => e.state === "完成").length / done.length) : "—") + metric("P95 耗时", delays.length ? delays[Math.ceil(delays.length * .95) - 1] + " ms" : "—") + metric("模型调用", model.length) + metric("已报告 Token", reported.length ? short(input + output) : "—");
    const ci = $("costInput").value,
        co = $("costOutput").value;
    $("costNote").textContent = reported.length + " / " + model.length + " 次提供用量。" + (reported.length && ci && co && +ci >= 0 && +co >= 0 ? "估算费用 " + num((input * ci + output * co) / 1e6, 6) : "未估算费用");
    const filter = $("traceFilter").value;
    const list = events.filter(e => !filter || e.state === filter);
    const html = `<table><thead><tr><th>时间</th><th>任务</th><th>工具</th><th>状态</th><th>耗时</th><th>输入 / 输出</th><th>调用组</th></tr></thead><tbody>${list.map(e=>`<tr><td>${t8(e.started)}</td><td>${esc(e.title)} ${esc(e.version)}</td><td>${esc(e.tool)}</td><td class="${finishedColor(e.state)}">${esc(e.state)}</td><td>${e.state==="运行中"?Math.max(0,Date.now()-e.started):e.duration} ms</td><td>${e.input??"—"} / ${e.output??"—"}</td><td>${esc(e.run.slice(0,8))}</td></tr>`).join("")||'<tr><td colspan="7">暂无对应调用。可先运行本地评测。</td></tr>'}</tbody></table>`;
    if ($("traceLog").innerHTML !== html) $("traceLog").innerHTML = html;
    $("traceLog").className = "tableWrap"
}

function studyMarkdown(t) {
    const lines = ["# QuantAgent · " + (t.kind === "eval" ? "指令理解评测" : "策略研究报告"), "", timeStr(t.started) + " UTC+8　" + t.status, "", t.message, ""];
    if (t.plan) lines.push("## 策略约束", "", concise(t.plan.spec), "", "按时间顺序划分训练和验证区间，前 70% 选参，每个合约仅验证一个候选。验证期独立空仓开始。训练按相对等仓位持有的收益减去半倍回撤评分，即使绝对收益为负也可能通过训练筛选。验证期须同时跑赢等仓位持有和现金，压力测试须为正。收益已扣除费用与滑点，未计资金费和强平。历史表现不代表未来。", "");
    for (const r of t.results) {
        lines.push("## " + r.symbol, "", r.reasons.join("、") || "通过研究条件，仅供模拟复核。", "");
        if (!r.spec) continue;
        lines.push(concise(r.spec), "", "|样本|净收益|最大回撤|往返|等仓位持有|全仓持有|现金|", "|---|---|---|---|---|---|---|");
        for (const [k, v] of [
                ["训练", r.rank[0]],
                ["验证", r.validation],
                ["压力", r.stress],
                ["完整区间", r.full]
            ]) lines.push("|" + [k, pctText(v.net), num(v.draw) + "%", v.total, pctText(v.matched), pctText(v.baseline), "0%"].join("|") + "|");
        lines.push("", "验证窗口为 " + timeStr(r.validation.start) + " 至 " + timeStr(r.validation.end) + "。压力情景手续费 " + r.stress.fee + " bp，滑点 " + r.stress.slip + " bp。", "", "### 候选记录", "");
        for (const x of r.rank) lines.push("- " + stratNames[x.kind] + " " + x.fast + "/" + x.slow + "，训练净收益 " + pctText(x.net) + "，" + x.note);
        lines.push("")
    }
    for (const e of t.evaluation) lines.push("- " + e.method + "　" + e.question + "　" + (e.match ? "通过" : "未通过") + "　" + (e.unavailable ? "不可用" : e.invalid ? "无效输出" : concise(e.actual)));
    lines.push("", "## 执行记录", "", ...t.steps.map(x => "- " + x.title + "　" + x.state + "　" + x.ms + " ms"));
    return lines.join("\n")
}
