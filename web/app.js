"use strict";
const $ = id => document.getElementById(id);
const cloudDemo = document.documentElement.hasAttribute("data-cloud");
const calculation = cloudDemo ? "规则计算" : "本地计算";
let claim = cloudDemo && /^#presenter=[A-Za-z0-9_-]{43}$/.test(location.hash)
    ? location.hash.slice("#presenter=".length) : "";
if (claim) history.replaceState(null, "", location.pathname);
const ownerSession = (()=>{try{return sessionStorage.getItem("qa-profile-v1") || ""}catch{return ""}})();
const demoSession = ownerSession || (cloudDemo ? (() => {
    const key = "quantagent-tab-v1";
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");
    try {
        if (claim || !sessionStorage.getItem(key)) sessionStorage.setItem(key, fresh);
        return sessionStorage.getItem(key);
    } catch { return fresh }
})() : "");
const paths = {
    book: "M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
    play: "M9 7v10l8-5zM22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
    search: "M21 21l-5-5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
    grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    chart: "M3 3v18h18M7 15l4-5 4 3 6-8",
    wallet: "M20 8V5a2 2 0 0 0-2-2L5 5a3 3 0 0 0-2 3v10a2 2 0 0 0 2 2h15v-5M4 8h16v3m1 0h-5a2 2 0 1 0 0 4h5z",
    gear: "M10 3l1-1h2l1 1 .6 2 2.5 1 2-.6 1.5 1.5-.6 2L21 11l1 1-1 2-1 .5-1 2 .6 2-1.5 1.5-2-.6-2.1 1L13 22h-2l-1-2-2.5-1-2 .6L4 18l.6-2-1-2L2 13v-2l2-1 1-2-.6-2L6 4.5l2 .6 1.5-.6zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
    link: "M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2",
    down: "M6 9l6 6 6-6",
    up: "M12 20V4m-7 7 7-7 7 7",
    candles: "M6 3v4m0 9v5M4 7h4v9H4zM17 3v7m0 7v4m-2-11h4v7h-4z",
    line: "M2 18l6-8 5 4 9-11",
    refresh: "M20 4v6h-6M4 20v-6h6M20 10a8 8 0 0 0-15-2m-1 6a8 8 0 0 0 15 2",
    expand: "M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6",
    download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    spark: "M3 4h18v13H9l-5 4v-4H3ZM7 13l4-4 3 2 3-4",
    erase: "M3 12a9 9 0 1 0 3-7l-3 3m0-6v6h6m3-1v5l3 2",
    x: "M5 5l14 14M5 19 19 5",
    activity: "M2 12h5l3-9 4 18 3-9h5",
    layers: "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
    lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3",
    file: "M5 3h10l4 4v14H5zM9 12h6m-6 4h6"
};
const ico = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + paths[name] + '"/></svg>';
document.querySelectorAll("i[data-icon]").forEach(el => el.innerHTML = ico(el.dataset.icon));
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
} [c]));
const coins = {
    BTC: ["₿", "#ee9824", 1],
    ETH: ["Ξ", "#647be8", 2],
    SOL: ["S", "#7060c5", 3],
    BNB: ["B", "#d69f17", 2],
    XRP: ["X", "#596e8b", 4],
    DOGE: ["Ð", "#b9984c", 5]
};
const periods = ["1m", "5m", "15m", "1h", "4h", "1d"];
const num = (n, d = 2) => Number(n).toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d
});
const short = n => Number(n).toLocaleString("en-US", {
    maximumFractionDigits: 8
});
const sign = n => Number(n) > 0 ? "pos" : Number(n) < 0 ? "neg" : "";
const signed = (n, d = 2) => (Number(n) > 0 ? "+" : "") + num(n, d);
const timeStr = t => new Date(Number(t) + 28800000).toISOString().replace("T", " ").slice(0, 19);
const t8 = t => timeStr(t).slice(11);
const unit = n => n >= 1e8 ? num(n / 1e8) + " 亿" : n >= 1e4 ? num(n / 1e4) + " 万" : short(n);
const metric = (title, val, cl = "") => '<div class="metric"><small>' + esc(title) + '</small><b class="' + cl + '">' + esc(val) + '</b></div>';
let symbol = "BTCUSDT",
    period = "15m",
    m = null,
    account = null,
    config = null,
    personal = false,
    auto = true,
    style = "candle",
    loading = false,
    revision = 0,
    dialogSeq = 0;
let paperMode = false,
    paperData = null,
    envKey = false,
    sharedAI = null;
function modelLabel(){
    return config?.format==="shared"?"云端千问 Flash":config?.model||calculation;
}
function preferRules(){
    try{return localStorage.getItem("qa-model-mode")==="rules"}catch{return false}
}
function setPrimary(next,remember=false){
    config=next;
    window.updateAssistantModel?.();
    if(remember&&cloudDemo){
        try{
            if(next?.format==="shared")localStorage.removeItem("qa-model-mode");
            else localStorage.setItem("qa-model-mode","rules");
        }catch{}
    }
    if($("dModel"))$("dModel").textContent=modelLabel();
    const shared=next?.format==="shared";
    const label=$("cloudAI");
    if(label){
        label.hidden=!sharedAI;
        label.classList.toggle("enabled",shared);
        label.textContent=shared?"千问 Flash":next?"自选模型 · 设置":"规则计算 · 启用云端 AI";
        label.title=shared?"提问和模拟分析摘要由阿里云百炼处理，点此管理额度和隐私":"选择模型或查看额度";
    }
    renderChat();
    if($("wfPair"))$("wfPair").onchange?.();
    if(remember)window.refreshModelPanel?.(next);
}
function reportQuotaText(d) {
    return Number.isInteger(d.reportLimit) ? `今日研报任务已用 ${d.reports}/${d.reportLimit} 次。` : "";
}
const activeSlot = () => paperMode ? 2 : +personal;
let histories = [
        [],
        [],
        []
    ],
    sending = false,
    chatEpoch = 0,
    toastTimer;
const base = () => symbol.slice(0, -4);
const price = n => num(n, coins[base()][2]);
async function post(path, body, onEvent) {
    if (cloudDemo) {
        if (path === "depth") return publicDemoFeed.depth(body.symbol);
        body = await publicDemoFeed.prepare(path, body);
    }
    let r;
    try {
        const req = {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(cloudDemo || ownerSession ? {"X-Quant-Session": demoSession} : {}),
                ...(ownerSession ? {"X-Quant-Account":"1"} : {}),
                ...(onEvent ? {"X-Quant-Stream":"1"} : {})
            },
            body: JSON.stringify(body)
        };
        for (let i=0;i<3;i++){
            r=await fetch("/api/"+path,req);
            if (![502,503,504].includes(r.status) || !["config","market","desk","monitor","arena","depth","memory"].includes(path) || body.ticket) break;
            await new Promise(resolve=>setTimeout(resolve,900*(i+1)));
        }
    } catch {
        throw Error(cloudDemo ? "云端服务连接中断，请稍后刷新。" : "本机服务未连接，请重新运行启动脚本。")
    }
    let out;
    if (r.headers.get("content-type")?.includes("ndjson")) {
        const reader=r.body.getReader(),decoder=new TextDecoder();
        let buffer="";
        for (;;) {
            const {value,done}=await reader.read();
            buffer+=decoder.decode(value,{stream:!done});
            const lines=buffer.split("\n");
            buffer=lines.pop();
            for (const line of lines) if (line.trim()){
                const event=JSON.parse(line);
                if(event.type==="error")throw Error(event.text);
                if(event.type==="result") out=event.result;
                else onEvent?.(event);
            }
            if(done)break
        }
        if(!out)throw Error("连接已中断，请重新分析。")
    } else out=await r.json().catch(() => { throw Error("服务正在启动或暂时不可用，请稍后重试。") });
    if (!r.ok) throw Error(out.error || "请求失败");
    if (out.syncError) $("profileBtn").textContent="同步异常";
    if (cloudDemo) publicDemoFeed.track(path, out);
    return out
}

function toast(str) {
    $("toast").textContent = str;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").hidden = true, 3000)
}

function notice(str) {
    $("notice").hidden = !str;
    $("notice").textContent = str
}

function download(name, content, type = "text/plain") {
    const url = URL.createObjectURL(new Blob(["\ufeff", content], {
        type: type + ";charset=utf-8"
    }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function unavailable() {
    return !m || m.stale || Date.now() - m.ts > 45000
}

function status() {
    const bad = unavailable();
    let state = !m ? (loading ? "正在连接" : "未连接") : bad ? "历史快照" : !auto ? "刷新已暂停" : "行情已连接";
    if (!$("labPage").hidden) state = $("arenaNav").classList.contains("active") ? "独立模拟" : "研究模式";
    else if (personal && !$("deskPage").hidden) state = "研究模式";
    else if (personal) state = account ? (account.source === "CSV" ? "已导入成交" : "只读快照") : "账户未连接";
    if (paperMode) state = paperData?.quote ? "模拟 · 实时盘口" : "模拟 · 暂停成交";
    if (window.workspaceName) state=window.workspaceName;
    $("linkState").innerHTML = '<b class="dot"></b>' + state;
    $("linkState").classList.toggle("paused", personal ? $("labPage").hidden && $("deskPage").hidden && !account : bad || !auto);
    if (window.workspaceName) $("linkState").classList.remove("paused");
    if (paperMode) $("linkState").classList.toggle("paused", !paperData?.quote);
    if (!personal && m) notice(bad ? "历史行情 " + timeStr(m.ts) + "，请刷新或检查行情连接。" : "")
}
$("symbol").innerHTML = Object.keys(coins).map(c => '<option value="' + c + 'USDT">' + c + '/USDT</option>').join("");
$("symbol").onchange = () => {
    symbol = $("symbol").value;
    switchChart()
};
$("intervals").innerHTML = periods.map(p => '<button data-p="' + p + '">' + p + '</button>').join("");
$("intervals").onclick = e => {
    if (e.target.dataset.p) {
        period = e.target.dataset.p;
        switchChart()
    }
};

function switchChart() {
    revision++;
    loading = false;
    m = null;
    histories[0] = [];
    chatEpoch++;
    notice("");
    $("metrics").replaceChildren();
    $("tape").replaceChildren();
    $("price").textContent = $("change").textContent = "—";
    $("legend").textContent = $("ratio").textContent = $("syncTime").textContent = "";
    $("coin").textContent = coins[base()][0];
    $("coin").style.background = coins[base()][1];
    $("intervals").querySelectorAll("button").forEach(b => b.classList.toggle("active", b.dataset.p === period));
    $("chart").getContext("2d").clearRect(0, 0, 10000, 10000);
    renderChat();
    load(true)
}
async function load(manual = false) {
    if (loading || personal) return;
    const version = revision;
    loading = true;
    status();
    $("loading").hidden = !!m;
    $("loading").textContent = "获取交易所行情中…";
    $("refresh").disabled = true;
    try {
        let data = await post("market", {
            symbol,
            period,
            refresh: manual
        });
        if (revision !== version) return;
        m = data;
        $("loading").hidden = true;
        renderMarket();
        if (!personal) renderChat(false);
    } catch (e) {
        if (revision !== version) return;
        if (m) m.stale = true;
        else $("loading").textContent = "未获取到行情，请点击右上方刷新";
        if (!personal) notice(e.message)
    } finally {
        if (revision === version) {
            loading = false;
            $("refresh").disabled = false;
            status()
        }
    }
}

function renderMarket() {
    window.updateDeskChart?.();
    $("price").textContent = price(m.price);
    $("change").className = "chip " + sign(m.pct);
    $("change").textContent = signed(m.pct) + "%";
    $("metrics").innerHTML = metric("24h 最高", price(m.high)) + metric("24h 最低", price(m.low)) + metric("24h 成交额 (USDT)", unit(+m.turnover)) + metric("标记价格", price(m.mark)) + metric("最近资金费率", num(+m.funding * 100, 6) + "%");
    $("qtyHeader").textContent = "数量 (" + base() + ")";
    $("syncTime").textContent = "Binance  ·  " + timeStr(m.ts).slice(5) + " UTC+8";
    let x = m.flow["买入额占比%"];
    $("ratio").innerHTML = '<div class="row"><span class="pos">主动买入 ' + num(x, 1) + '%</span><span class="neg">主动卖出 ' + num(100 - x, 1) + '%</span></div><div class="splitbar"><div style="width:' + Number(x) + '%"></div><div></div></div>';
    $("tape").innerHTML = m.tape.map(t => {
        let isBuy = t[4] === "BUY",
            cl = isBuy ? "pos" : "neg";
        return '<tr><td>' + t8(t[1]) + '.' + String(t[1]).slice(-3) + '</td><td class="' + cl + '">' + (isBuy ? '买入' : '卖出') + '</td><td class="' + cl + '">' + price(t[2]) + '</td><td>' + short(t[3]) + '</td><td>' + num(t[5]) + '</td></tr>'
    }).join("");
    draw()
}
$("refresh").onclick = () => load(true);
$("auto").onclick = () => {
    auto = !auto;
    $("auto").textContent = auto ? "自动刷新 1s" : "已暂停 · 点击恢复";
    status();
    if (auto) load(true)
};
$("exportTape").onclick = () => {
    if (!m) return toast("暂无市场成交");
    download(symbol + "-market-" + m.ts + ".csv", "id,time_UTC+8,price,qty,takerSide,quoteQty\r\n" + m.tape.map(t => [t[0], timeStr(t[1]) + "." + String(t[1]).slice(-3), ...t.slice(2)].join(",")).join("\r\n"), "text/csv")
};
setInterval(() => {
    status();
    if (auto && !document.hidden && !personal) load()
}, 1000);
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        status();
        if (auto && !personal) load()
    }
});
const canvas = $("chart"),
    chartBox = document.querySelector(".chartbox");
let pointer = null;
for (const el of ["candle", "line"]) $(el).onclick = () => {
    style = el;
    for (const x of ["candle", "line"]) $(x).classList.toggle("active", x === style);
    draw()
};
$("expand").onclick = () => chartBox.classList.toggle("full");
document.addEventListener("keydown", e => {
    if (e.key === "Escape") chartBox.classList.remove("full")
});
new ResizeObserver(() => draw()).observe(canvas);
canvas.onpointermove = e => {
    let r = canvas.getBoundingClientRect();
    pointer = [e.clientX - r.left, e.clientY - r.top];
    draw()
};
canvas.onpointerleave = () => {
    pointer = null;
    draw()
};

function draw() {
    if (!m || personal || !canvas.clientWidth) return;
    const w = canvas.clientWidth,
        h = canvas.clientHeight,
        dpr = window.devicePixelRatio || 1;
    const ctx = canvas.getContext("2d");
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    const all = m.bars.map(b => b.map(Number)),
        n = Math.min(w < 550 ? 52 : 94, all.length),
        a = all.slice(-n),
        W = w - (w < 510 ? 70 : 86),
        top = 17,
        bottom = h * .72,
        volY = h - 26;
    const hi = Math.max(...a.map(b => b[2])),
        lo = Math.min(...a.map(b => b[3])),
        dy = (hi - lo || 1) * 1.12,
        max = hi + dy * .06;
    const dw = W / n,
        X = i => (i + .5) * dw,
        Y = v => top + (max - v) / dy * (bottom - top);

    function line(x, y, u, v, c, l = 1) {
        ctx.beginPath();
        ctx.strokeStyle = c;
        ctx.lineWidth = l;
        ctx.moveTo(x, y);
        ctx.lineTo(u, v);
        ctx.stroke()
    }

    function label(t, x, y, c, align = "left") {
        ctx.font = '11px Consolas,monospace';
        ctx.textAlign = align;
        ctx.fillStyle = c;
        ctx.fillText(t, x, y)
    }
    const grid = "#202b37",
        muted = "#899bad",
        green = "#3ad4a3",
        red = "#fc697f";
    for (let i = 0; i < 6; i++) {
        let y = top + (bottom - top) * i / 5;
        line(0, y, W, y, grid);
        label(price(max - i * dy / 5), W + 8, y + 4, muted)
    }
    const every = w < 510 ? 4 : 7;
    for (let i = 0; i < every; i++) {
        let j = Math.floor(n * (i + .45) / every),
            x = X(j),
            ms = a[j][0];
        line(x, top, x, volY, grid, .6);
        label(["1d", "4h", "1h"].includes(period) ? timeStr(ms).slice(5, 10) : t8(ms).slice(0, 5), x, h - 5, muted, "center")
    }
    const vol = Math.max(...a.map(b => b[5]), 1);
    a.forEach(([t, o, H, L, c, v], i) => {
        const color = c >= o ? green : red,
            x = X(i),
            width = Math.max(1, Math.floor(dw * .66));
        ctx.fillStyle = color;
        ctx.globalAlpha = .42;
        ctx.fillRect(x - width / 2, volY, width, -(volY - bottom - 12) * v / vol);
        ctx.globalAlpha = 1;
        if (style === "candle") {
            line(x, Y(H), x, Y(L), color);
            ctx.fillRect(x - width / 2, Y(Math.max(o, c)), width, Math.max(1, Math.abs(Y(c) - Y(o))))
        }
    });

    function avg(i, k) {
        let j = i + all.length - n;
        return j < k - 1 ? null : all.slice(j + 1 - k, j + 1).reduce((s, b) => s + b[4], 0) / k
    }

    function series(k, c, area) {
        ctx.beginPath();
        let first = true;
        for (let i = 0; i < n; i++) {
            let v = avg(i, k);
            if (v == null) continue;
            if (first) ctx.moveTo(X(i), Y(v));
            else ctx.lineTo(X(i), Y(v));
            first = false
        }
        ctx.strokeStyle = c;
        ctx.lineWidth = area ? 2 : 1.35;
        ctx.stroke();
        if (area) {
            let g = ctx.createLinearGradient(0, 0, 0, bottom);
            g.addColorStop(0, "#3ad4a342");
            g.addColorStop(1, "#3ad4a302");
            ctx.lineTo(W, bottom);
            ctx.lineTo(0, bottom);
            ctx.closePath();
            ctx.fillStyle = g;
            ctx.fill()
        }
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, bottom + 7);
    ctx.clip();
    if (style === "line") series(1, green, true);
    else {
        series(7, "#e9b764");
        series(25, "#aa92f0")
    }
    ctx.restore();

    function tag(text, x, y, bg, fg) {
        ctx.fillStyle = bg;
        ctx.fillRect(x, y - 10, w - x, 20);
        label(text, x + 6, y + 4, fg)
    }
    let last = a.at(-1),
        c = last[4] >= last[1] ? green : red,
        y = Y(last[4]);
    ctx.setLineDash([4, 4]);
    line(0, y, W, y, c, .8);
    tag(price(last[4]), W + 1, y, c, "#061719");
    let i = n - 1;
    if (pointer) {
        i = Math.max(0, Math.min(n - 1, Math.floor(pointer[0] / dw)));
        y = Math.min(bottom, Math.max(top, pointer[1]));
        line(X(i), top, X(i), volY, "#728699");
        line(0, y, W, y, "#728699");
        tag(price(max - (y - top) / (bottom - top) * dy), W + 1, y, "#394b62", "white");
        let x = Math.max(52, Math.min(W - 52, X(i)));
        ctx.fillStyle = "#394b62";
        ctx.fillRect(x - 51, h - 20, 102, 20);
        label(timeStr(a[i][0]).slice(5, 16), x, h - 6, "white", "center")
    }
    ctx.setLineDash([]);
    let b = a[i];
    label("VOL  " + short(b[5]), 3, bottom + 17, muted);
    $("legend").innerHTML = ["开 " + price(b[1]), "高 " + price(b[2]), "低 " + price(b[3]), "收 " + price(b[4]), "MA7 " + price(avg(i, 7)), "MA25 " + price(avg(i, 25))].map(s => "<span>" + s + "</span>").join("")
}

function insight(icon, heading, body) {
    return '<div class="insight"><i>' + ico(icon) + '</i><div><b>' + esc(heading) + '</b><p>' + body + '</p></div></div>'
}

function welcome() {
    if (paperMode) return paperWelcome();
    if (personal) {
        if (cloudDemo && !account) return '<h3>复盘成交样例</h3>' + insight("file", "导入脱敏 CSV", "上传后在云端计算收益、手续费和回撤。建议仅使用样例数据。");
        if (!account || !account.rows.length) return '<h3>从真实成交开始</h3>' + insight("wallet", "按成交逐笔核算", "连接账户或导入 CSV 后，可查询已实现盈亏、手续费和单笔亏损。") + insight("lock", "隐私保护", "默认只在本机核算。只有你主动开启授权后，模型才会收到问题和成交统计摘要。");
        let s = account.stats;
        return '<h3>个人成交摘要</h3>' + insight("chart", "已实现盈亏", s.count + ' 笔成交，扣除 USDT 手续费后为 <em>' + short(s.net) + '</em> USDT。') +
            insight("layers", "费用影响", s.flips + ' 笔正收益成交在扣除 USDT 手续费后转为亏损。') +
            insight("activity", "累计损益最大回落", short(s.draw) + ' USDT。未计入资金费及浮动盈亏。')
    }
    if (!m) return '<p class="hint">等待行情数据，连接后可查看盘面摘要。</p>';
    const tr = m.trend,
        ma = +tr.MA7 - Number(tr.MA25),
        buy = m.flow["买入额占比%"];
    return '<div class="summaryhead">' + base() + ' 盘面速览<span>' + t8(m.ts) + ' · ' + calculation + '</span></div>' +
        insight("line", "价格走势", '24 小时涨跌 <em class="' + sign(m.pct) + '">' + signed(m.pct) + '%</em>，当前价' + (+m.price >= +m.mark ? '高于或等于' : '低于') + '标记价。' + period + ' 周期的 MA7 ' + (ma > 0 ? '高于' : ma < 0 ? '低于' : '等于') + ' MA25。') +
        insight("activity", "区间回撤", '最近 ' + tr["已收盘根数"] + ' 根已收盘 K 线，收盘价最大回撤为 <em>' + num(tr["收盘价最大回撤%"]) + '%</em>。') +
        insight("layers", "成交方向", '最近 100 笔市场成交，主动买入金额占 <em>' + num(buy, 1) + '%</em>，仅反映该时段。') +
        '<details><summary>查看行情依据</summary><pre>' + esc(JSON.stringify({
            来源: "Binance USDⓈ-M",
            时间: timeStr(m.ts),
            标记价: m.mark,
            ...tr,
            ...m.flow
        }, null, 2)) + '</pre></details>'
}

function renderChat(scroll = true) {
    const data = histories[activeSlot()];
    if (!scroll && data.length) return;
    const openEvidence = !scroll && $("chat").querySelector('details[open]');
    $("chat").innerHTML = data.length ? data.join("") : welcome();
    if (openEvidence && $("chat").querySelector("details")) $("chat").querySelector("details").open = true;
    const useLLM = config && (!personal || paperMode || config.share);
    $("modelBadge").textContent = useLLM ? modelLabel() : calculation;
    $("chatHint").textContent = useLLM ? (config.format==="shared"?"千问处理问题和工具结果":"模型已配置 · MCP 工具") : calculation + " · MCP 工具";
    $("question").placeholder = paperMode ? "例：模拟开多 ETH 100 USDT，确认后执行" : personal ? "提问我的成交、费用和盈亏…" : "提问价格、回撤或成交方向…";
    const hints = paperMode ? ["复盘模拟账户", "操作建议", "模拟指令示例"] : personal ? ["我亏损最多的是哪笔？", "手续费影响多大？"] : ["分析当前走势", "最大回撤是多少？", "买卖谁更活跃？"];
    $("suggest").innerHTML = hints.map(t => '<button>' + t + '</button>').join("");
    $("send").disabled = sending;
    if (data.length && scroll) $("chat").scrollTop = $("chat").scrollHeight
}
async function ask(question) {
    const q = question.trim();
    if (!q || sending) return;
    if (paperMode && /建议|会诊|联合分析|协作|下一步/.test(q)) {
        openLab("team", paperSymbol || symbol);
        return;
    }
    if (paperMode && /开多|开空|做多|做空|平仓|平掉|平多|平空|减仓|清仓|买入|卖出|加多|加空|止盈|止损|撤单|撤销|帮我|执行|下单/.test(q)) {
        return requestCommand(q);
    }
    if ((!personal || paperMode) && /新闻|消息|公告|报道|事件/.test(q)) {
        openLab("news", paperMode ? paperSymbol : symbol);
        return;
    }
    if (!personal && /建议|会诊|联合分析|协作/.test(q)) {
        openLab("team", symbol);
        return;
    }
    if (!personal && /回测/.test(q)) {
        openLab("test", symbol);
        return;
    }
    if (personal && !paperMode && !account?.rows.length) return toast("请先连接账户或导入成交");
    if (paperMode && !paperData) return toast("请等待模拟账户载入");
    if (!personal && !m) return toast("请先获取行情");
    const slot = activeSlot(),
        log = histories[slot],
        epoch = chatEpoch;
    let time = paperMode ? timeStr(paperData.asof) : personal ? timeStr(account.asof) : timeStr(m.ts),
        snapshot = paperMode ? "模拟账户 · " : personal ? (account.truncated ? "部分成交 · " : "") : (unavailable() ? "历史快照 · " : "");
    log.push('<div class="bubble">' + esc(q) + '</div>', '<p class="hint">正在调用复盘工具…</p>');
    sending = true;
    $("question").value = "";
    renderChat();
    try {
        let partial="",stage="";
        const r = await post("ask", {
            id: m?.id,
            symbol: paperMode ? paperSymbol : symbol,
            personal: personal && !paperMode,
            paper: paperMode,
            version: paperMode ? paperData?.version : undefined,
            question: q,
            rows: personal && !paperMode ? account.rows : undefined,
            truncated: personal && !paperMode && account.truncated,
            config
        }, event=>{
            if(event.type==="step")stage=event.text;
            if(event.type==="delta")partial+=event.text;
            log[log.length-1]='<p class="hint pulse">'+esc(stage)+'</p>'+(partial?'<p class="response">'+esc(partial)+'</p><small>生成中 · 数值待核对</small>':"");
            if(slot===activeSlot() && epoch===chatEpoch)renderChat();
        });
        log[log.length - 1] = '<div class="agentName">' + ico("spark") + esc(r.mode) + '</div>' + (r.warning ? '<p class="warn">' + esc(r.warning) + '</p>' : '') +
            '<p class="response">' + esc(r.answer) + '</p><details><summary>MCP 工具调用 ' + r.tools.length + ' 次 · ' + r.ms + ' ms</summary><div class="hint">' + snapshot + esc(time) + ' UTC+8</div>' +
            r.tools.map(t => '<pre>' + esc(t.name + "\n" + JSON.stringify(t.facts, null, 2)) + '</pre>').join("") + '</details>';
    } catch (e) {
        log[log.length - 1] = '<p class="warn">' + esc(e.message) + '</p>'
    } finally {
        sending = false;
        $("send").disabled = false;
        if (slot === activeSlot() && epoch === chatEpoch) renderChat();
        else renderChat(false)
    }
}
$("suggest").onclick = e => {
    if (e.target.textContent === "模拟指令示例") {
        commandHelp();
        return;
    }
    if (e.target.matches("button")) ask(e.target.textContent)
};
$("questionForm").onsubmit = e => {
    e.preventDefault();
    ask($("question").value)
};
$("question").onkeydown = e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        ask(e.target.value)
    }
};
$("clear").onclick = () => {
    histories[activeSlot()] = [];
    chatEpoch++;
    renderChat()
};

function modal(title, body) {
    dialogSeq++;
    $("dialogTitle").textContent = title;
    $("dialogContent").innerHTML = body + '<div class="err" id="errorText" role="alert"></div>';
    if (!$("modal").open) $("modal").showModal()
}
$("close").onclick = () => $("modal").close();
$("modal").onclose = () => {
    dialogSeq++;
    $("dialogContent").replaceChildren()
};

async function openModel() {
    if(cloudDemo&&!sharedAI)await modelReady;
    modal("模型设置", '<p class="hint">智谱 GLM-4.7-Flash 已预设，免费模型也需 API Key。<a class="pos" href="https://bigmodel.cn/usercenter/proj-mgmt/apikeys" target="_blank" rel="noreferrer">获取智谱密钥</a></p>' +
        '<label>接口协议<select id="format"><option value="zhipu">智谱 GLM-4.7-Flash（免费）</option><option value="openai">OpenAI 兼容 / Chat Completions</option><option value="anthropic">Anthropic / Messages</option><option value="ollama">Ollama / 本机</option></select></label>' +
        '<label>API Base URL<input id="url" type="url" placeholder="https://…/v1" autocomplete="off"></label>' +
        '<label>模型 ID<input id="model" placeholder="服务商提供的模型名称" autocomplete="off"></label>' +
        '<label>模型 API Key<input id="modelKey" type="password" placeholder="仅保留在本页，刷新后清除" autocomplete="off"></label>' +
        '<label><input id="share" type="checkbox">允许发送个人复盘问题和统计摘要（含最差成交）</label>' +
        '<p class="hint">模型收到你的问题和选定的公开行情或模拟账户摘要。个人实盘须另行勾选授权。测试会实际调用一次模型。</p>' +
        '<div class="flex"><button class="quiet" id="disable">使用本地</button><button class="outline" id="test">测试连接</button><button class="accent" id="apply">应用模型</button></div>');
    const defaults = {
        zhipu: "https://open.bigmodel.cn/api/paas/v4",
        openai: cloudDemo ? "https://dashscope.aliyuncs.com/compatible-mode/v1" : "https://api.openai.com/v1",
        anthropic: "https://api.anthropic.com/v1",
        ollama: "http://127.0.0.1:11434/v1"
    };
    if (cloudDemo) {
        $("format").querySelector('[value="ollama"]').remove();
        if (sharedAI) {
            $("format").prepend(new Option("云端千问 Flash（无需密钥）","shared"));
            defaults.shared=defaults.openai;
        }
        if (config?.format === "presenter") {
            $("format").add(new Option("千问 Flash · 个人演示", "presenter"));
            defaults.presenter = defaults.openai;
        }
        $("disable").textContent = "使用规则计算";
        $("dialogContent").querySelector("p.hint").textContent = "可选。模型密钥会经本站云服务转发至所选官方接口，刷新后从页面清除。请使用独立的限额体验密钥。支持智谱、百炼北京、OpenAI、DeepSeek 和 Anthropic。";
    }
    const normalHint=$("dialogContent").querySelector("p.hint");
    const originalHint=normalHint.textContent;
    if(sharedAI){
        normalHint.insertAdjacentHTML("afterend", '<p id="quotaHint" class="hint" hidden></p>');
        const stamp=dialogSeq;
        const quota=()=>post("workspace",{symbol,sharedUsage:true}).then(d=>{
            if(stamp!==dialogSeq||!$("quotaHint"))return;
            const own=Math.max(0,d.prefs.maxCalls-d.calls);
            const ai=Number.isInteger(d.sharedRemaining)?
              "今天共享 AI 还可请求 "+Math.min(own,d.sharedRemaining)+" 次，单次投研最多使用 4 次。北京时间零点重置。":
              "暂时无法读取共享额度。";
            $("quotaHint").textContent=ai+reportQuotaText(d)+"重复下载不扣次数。";
        }).catch(()=>{
            if(stamp===dialogSeq&&$("quotaHint"))$("quotaHint").textContent="暂时无法读取共享额度。";
        });
        $("quotaHint").refresh=quota;
        quota();
    }
    $("format").value = config?.format || (sharedAI ? "shared" : cloudDemo ? "openai" : "zhipu");
    $("url").value = config?.url || defaults[$("format").value];
    $("model").value = config?.model || (cloudDemo ? "qwen-flash" : "");
    $("modelKey").value = config?.key || "";
    $("share").checked = !!config?.share;

    function preset() {
        const z = $("format").value === "zhipu";
        const presenter = $("format").value === "presenter";
        const shared=$("format").value==="shared";
        normalHint.textContent=originalHint;
        if($("quotaHint"))$("quotaHint").hidden=!shared;
        $("url").readOnly = $("model").readOnly = z || presenter || shared;
        $("url").parentElement.hidden = $("model").parentElement.hidden = shared;
        $("modelKey").parentElement.hidden = presenter||shared;
        $("test").textContent=shared?"测试 1 次":"测试连接";
        $("apply").textContent=shared?"使用云端 AI":"应用模型";
        if(shared){
            $("model").value=sharedAI.model;
            normalHint.textContent="本站提供千问 Flash，访客和登录账号都能直接使用。提问、研究任务及相关行情或模拟摘要会发送给阿里云百炼，请勿输入敏感信息。每个"+(ownerSession?"账号":"访客会话")+"每日最多 "+sharedAI.limit+" 次，每分钟最多 "+sharedAI.minute+" 次，另受全站额度限制。";
        }
        if (presenter) {
            $("model").value = "qwen-flash";
            $("dialogContent").querySelector("p.hint").textContent = "已连接个人千问会话，使用你的百炼额度。退出将解除当前会话绑定，其他访客无法使用。";
        }
        if (config?.format === "presenter") {
            $("disable").textContent = "退出个人演示";
            if (!presenter&&!shared) $("dialogContent").querySelector("p.hint").textContent = "更换模型将断开当前个人千问会话。新密钥会经云端转发到所选官方接口。";
        }
        if (z) {
            $("url").value = defaults.zhipu;
            $("model").value = "glm-4.7-flash"
        }
        $("modelKey").placeholder = z && envKey ? "已检测到本机智谱密钥" : "仅保留在本页，刷新后清除";
    }
    preset();
    $("format").onchange = () => {
        $("url").value = defaults[$("format").value];
        $("modelKey").value = "";
        $("model").value = cloudDemo && $("format").value === "openai" ? "qwen-flash" : "";
        $("share").checked = false;
        preset();
    };
    $("url").oninput = () => {
        $("modelKey").value = "";
        $("share").checked = false
    };

    function read() {
        if ($("format").value==="shared" && sharedAI) return {format:"shared",model:sharedAI.model,share:$("share").checked};
        return {
            format: $("format").value,
            url: $("url").value.trim(),
            model: $("model").value.trim(),
            key: $("modelKey").value.trim(),
            share: $("share").checked
        }
    }
    async function disconnectPresenter() {
        if (config?.format !== "presenter") return true;
        try {
            await post("config", {disconnect:true});
            return true
        } catch {
            $("errorText").textContent = "未能确认断开，请稍后重试。";
            return false
        }
    }
    $("disable").onclick = async () => {
        if (!await disconnectPresenter()) return;
        $("modal").close();
        setPrimary(null,true);
        toast("已切换到" + calculation)
    };
    $("test").onclick = async () => {
        const id = dialogSeq,
            btn = $("test");
        btn.disabled = true;
        $("errorText").textContent = "测试中…";
        try {
            await post("model", read());
            if (id === dialogSeq) $("errorText").textContent = "已收到模型回复。用实际提问验证工具调用。"
        } catch (e) {
            if (id === dialogSeq) $("errorText").textContent = e.message
        } finally {
            if(id===dialogSeq){btn.disabled=false;$("quotaHint")?.refresh?.()}
        }
    };
    $("apply").onclick = async () => {
        let opt = read();
        if (opt.format === "presenter") {
            $("modal").close();
            setPrimary({...config,share:opt.share},true);
            return
        }
        if (opt.format==="shared" && sharedAI){
            if(!await disconnectPresenter())return;
            $("modal").close();
            setPrimary(opt,true);
            toast("已启用云端千问 Flash");
            return
        }
        if (!opt.model || !opt.url || (!opt.key && !(opt.format === "zhipu" && envKey) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(opt.url))) return $("errorText").textContent = "请填写服务地址、模型 ID 和对应的模型密钥。";
        if (!await disconnectPresenter()) return;
        $("modal").close();
        setPrimary(opt,true);
        toast("模型配置已应用，刷新页面将清除密钥")
    }
}
$("settings").onclick = $("modelBadge").onclick = $("cloudAI").onclick = openModel;

function openConnect() {
    if (cloudDemo) return openImport();
    modal("连接实盘账户", '<p class="hint">币安 U 本位合约，只读查询所选合约最近 7 天的成交（上限 1,000 笔）和当前持仓。每次手动读取，不后台同步。</p>' +
        '<label>合约<select id="privatePair">' + $("symbol").innerHTML + '</select></label>' +
        '<label>Binance API Key<input type="password" autocomplete="off" id="key" placeholder="只读 HMAC 密钥"></label>' +
        '<label>Secret Key<input type="password" autocomplete="off" id="secret" placeholder="读取后清空"></label>' +
        '<p class="hint">仅在本机输入。使用单独的只读密钥，保持交易、转账和提现权限关闭。密钥不写入磁盘，也不会交给模型。</p>' +
        '<label><input id="readonly" type="checkbox">我已确认该密钥仅有读取权限</label>' +
        '<div class="flex"><button id="toCSV" class="outline">导入成交 CSV</button><button id="fetchPrivate" class="accent">读取实盘数据</button></div>');
    $("privatePair").value = symbol;
    $("toCSV").onclick = openImport;
    $("fetchPrivate").onclick = async () => {
        if (!$("readonly").checked) return $("errorText").textContent = "请确认使用只读密钥。";
        const key = $("key").value.trim(),
            secret = $("secret").value.trim();
        if (!key || !secret) return $("errorText").textContent = "请填写 API Key 和 Secret。";
        $("key").value = $("secret").value = "";
        await ingest("connect", {
            key,
            secret,
            symbol: $("privatePair").value
        }, $("fetchPrivate"))
    }
}
$("connect").onclick = openConnect;

function openImport() {
    modal("导入个人成交", '<p class="hint">选择真实 U 本位合约成交明细，最多 5,000 条。字段为合约、时间、方向、成交价、数量、已实现盈亏、手续费及币种。每行一笔成交，无时区的时间按北京时间处理。</p>' +
        '<a class="pos" href="/template.csv" download="QuantAgent-template.csv">下载空白 CSV 模板</a>' +
        '<label><input type="file" id="file" accept=".csv,text/csv"></label><p class="hint">仅提取统计需要的字段。导入会替换本页当前记录，刷新后清除。手续费填写正值，返佣填写负值。</p>' +
        '<div class="flex"><button id="readCSV" class="accent">导入并复盘</button></div>');
    if (cloudDemo) {
        $("dialogTitle").textContent = "导入脱敏成交样例";
        $("dialogContent").querySelector("p.hint").textContent = "文件内容将发送到云端计算，请仅使用脱敏的样例数据。请勿上传包含账户标识、密钥或个人信息的文件。";
    }
    $("readCSV").onclick = async () => {
        const file = $("file").files[0];
        if (!file || file.size > 1500000) return $("errorText").textContent = "请选择小于 1.5 MB 的 UTF-8 CSV 文件。";
        const id = dialogSeq,
            txt = await file.text();
        if (id === dialogSeq) await ingest("import", {
            csv: txt
        }, $("readCSV"))
    }
}
async function ingest(path, params, btn) {
    const id = dialogSeq;
    btn.disabled = true;
    $("errorText").textContent = "正在读取…";
    try {
        const obj = await post(path, params);
        if (id !== dialogSeq) return;
        account = obj;
        histories[1] = [];
        chatEpoch++;
        $("modal").close();
        view(true);
        toast("已载入 " + account.rows.length + " 笔个人成交")
    } catch (e) {
        if (id === dialogSeq) $("errorText").textContent = e.message
    } finally {
        btn.disabled = false
    }
}

function report() {
    const s = account.stats;
    const lines = ["# QuantAgent 个人成交复盘", "数据来源 " + account.source + " / " + account.symbol, "读取时间 " + timeStr(account.asof) + " UTC+8",
        account.truncated ? "已触及 1,000 笔上限，结果可能不完整。" : "", "成交笔数 " + s.count, "已实现盈亏 " + s.gross + " USDT", "手续费 " + JSON.stringify(s.fees),
        "扣除 USDT 手续费后 " + s.net + " USDT", "累计损益最大回落 " + s.draw + " USDT", "未计资金费、未实现盈亏及非 USDT 手续费。按逐笔成交计算，不等于完整账户净值。",
        "", "|时间 UTC+8|合约|方向|成交价|数量|已实现盈亏|手续费|", "|---|---|---|---:|---:|---:|---:|",
        ...account.rows.map(r => "|" + [timeStr(r.time), r.symbol, r.side, r.price, r.qty, r.realizedPnl, r.commission + " " + r.commissionAsset].join("|") + "|")
    ];
    download("QuantAgent-" + account.asof + ".md", lines.join("\n"), "text/markdown")
}

function renderAccount() {
    let el = $("accountPage");
    if (cloudDemo && !account) {
        el.innerHTML = '<section class="box empty"><i>' + ico("file") + '</i><h2>成交复盘</h2><p>上传脱敏的成交样例，在云端核算盈亏、手续费和回撤。仅本机版支持读取交易所账户。</p><button class="accent" id="csvBtn">导入样例 CSV</button></section>';
        $("csvBtn").onclick = openImport;
        return
    }
    if (!account) {
        el.innerHTML = '<section class="box empty"><i>' + ico("wallet") + '</i><h2>连接你的真实成交</h2><p>通过只读 API 获取币安 U 本位合约成交与持仓，也可以直接导入交易所导出的成交明细。</p><div class="flex"><button class="accent" id="accBtn">连接实盘</button><button class="outline" id="csvBtn">导入成交 CSV</button></div></section>' +
            '<section class="box guide"><h3>数据如何处理？</h3><p class="hint">个人数据只在本次页面会话中使用。默认不向模型发送个人数据，不保存交易所密钥。页面只读取历史成交与持仓，没有下单或提现功能。</p></section>';
        $("accBtn").onclick = openConnect;
        $("csvBtn").onclick = openImport;
        return
    }
    const s = account.stats,
        other = Object.entries(s.fees).filter(([a]) => a !== "USDT").map(([k, v]) => short(v) + " " + k).join("、");
    let ar = [0, ...s.curve.map(Number)],
        min = Math.min(...ar),
        max = Math.max(...ar),
        den = max - min || 1;
    const pts = ar.map((v, i) => [i * 980 / (ar.length - 1 || 1), 128 - 115 * (v - min) / den].join(",")).join(" ");
    el.innerHTML = '<section class="box"><div class="bar"><h2>' + esc(account.symbol) + ' <span class="minor">' + esc(account.source) + '</span></h2><div class="flex"><button id="report" class="link">导出报告</button><button id="disconnect" class="link">清除数据</button></div></div>' +
        '<div class="hint padded">' + (account.start ? timeStr(account.start) + " 至 " : "读取于 ") + timeStr(account.asof) + ' UTC+8 · ' + s.count + ' 笔成交</div>' +
        (account.truncated ? '<p class="warn padded">本次触及 1,000 笔上限，统计可能不完整。</p>' : '') +
        (account.warning ? '<p class="warn padded">' + esc(account.warning) + '</p>' : '') +
        (s.count ? '<div class="reviewStats">' + metric("已实现盈亏", short(s.gross), sign(s.gross)) + metric("手续费 (USDT)", short(s.fees.USDT || 0)) + metric("扣费后损益 (USDT)", short(s.net), sign(s.net)) + metric("最大回落 (USDT)", short(s.draw)) + '</div>' +
            '<div class="padded"><h3>累计扣费后损益 <span class="minor">按成交顺序 · USDT</span></h3><svg class="curve" viewBox="0 0 980 144" preserveAspectRatio="none"><line x1="0" x2="980" y1="' + (128 + 115 * min / den) + '" y2="' + (128 + 115 * min / den) + '" stroke="#43516a" stroke-dasharray="6 5"/><polyline points="' + pts + '" fill="none" stroke="#52e1b3" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><div class="row hint"><span>起点 0</span><span>最低 ' + short(min) + ' / 最高 ' + short(max) + '</span></div></div>' :
            '<p class="padded">本次查询没有成交记录。</p>') +
        '<p class="hint padded">按逐笔成交统计，未计资金费、浮盈亏及非 USDT 手续费。' + (other ? '另有未折算费用 ' + esc(other) + '。' : '') + '</p></section>' +
        (account.source === "CSV" ? "" : '<section class="box"><div class="bar"><h2>当前持仓快照</h2></div><div class="padded">' + (account.warning ? "持仓不可用" : account.positions.map(r => '<p>' + esc(r.positionSide) + ' · 数量 ' + short(r.positionAmt) + ' · 开仓均价 ' + short(r.entryPrice) + ' · 标记价 ' + short(r.markPrice) + ' · 浮盈亏 ' + short(r.unRealizedProfit) + ' USDT</p>').join("") || "所选合约暂无持仓") + '</div></section>') +
        '<section class="box"><div class="bar"><h2>个人成交</h2><button id="csvBtn" class="link">导入 CSV</button></div><div class="tableWrap"><table><thead><tr><th>时间 UTC+8</th><th>合约</th><th>方向</th><th>价格</th><th>数量</th><th>已实现盈亏</th><th>手续费</th></tr></thead><tbody>' +
        account.rows.slice().reverse().map(r => '<tr><td>' + timeStr(r.time).slice(5) + '</td><td>' + esc(r.symbol) + '</td><td>' + (r.side === "BUY" ? "买入" : "卖出") + '</td><td>' + short(r.price) + '</td><td>' + short(r.qty) + '</td><td class="' + sign(r.realizedPnl) + '">' + short(r.realizedPnl) + '</td><td>' + short(r.commission) + ' ' + esc(r.commissionAsset) + '</td></tr>').join("") +
        '</tbody></table></div></section>';
    $("csvBtn").onclick = openImport;
    $("report").onclick = report;
    $("disconnect").onclick = () => {
        account = null;
        histories[1] = [];
        chatEpoch++;
        view(true);
        toast("个人成交和会话已清除")
    }
}

function view(isPersonal, isPaper = false) {
    window.leaveDesk?.();
    $("labPage").hidden = true;
    $("labNav").classList.remove("active");
    $("arenaNav").classList.remove("active");
    labSeq++;
    document.querySelector(".columns").hidden = false;
    paperMode = isPaper;
    personal = isPersonal;
    notice("");
    $("marketNav").classList.toggle("active", !personal);
    $("accountNav").classList.toggle("active", personal && !paperMode);
    $("paperNav").classList.toggle("active", paperMode);
    $("market").hidden = $("mainColumn").hidden = personal;
    $("accountPage").hidden = !personal || paperMode;
    $("paperPage").hidden = !paperMode;
    $("question").value = "";
    if (paperMode) loadPaper();
    else if (personal) renderAccount();
    else {
        draw();
        if (!m || auto) load()
    }
    renderChat();
    status()
}
$("marketNav").onclick = () => view(false);
$("accountNav").onclick = () => view(true);
if (cloudDemo) {
    $("connect").innerHTML = ico("file") + "<span>导入样例</span>";
    $("connect").setAttribute("aria-label","导入样例");
    $("connect").title="导入交易样例";
    document.querySelector("footer span:last-child").textContent = "云端独立会话 · 空闲 20 分钟或服务重启后重置 · 仅限模拟";
    $("demoNote").hidden = false;
}
document.querySelector(".brand").onclick = e => {
    e.preventDefault();
    view(false)
};
switchChart();
const modelReady=post("config", claim ? {ticket:claim} : {}).then(r => {
    sharedAI=cloudDemo&&r.shared?.model==="qwen-flash"?r.shared:null;
    if (r.presenter && !config) {
        setPrimary({format:"presenter",model:"qwen-flash",share:false});
        toast("个人演示已连接千问 Flash · 使用个人额度");
        return
    }
    if(sharedAI){
        setPrimary(config||(preferRules()?null:{format:"shared",model:sharedAI.model,share:false}));
        return
    }
    envKey = r.zhipu;
    if (envKey && !config) {
        config = {
            format: "zhipu",
            model: "glm-4.7-flash",
            url: "https://open.bigmodel.cn/api/paas/v4",
            share: false
        };
        renderChat()
    }
}).catch(e => {
    if (claim) toast("千问未连接 · " + e.message);
    else if (cloudDemo) toast("未读取到云端模型设置，当前使用规则计算。");
}).finally(() => { claim = "" });
