"use strict";
const signedVal = v => v == null ? "—" : signed(v, 4);
const options = (values, selected) => values.map(x => `<option ${x===selected?"selected":""}>${x}</option>`).join("");

function toggleOpen(s) {
    const missing = !s.quote || paperBusy || $("paperPair").value !== s.symbol;
    for (const [id, dir] of [
            ["openLong", "long"],
            ["openShort", "short"]
        ]) {
        const button = $(id);
        button.textContent = (s.pos?.dir === dir ? "加" : "模拟开") + (dir === "long" ? "多" : "空");
        button.disabled = missing || !!(s.pos && s.pos.dir !== dir);
    }
    $("paperPair").disabled = paperBusy;
}

function initTrading() {
    $("paperPair").innerHTML = $("symbol").innerHTML;
    $("paperPair").onchange = () => {
        paperSymbol = $("paperPair").value;
        $("limitPrice").value = "";
        toggleOpen(paperData);
        loadPaper()
    };
    $("opAdvice").onclick = () => openLab("team", paperData.symbol);
    $("orderType").onchange = () => {
        $("limitWrap").hidden = $("orderType").value === "market";
        if (!$("limitWrap").hidden) $("limitPrice").value = paperData.quote?.mark || ""
    };

    function submit(action) {
        const limit = $("orderType").value === "limit" ? $("limitPrice").value : null;
        if (limit === "") return toast("请先输入委托价格");
        loadPaper(action, {
            limit
        })
    }
    $("openLong").onclick = () => submit("long");
    $("openShort").onclick = () => submit("short");
    $("pendingList").onclick = e => {
        const btn = e.target.closest("[data-cancel]");
        if (btn) loadPaper("cancel", {
            id: btn.dataset.cancel
        })
    };
    $("posList").onclick = e => {
        const btn = e.target.closest("button");
        if (!btn) return;
        const key = btn.dataset.sym,
            p = paperData.positions[key],
            ver = paperData.version;
        if (!p) return;
        const close = btn.dataset.op === "close";
        if (btn.dataset.op === "news") {
            openLab("news", key, p.time);
            return
        }
        modal(key + (close ? " 模拟减仓 / 平仓" : " 模拟止盈止损"), `<p class="hint">开仓均价 ${short(p.entry)}　标记价 ${p.mark?short(p.mark):"—"}　持仓数量 ${short(p.qty)}</p>` +
            (close ? `<label>平仓比例<select id="reduce">${[25,50,75,100].map(n=>'<option value="'+n+'" '+(n===100?'selected':'')+'>'+n+'%</option>').join("")}</select></label>
   <label>限价（留空按市价平仓）<input type="number" step="any" id="exitLimit" placeholder="市价"></label><p class="hint">限价平仓按触发时的剩余持仓比例计算。</p>` :
                `<label>止损触发价<input id="sl" type="number" step="any" value="${esc(p.stop||'')}" placeholder="留空取消止损"></label>
   <label>止盈触发价<input id="tp" type="number" step="any" value="${esc(p.take||'')}" placeholder="留空取消止盈"></label><p class="hint">仅服务运行期间有效。标记价触及条件后按盘口尝试全平，任一成交会取消另一项。断网、跳价或深度不足时可能无法及时成交。</p>`) +
            '<div class="flex"><button id="actPosition" class="accent">确认模拟操作</button></div>');
        $("actPosition").onclick = () => {
            if (paperData.version !== ver) return $("errorText").textContent = "仓位已变更，请关闭后重试。";
            const opts = close ? {
                pct: $("reduce").value,
                limit: $("exitLimit").value || null
            } : {
                stop: $("sl").value,
                take: $("tp").value
            };
            $("modal").close();
            loadPaper(close ? "close" : "protect", {
                ...opts,
                symbol: key,
                version: ver
            })
        }
    }
}

function updateTrading(s, changed) {
    $("paperPair").value = s.symbol;
    toggleOpen(s);
    $("budgetLine").innerHTML = `<span>可用 <b>${num(s.available)}</b> USDT　挂单占用 ${num(s.reserved)}</span><button class="link" id="aiHelp">助手指令 ↗</button>`;
    $("aiHelp").onclick = commandHelp;
    $("posCount").textContent = Object.keys(s.positions).length + " 个";
    if (changed || !$("posList").childElementCount) {
        $("posList").innerHTML = Object.entries(s.positions).map(([key, p]) => `<div class="posRow">
   <div><b>${esc(key)}</b> <span class="tag ${p.dir==="long"?"pos":"neg"}">${p.dir==="long"?"多":"空"}</span>
    <div class="small">${short(p.qty)} @ ${short(p.entry)}</div></div>
   <div><span class="small">浮动盈亏</span><b id="pnl-${key}"></b></div>
   <div class="small">止盈 ${p.take?short(p.take):"—"}<br>止损 ${p.stop?short(p.stop):"—"}</div>
   <div class="flex"><button class="link" data-op="news" data-sym="${key}">开仓新闻</button><button class="link" data-op="protect" data-sym="${key}">止盈止损</button>
   <button class="outline" data-op="close" data-sym="${key}">平仓</button></div></div>`).join("") || '<p class="padded hint">暂无持仓。选择合约后可按市价或限价创建模拟交易。</p>';
        $("orderCount").textContent = s.orders.length + " 笔";
        $("pendingList").innerHTML = s.orders.map(o => `<div class="posRow"><b>${esc(o.symbol)}</b><span>${paperLabel[o.action]}　${o.action==="close"?o.pct+"%":short(o.stake)+" USDT"}</span><span>限价 ${short(o.limit)}</span><button class="outline" data-cancel="${esc(o.id)}">撤单</button></div>`).join("") || '<p class="hint padded">暂无等待成交的限价单。</p>'
    }
    for (const [key, v] of Object.entries(s.positions)) {
        const el = $("pnl-" + key);
        if (!el) continue;
        el.textContent = signedVal(v.floating);
        el.className = sign(v.floating)
    }
}

function commandHelp() {
    modal("模拟指令示例", '<p class="hint">选一条放入提问框，可自行改写。先预览，再确认。没有任何指令可操作真实账户。</p>' + ["模拟开多 ETH 100 USDT", "模拟开空 SOL 100 USDT 限价 500", "BTC 平仓 50%", "BTC 全部平仓", "撤销 ETH 委托", "多 Agent 操作建议"].map(q => '<button class="example">' + q + '</button>').join(""));
    document.querySelectorAll(".example").forEach(b => b.onclick = () => {
        $("modal").close();
        $("question").value = b.textContent;
        $("question").focus()
    })
}
async function requestCommand(q) {
    if (!paperData) return toast("请先加载模拟账本");
    const epoch = chatEpoch;
    sending = true;
    $("send").disabled = true;
    try {
        const r = await post("command", {
            symbol: paperData.symbol,
            version: paperData.version,
            question: q,
            config
        });
        if (!paperMode || epoch !== chatEpoch) return toast("上下文已变化，请重试");
        showPlan(r.plan, r.mode)
    } catch (e) {
        toast(e.message)
    } finally {
        sending = false;
        $("send").disabled = false
    }
}

function showPlan(plan, origin) {
    modal("确认虚拟操作", `<span class="simTag">${esc(origin)}</span><h3 style="margin:16px 0">${esc(plan.title)}</h3>
 <p class="hint">${plan.mark?"参考标记价 "+short(plan.mark)+" USDT。":""}方案有效至 ${t8(plan.expires)}。执行前重新校验账本和报价，只影响模拟资金。</p>
 <div class="flex"><button id="abort" class="quiet">取消</button><button id="confirmPlan" class="accent">确认模拟执行</button></div>`);
    $("abort").onclick = () => $("modal").close();
    $("confirmPlan").onclick = async () => {
        const btn = $("confirmPlan");
        btn.disabled = true;
        const id = dialogSeq;
        try {
            const r = await post("confirm", {
                token: plan.token, symbol: plan.symbol
            });
            if (id === dialogSeq) $("modal").close();
            paperSeq++;
            paperUpdating = false;
            paperBusy = false;
            paperData = r;
            paperSymbol = r.symbol;
            histories[2] = [];
            chatEpoch++;
            $("question").value = "";
            view(true, true);
            renderPaper(true);
            toast("已提交到模拟账本 · " + r.journal.at(-1).event)
        } catch (e) {
            if (id === dialogSeq) $("errorText").textContent = e.message + " 请重新生成方案。"
        }
    }
}
let labMode = "test",
    labSym = "BTCUSDT",
    labPeriod = "1h",
    labSeq = 0,
    cutoff = null;

function openLab(mode, sym, before = null) {
    window.leaveDesk?.();
    labSeq++;
    labMode = mode;
    $("arenaNav").classList.toggle("active", mode === "arena");
    labSym = sym || "BTCUSDT";
    cutoff = before;
    personal = true;
    paperMode = false;
    notice("");
    $("market").hidden = true;
    document.querySelector(".columns").hidden = true;
    $("labPage").hidden = false;
    status();
    for (const id of ["marketNav", "paperNav", "accountNav", "labNav"]) $(id).classList.toggle("active", id === "labNav" && mode !== "arena");
    $("labPage").innerHTML = `<div class="researchHead"><div class="periods" id="labTabs">
 <button data-lab="test">策略回测</button><button data-lab="discover">自主研究</button><button data-lab="arena">竞技场</button><button data-lab="news">新闻关联</button><button data-lab="team">多 Agent 协作</button><button data-lab="monitor">Agent 监控</button></div>
 <div class="flex"><select class="qaSelect" id="labSymbol" aria-label="研究合约">${$("symbol").innerHTML}</select>
 <select id="labPeriod" class="qaSelect" aria-label="研究周期" ${mode==="news"?"hidden":""}>${options(periods,labPeriod)}</select></div></div>
 <div id="labOptions"></div><div id="results"></div>`;
    $("labSymbol").value = labSym;
    $("labTabs").querySelectorAll("button").forEach(b => {
        b.classList.toggle("active", b.dataset.lab === mode);
        b.onclick = () => openLab(b.dataset.lab, labSym)
    });
    if (mode === "discover" || mode === "monitor") {
        $("labSymbol").parentElement.hidden = true;
        window.scrollTo(0, 0);
        mountResearch(mode);
        return
    }
    $("labSymbol").onchange = () => openLab(mode, $("labSymbol").value);
    $("labPeriod").onchange = () => {
        labPeriod = $("labPeriod").value;
        if (mode === "test" || mode === "arena") return openLab(mode, labSym);
        if (mode === "team" && config) return openLab(mode, labSym);
        runLab()
    };
    if (mode === "test") return mountStudio();
    if (mode === "arena") return mountArena();
    if (mode === "news") $("labOptions").innerHTML = `<div class="box intro"><div><h2>${before?"成交前相关消息":"新闻与价格变化"}</h2><p class="hint">${before?"仅展示 "+timeStr(before)+" UTC+8 之前发布的标题和当时已完成的观测。":"筛选过去 72 小时内涉及该标的或宏观主题的标题。"} 仅表示时间相关，不作因果判断。</p></div><div class="flex"><select id="newsFilter" class="qaSelect"><option value="">全部主题</option><option>标的</option><option>宏观</option></select><button id="refreshLab" class="outline">${before?"查看最新":"刷新"}</button></div></div>`;
    if (mode === "team") $("labOptions").innerHTML = `<div class="box intro"><div><h2>模拟账户联合分析</h2><p class="hint">${esc(stratNames[draftSpec.kind])} ${draftSpec.fast}/${draftSpec.slow} · ${draftSpec.count} 根，${regimeNames[draftSpec.regime||"any"]}。风控读取手动模拟账户。${config?"将调用 "+esc(config.model)+" 补充角色解读，不发送真实账户。":"当前使用本地规则。配置模型后可启用各角色的模型解读。"}</p></div><button id="refreshLab" class="accent">开始协作</button></div>`;
    if (mode !== "test") $("refreshLab").onclick = () => {
        if (before) openLab("news", labSym);
        else runLab()
    };
    if (mode === "team" && config) {
        labSeq++;
        $("results").innerHTML = '<div class="box padded hint">点击「开始协作」运行七个角色。策略、新闻、风控可向模型各发送一次分析请求，其余角色使用规则计算。</div>'
    } else runLab();
    window.scrollTo(0, 0)
}
$("labNav").onclick = () => openLab("test", !$("labPage").hidden ? labSym : paperMode ? paperSymbol : symbol);
async function runLab() {
    const id = ++labSeq;
    const params = {
        symbol: labSym,
        period: labPeriod
    };
    const route = labMode;
    if (route === "news") params.before = cutoff;
    else Object.assign(params, {
        config,
        spec: draftSpec,
        extended: true
    });
    const btn = $("refreshLab") || $("runTest");
    btn.disabled = true;
    $("results").innerHTML = '<section class="box waitBox">' + (route === "team" ? "策略与新闻正在并行取证，等待风控复核…" : "正在读取公开数据…") + '</section>';
    try {
        const data = await post(route, params, route==="team"?e=>{
            if(id===labSeq && e.type==="step")$("results").innerHTML='<section class="box waitBox pulse">'+esc(e.text)+'</section>';
        }:null);
        if (id !== labSeq) return;
        if (route === "news") renderNews(data);
        else if (route === "team") renderTeam(data);

    } catch (e) {
        if (id === labSeq) $("results").innerHTML = '<section class="box waitBox warn">' + esc(e.message) + '</section>'
    } finally {
        btn.disabled = false
    }
}

function renderNews(r) {
    function drawNews() {
        const list = r.items.filter(v => !$("newsFilter").value || v.tag === $("newsFilter").value);
        $("results").innerHTML = `<section class="box"><div class="bar"><h2>${r.symbol}　${list.length} 条相关消息</h2><span class="small">截至 ${timeStr(r.asof)} UTC+8</span></div>
   <p class="hint padded">右侧涨跌幅从发布后的首个完整 5 分钟区间开盘算至第 3 根收盘。未满 15 分钟、数据不足或超出窗口时留空。订阅源缓存 3 分钟。${r.unavailable.length?"暂不可用："+esc(r.unavailable.join("、")):""}</p>
   ${list.map(e=>`<div class="newsRow"><div class="small">${timeStr(e.time).slice(5,16)}<br>${esc(e.source)}</div><div><span class="tag">${e.tag}</span><a href="${esc(e.link)}" target="_blank" rel="noopener noreferrer">${esc(e.title)} ↗</a></div><div class="${sign(e.after)}">${e.after==null?"—":signed(e.after,3)+"%"}<div class="small">后 15 分钟</div></div></div>`).join("")||'<div class="waitBox">该时间窗口内未找到相关标题，不作推断。</div>'}</section>`
    }
    $("newsFilter").onchange = drawNews;
    drawNews()
}

function renderTeam(r) {
    $("results").innerHTML = `<section class="box routeBar"><b>取证</b><span>技术 · 新闻 · 资金</span><i>→</i><b>研究</b><span>策略 · 验证</span><i>→</i><b>风控与复盘</b><small>${r.ms} ms</small></section><section class="roleGrid">${r.agents.map((a,i)=>`<article class="box role"><div class="spark">${ico(["chart","file","activity","layers","candles","lock","wallet"][i])}<h2>${esc(a.name)}</h2></div><p>${esc(a.text)}</p>
 ${a.review?'<p class="hint">模型解读　'+esc(a.review)+'</p>':a.review===""?'<p class="warn">模型不可用，保留本地规则结论。</p>':""}
 <details><summary>工具证据 · ${esc(a.tool)} · ${a.ms??"—"} ms</summary><pre>${esc(JSON.stringify(a.facts,null,2))}</pre></details></article>`).join("")}</section>
 <section class="box intro"><div><h2>${r.plan?"待确认的模拟方案":"暂不操作"}</h2><p class="hint">${esc(r.plan?.title||"未形成可执行的模拟方案，账本保持不变。")}</p></div>
 <div class="flex"><button id="teamNews" class="outline">核对新闻</button>${r.plan?'<button id="teamExec" class="accent">预览模拟操作</button>':'<button id="backPaper" class="accent">模拟账户</button>'}</div></section>
 <p class="hint">完成于 ${timeStr(r.asof)} UTC+8 · 耗时 ${r.ms} ms · ${r.agents.some(a=>a.review)?"模型辅助解读，规则生成模拟方案":"本地规则协作"}。演练阈值为产品预设，仅用于虚拟账户。风险规则优先处理已有仓位，新闻标题不能直接发出指令。</p>`;
    $("teamNews").onclick = () => openLab("news", r.symbol);
    if (r.plan) $("teamExec").onclick = () => showPlan(r.plan, "风控 Agent");
    else $("backPaper").onclick = () => view(true, true)
}
