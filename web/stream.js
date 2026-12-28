"use strict";
// Public market stream. Simulation execution always rechecks prices in Python.
(() => {
    let ws = null,
        pair = "",
        last = 0,
        retry = 0,
        checked = 0,
        pending = false;

    function render(data, source) {
        if (data.s !== pair || !pair || personal || symbol !== pair || !auto || Math.abs(Date.now() - Number(data.E)) > 15000 || +data.E < last) return;
        const bids = data.b.slice(0, 5),
            asks = data.a.slice(0, 5);
        if (!bids.length || !asks.length || ![...bids, ...asks].every(([p, q]) => +p > 0 && +q >= 0 && Number.isFinite(+q))) return;
        if (+asks[0][0] < +bids[0][0]) return;
        last = +data.E;
        const max = Math.max(1, ...bids.concat(asks).map(x => +x[1]));
        const side = (list, k, title) => `<div><div class="row hint"><span>${title}价</span><span>数量</span></div>${list.map(([p,q])=>`<div class="row level" style="--pct:${(+q/max*100).toFixed(2)}%;--clr:${k==='pos'?'#17382f':'#3b232e'}"><b class="${k}">${short(+p)}</b><span>${short(+q)}</span></div>`).join("")}</div>`;
        $("depthGrid").innerHTML = side(bids, "pos", "买") + side(asks, "neg", "卖");
        $("spread").textContent = "价差 " + short(+asks[0][0] - +bids[0][0]);
        $("depthLabel").textContent = source + " · " + t8(last)
    }

    function connect() {
        const s = new WebSocket("wss://fstream.binance.com/public/ws/" + pair.toLowerCase() + "@depth5@100ms");
        ws = s;
        const born = Date.now();
        s.onmessage = e => {
            if (s === ws) {
                s.born=Date.now();
                try {
                    render(JSON.parse(e.data), "WebSocket")
                } catch {}
            }
        };
        s.onclose = () => {
            if (s === ws) {
                ws = null;
                retry = Date.now() + 18000
            }
        };
        s.onerror = () => s.close();
        s.born = born
    }

    function check() {
        const desired = !document.hidden && !personal && auto ? symbol : "";
        if (desired !== pair) {
            const old = ws;
            ws = null;
            if (old) old.close();
            pair = desired;
            last = retry = checked = 0;
            $("depthGrid").replaceChildren();
            $("spread").textContent = "";
            $("depthLabel").textContent = pair ? "连接公开行情…" : "刷新已暂停"
        }
        if (!pair) return;
        const time = Date.now();
        if (!ws && time > retry) connect();
        if (ws && time - ws.born > 12000) ws.close();
        if (last && time - last > 15000) {
            $("depthGrid").replaceChildren();
            $("spread").textContent = "";
            $("depthLabel").textContent = "数据过期，重连中"
        }
        if (!pending && time - last > 3000 && time - checked > 2600) {
            checked = time;
            pending = true;
            post("depth", {
                symbol: pair
            }).then(x => render(x, "REST")).catch(() => {
                if (pair && !last) $("depthLabel").textContent = "盘口暂不可用"
            }).finally(() => pending = false)
        }
    }
    setInterval(check, 500);
    check();
})();

function switchStudy(show, r) {
    $("backtestChart").hidden = show;
    $("markChart").hidden = !show;
    $("entryMarks").classList.toggle("active", show);
    $("eqCurve").classList.toggle("active", !show);
    if (!show) return;
    const bars = r.candles,
        lo = Math.min(...bars.map(x => +x[3])),
        hi = Math.max(...bars.map(x => +x[2])),
        step = 770 / bars.length;
    const y = v => 228 - (v - lo) / (hi - lo || 1) * 186;
    let marks = 0;
    const candles = bars.map(([ts, o, h, l, c, vol, end], i) => {
        const x = 84 + step * (i + .5),
            color = +c >= +o ? "#4bdab0" : "#f56c85";
        const events = r.trades.flatMap(t => [...(t.entry >= ts && t.entry <= end ? [{
            buy: t.side === 1,
            text: t.side === 1 ? "开多" : "开空",
            price: t.buy
        }] : []), ...(t.exit >= ts && t.exit <= end ? [{
            buy: t.side === -1,
            text: t.reason,
            price: t.sell
        }] : [])]);
        marks += events.length;
        return `<g><title>${timeStr(ts)}　开 ${short(o)}　高 ${short(h)}　低 ${short(l)}　收 ${short(c)} ${events.map(e=>e.text+" @ "+short(e.price)).join(" / ")}</title>
 <path stroke="${color}" d="M${x} ${y(h)}V${y(l)}"/><rect x="${x-step*.34}" y="${Math.min(y(o),y(c))}" width="${step*.68}" height="${Math.max(1,Math.abs(y(o)-y(c)))}" fill="${color}"/>
 ${events.map(e=>`<path transform="translate(${x} ${e.buy?y(l)+4:y(h)-4}) scale(1 ${e.buy?1:-1})" d="M0 0L-4 8H4Z" fill="${e.buy?'#62efa9':'#ff88a2'}"/>`).join("")}</g>`
    }).join("");
    const grid = Array.from({
        length: 5
    }, (_, i) => `<path d="M84 ${42+46.5*i}H854" stroke="#233443"/><text x="74" y="${46+46.5*i}" text-anchor="end">${short(+(hi-(hi-lo)*i/4).toPrecision(6))}</text>`).join("");
    $("markChart").innerHTML = `<svg class="stChart" viewBox="0 0 880 276">${grid}${candles}<text x="85" y="265">${timeStr(bars[0][0]).slice(0,16)}</text><text x="850" y="265" text-anchor="end">${timeStr(bars.at(-1)[6]).slice(0,16)}</text></svg><p class="stExplain">最近 ${bars.length} 根已收盘 K 线 · ${marks} 个成交标记 · <span class="pos">▲ 买入</span>　<span class="neg">▼ 卖出</span>　悬停查看成交与价格</p>`
}
