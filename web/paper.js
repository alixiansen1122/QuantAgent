"use strict";
let paperBusy = false,
    paperSeq = 0,
    paperSymbol = "",
    paperUpdating = false;
const paperLabel = {
    long: "模拟开多",
    short: "模拟开空",
    close: "模拟平仓"
};
const paperNum = (v, d = 2) => v == null ? "—" : num(v, d);
$("paperNav").onclick = () => view(true, true);

function paperWelcome() {
    if (!paperData) return '<p class="hint">正在读取模拟账本和市场盘口…</p>';
    const s = paperData.stats,
        p = Object.keys(paperData.positions).length;
    return '<div class="summaryhead">模拟资金复盘<span>' + calculation + '</span></div>' +
        insight("wallet", "当前权益", paperData.equity == null ? "暂时没有有效标记价。" : '模拟权益 <em>' + num(paperData.equity) + '</em> USDT，较初始资金变化 <em class="' + sign(paperData.equity - paperData.initial) + '">' + signed(paperData.equity - paperData.initial) + '</em> USDT。') +
        insight("activity", "持仓变化", p ? '按市场标记价计算，' + p + ' 个模拟仓位浮动盈亏合计 <em>' + paperNum(paperData.floating, 4) + '</em> USDT。平仓后损益计入余额。' : '当前未持仓，模拟权益与余额相同。') +
        insight("layers", "费用与回落", s.count + ' 笔虚拟成交，手续费 <em>' + num(s.fees.USDT || 0, 4) + '</em> USDT，成交后余额的最大回落为 ' + num(s.draw, 4) + ' USDT。') +
        '<details><summary>模拟规则与局限</summary><p class="hint">起始资金 10,000 USDT。历史演示按 15 分钟收盘价回放。手动操作按成交时的买一或卖一价格，逐笔收取 0.05% 假设费用。每个合约允许一个方向的仓位，不加杠杆，不模拟资金费、强平、延迟和深度滑点。模拟记录仅供演练，不能作为真实业绩。</p></details>'
}

function paperSkeleton() {
    $("paperPage").innerHTML = `
 <section class="box paperTop">
 <div class="bar"><h2>模拟账户 <span class="simTag">虚拟资金</span></h2><div class="flex"><button class="link" id="replay">重新回放</button><button class="link" id="resetPaper">重置</button><button class="link" id="savePaper">导出 CSV</button></div></div>
 <div id="paperStats" class="reviewStats"></div>
 <div class="padded"><div class="row"><h3>成交后余额 <span class="minor">USDT</span></h3><span class="hint" id="paperFees"></span></div><div id="paperGraph"></div></div>
 <div class="compareFee"><div class="row"><b>手续费对比</b><div class="periods" id="feeCases"></div></div><p class="hint" id="feeOutput"></p></div>
 </section>
 <section class="box">
 <div class="bar"><div class="flex"><h2>模拟交易</h2><select class="qaSelect" id="paperPair" aria-label="模拟合约"></select></div><span id="tickInfo" class="small"></span></div>
 <div id="book" class="reviewStats"></div>
 <div id="paperForm" class="orderForm"><label>类型<select class="qaSelect" id="orderType"><option value="market">市价</option><option value="limit">限价</option></select></label>
<label>名义金额 (USDT)<input id="stake" type="number" min="10" step="10" value="1000"></label>
<label id="limitWrap" hidden>委托价格<input id="limitPrice" type="number" min="0" step="any"></label>
<button id="openLong" class="accent">模拟开多</button><button id="openShort" class="outline neg">模拟开空</button></div>
<div id="budgetLine" class="padded row"></div>
 <div class="hint padded">模拟费率 0.05% / 次。买入取卖一，卖出取买一。仅写入本地模拟账本，不向交易所发单。</div>
 </section>
 <section class="box"><div class="bar"><h2>模拟持仓 <span class="minor" id="posCount"></span></h2><button id="opAdvice" class="link">多 Agent 操作建议 ↗</button></div><div id="posList"></div></section>
 <section class="box" id="openOrders"><div class="bar"><h2>当前委托 <span id="orderCount" class="minor"></span></h2><span class="hint">仅服务运行时监控</span><button class="link" id="showEvents">操作记录</button></div><div id="pendingList"></div></section>
 <section class="box"><div class="bar"><h2>模拟成交 <span class="minor" id="paperCount"></span></h2><span class="hint">点击成交查看依据</span></div>
 <div class="tableWrap"><table><thead><tr><th>时间 UTC+8</th><th>合约</th><th>操作</th><th>成交价</th><th>数量</th><th>手续费</th><th>已实现盈亏</th><th>来源</th></tr></thead><tbody id="fills"></tbody></table></div></section>`;
    initTrading();
    $("showEvents").onclick = () => {
        const events = paperData.journal.slice().reverse();
        modal("模拟账户操作记录", '<p class="hint">最近 120 次模拟操作，时间为本地入账时间（UTC+8）。回放成交时间见成交明细。</p>' + events.map(e => '<section style="padding:12px 0;border-bottom:1px solid #283444"><span class="hint">' + timeStr(e.time) + '</span>　' + esc(e.symbol) + '　<strong>' + esc(e.event) + '</strong><div class="hint">' + esc(e.detail) + '</div></section>').join('') + (events.length ? '' : '<p>升级后的模拟操作会在此显示。</p>'))
    };
    $("replay").onclick = () => confirmPaper("replay");
    $("resetPaper").onclick = () => confirmPaper("reset");
    $("savePaper").onclick = () => {
        const lines = ["type,symbol,time_UTC+8,side,price,qty,commission,realizedPnl,wallet,source"];
        for (let r of paperData.rows) lines.push(["PAPER", r.symbol, timeStr(r.time), r.side, r.price, r.qty, r.commission, r.realizedPnl, r.wallet, r.evidence.source].join(","));
        download("QuantAgent-PAPER-" + paperData.asof + ".csv", lines.join("\r\n"), "text/csv")
    };
    $("fills").onclick = e => {
        const i = e.target.closest("tr")?.dataset.idx;
        if (i == null) return;
        const r = paperData.rows[+i],
            ev = r.evidence;
        modal("模拟成交依据", '<p class="hint">' + esc(timeStr(r.time)) + ' UTC+8　' + esc(r.symbol) + '　' + paperLabel[r.action] + '</p><h3>' + esc(ev.source) + '</h3><p>' + (ev.close ? '该根 K 线区间为 ' + timeStr(ev.openTime) + ' 至 ' + timeStr(ev.closeTime) + '，取收盘价 ' + short(ev.close) + '。' : '买一 ' + short(ev.bid) + '，卖一 ' + short(ev.ask) + '。本笔按' + (r.side === "BUY" ? "卖一" : "买一") + '成交。') + '</p><p>成交价 ' + short(r.price) + ' × 数量 ' + short(r.qty) + ' × 0.05% = ' + short(r.commission) + ' USDT 手续费。</p><p class="hint">虚拟成交，不代表真实账户交易。</p><button id="fillNews" class="outline">查看成交前新闻</button>');
        $("fillNews").onclick = () => {
            $("modal").close();
            openLab("news", r.symbol, r.time)
        }
    };
}

function confirmPaper(type) {
    modal(type === "reset" ? "重置模拟账户" : "重新回放行情", '<p>将替换当前模拟仓位和成交记录。' + (type === "reset" ? '重置为空仓，余额 10,000 USDT。' : '读取 BTCUSDT 最近的 15 分钟已收盘 K 线，按固定时点生成 5 笔虚拟成交。') + '</p><p class="hint">不会修改个人实盘数据。</p><div class="flex"><button class="outline" id="cancelReset">取消</button><button class="accent" id="yesReset">确认替换</button></div>');
    $("cancelReset").onclick = () => $("modal").close();
    $("yesReset").onclick = () => {
        $("modal").close();
        loadPaper(type)
    }
}

function renderPaper(changed) {
    const s = paperData,
        p = s.pos,
        q = s.quote;
    if (!$("paperStats")) {
        paperSkeleton();
        changed = true
    }
    $("paperStats").innerHTML = metric("模拟权益 (USDT)", paperNum(s.equity), s.equity == null ? "" : sign(s.equity - s.initial)) + metric("账户余额", num(s.wallet)) + metric("浮动盈亏", s.floating == null ? "—" : signed(s.floating, 4), sign(s.floating)) + metric("累计扣费后损益", signed(s.stats.net, 4), sign(s.stats.net));
    $("tickInfo").textContent = q ? t8(q.time) + " UTC+8 · 约每秒更新" : "报价无效 · 暂停成交";
    $("book").innerHTML = metric("合约", s.symbol) + metric("买一", q ? short(q.bid) : "—", "pos") + metric("卖一", q ? short(q.ask) : "—", "neg") + metric("标记价", q ? short(q.mark) : "—");
    if (changed) {
        $("paperFees").textContent = "累计手续费 " + num(s.stats.fees.USDT || 0, 4);

        function feePreview(bps) {
            if (!s.scenarios) return;
            const scenario = s.scenarios.find(v => v.bps === bps),
                diff = Number(scenario.net) - Number(s.stats.net);
            $("feeCases").innerHTML = s.scenarios.map(v => '<button data-fee="' + v.bps + '" class="' + (bps === v.bps ? "active" : "") + '">' + (v.bps / 100).toFixed(2) + '%</button>').join("");
            $("feeOutput").innerHTML = '同一组成交，手续费 ' + num(scenario.cost, 4) + '，扣费后损益 <b class="' + sign(scenario.net) + '">' + signed(scenario.net, 4) + '</b> USDT。与原账本相差 ' + signed(diff, 4) + ' USDT，仅预览。'
        }
        $("feeCases").onclick = e => {
            if (e.target.hasAttribute("data-fee")) feePreview(Number(e.target.dataset.fee))
        };
        feePreview(5);
        const ar = [+s.initial, ...s.rows.map(r => +r.wallet)],
            min = Math.min(...ar),
            max = Math.max(...ar),
            den = max - min || 1;
        const pts = ar.map((v, i) => [5 + i * 790 / (ar.length - 1 || 1), 95 - 79 * (v - min) / den]);
        $("paperGraph").innerHTML = `<svg viewBox="0 0 800 112" preserveAspectRatio="none"><path stroke="#23303f" stroke-dasharray="5 4" d="M0 16H800 M0 55H800 M0 95H800"/><polyline fill="none" stroke="#52e1b3" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.map(x=>x.join(",")).join(" ")}"/>${pts.length<50?pts.map(([x,y],i)=>'<circle r="3.5" cx="'+x+'" cy="'+y+'" fill="#52e1b3"><title>'+num(ar[i],4)+' USDT</title></circle>').join(""):""}</svg><div class="row hint"><span>初始 ${num(s.initial)}</span><span>最低 ${num(min)}　最高 ${num(max)}</span></div>`;
        $("paperCount").textContent = s.rows.length + " 笔";
        $("fills").innerHTML = s.rows.map((r, i) => `<tr data-idx="${i}"><td>${timeStr(r.time).slice(5)}</td><td>${esc(r.symbol)}</td><td class="${r.side==="BUY"?"pos":"neg"}"><button>${paperLabel[r.action]}</button></td><td>${short(r.price)}</td><td>${short(r.qty)}</td><td>${num(r.commission,4)}</td><td class="${sign(r.realizedPnl)}">${signed(r.realizedPnl,4)}</td><td>${esc(r.reason || (r.evidence.close?"K 线回放":"实时盘口"))}</td></tr>`).reverse().join("") || '<tr><td colspan="8">还没有模拟成交。</td></tr>';
    }
    updateTrading(s, changed);
    status();
    renderChat(false)
}
async function loadPaper(action = "view", opts = {}) {
    if (!paperMode || paperBusy) return;
    if (paperUpdating && action === "view" && paperSymbol === paperData?.symbol) return;
    const id = ++paperSeq;
    paperBusy = action !== "view";
    paperUpdating = true;
    if (!paperData) $("paperPage").innerHTML = '<section class="box empty">正在获取真实盘口及历史 K 线…</section>';
    if (paperBusy) $("paperPage").querySelectorAll("button").forEach(b => b.disabled = true);
    try {
        const data = await post("paper", {
            action,
            version: paperData?.version,
            symbol: paperSymbol || "BTCUSDT",
            stake: $("stake")?.value,
            ...opts
        });
        if (id !== paperSeq) return;
        const changed = paperData?.version !== data.version || paperData?.symbol !== data.symbol;
        if (changed) {
            histories[2] = [];
            chatEpoch++
        }
        paperData = data;
        paperSymbol = data.symbol;
        paperBusy = false;
        if (paperMode) {
            notice(data.quote ? "" : "当前缺少新鲜报价，已暂停交易。保留原模拟账本。");
            renderPaper(changed)
        }
        if (action !== "view") toast(["reset", "replay"].includes(action) ? "账本已更新" : (data.journal.at(-1)?.event || "操作完成") + " · " + (data.journal.at(-1)?.detail || ""))
    } catch (e) {
        if (id !== paperSeq) return;
        if (paperData && action === "view") paperData.quote = null;
        if (paperMode) {
            notice(e.message);
            if (!paperData) $("paperPage").innerHTML = '<section class="box empty">未能加载模拟账户，稍后自动重试。</section>';
            else if (action === "view") {
                paperData.floating = paperData.equity = null;
                renderPaper(false)
            } else toast(e.message)
        }
    } finally {
        if (id === paperSeq) {
            paperBusy = false;
            paperUpdating = false;
            $("paperPage").querySelectorAll("button").forEach(b => b.disabled = false);
            if (paperMode && paperData && $("paperForm")) toggleOpen(paperData);
        }
    }
}
setInterval(() => {
    if (paperMode && !document.hidden && !paperBusy && !paperUpdating) loadPaper()
}, 1000);
document.addEventListener("visibilitychange", () => {
    if (paperMode && !document.hidden) loadPaper()
});
