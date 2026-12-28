/* Produce a stand-alone report with inline vector graphics and no remote scripts. */
$("exportMarket").onclick = () => {
    if (!m) return toast("请先获取公开行情");
    const bars = m.bars.filter(b => b[6] < m.received);
    const t = m.trend,
        f = m.flow;
    const series = bars.map(b => +b[4]),
        lo = Math.min(...series),
        hi = Math.max(...series);
    const points = series.map((v, i) => [i * 800 / (series.length - 1), 165 - 145 * (v - lo) / (hi - lo || 1)].map(n => n.toFixed(2)).join(",")).join(" ");
    const ratio = +f["买入额占比%"];
    const parts = bars.slice(-6).reverse().map(b => "<tr>" + [timeStr(b[6]).slice(5), ...b.slice(1, 5).map(price), short(b[5])].map(v => "<td>" + esc(v) + "</td>").join("") + "</tr>").join("");
    const title = base() + "/USDT 永续合约行情复盘";
    const report = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
 *{box-sizing:border-box}body{margin:0;background:#edf2f4;font:14px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;color:#142438;font-variant-numeric:tabular-nums}
 main{max-width:980px;margin:28px auto;background:white;padding:42px;border-top:6px solid #119c7b}header,section,.row{display:flex;justify-content:space-between;align-items:center;gap:15px;flex-wrap:wrap}
 header{color:#08785e;font-weight:700;font-size:17px}h1{font-size:26px;margin:23px 0 4px}h2{font-size:17px;margin:24px 0 6px}p{margin:6px 0 14px}
 small,footer,.row{font-size:12px;color:#587087}section{background:#f1f7f6;border-radius:10px;padding:17px 22px}b{font-size:21px;display:block}.neg{color:#bd3952}.pos{color:#057960}
 svg{display:block;width:100%;height:auto}.ratio{height:8px;border-radius:5px;overflow:hidden;background:#d65b72;margin:8px 0}.ratio div{background:#109576;height:100%}
 table{width:100%;border-collapse:collapse;text-align:right;white-space:nowrap;font:13px/1.6 Consolas,"Microsoft YaHei",monospace}td,th{padding:7px;border-bottom:1px solid #e1e9eb}td:first-child,th:first-child{text-align:left}th{background:#eef3f7}
 footer{margin-top:20px;border-top:1px solid #cedbdf;padding-top:12px}@media(max-width:720px){main{padding:18px;margin:0}section>div{width:45%}b{font-size:17px}}
 @media print{main{margin:0;padding:0}body{background:white}@page{margin:1.3cm}*{print-color-adjust:exact}}
 </style></head><body><main>
 <header>QuantAgent <small>Binance USDⓈ-M　/　历史快照　/　UTC+8</small></header>
 <h1>${title}</h1><p>${timeStr(m.ts)}　行情快照，金额均以 USDT 计。数据来自公开市场，不含个人成交。</p>
 <section>${metric("最新价格",price(m.price))}${metric("24 小时涨跌",signed(m.pct)+"%",sign(m.pct))}${metric("区间收盘价回撤",num(t["收盘价最大回撤%"])+"%") }${metric("最近资金费率",num(+m.funding*100,6)+"%")}</section>
 <h2>${period} 收盘价走势</h2><p>最近 ${bars.length} 根已收盘 K 线首尾变化 ${signed(t["区间变化%"])}%。末根收盘价 ${price(series.at(-1))}，MA7 为 ${price(t.MA7)}，MA25 为 ${price(t.MA25)}。</p>
 <svg viewBox="0 0 800 187" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#0c9c75" stop-opacity=".22"/><stop offset="100%" stop-color="#0c9c75" stop-opacity=".01"/></linearGradient></defs>
 <path d="M0 20H800 M0 92H800 M0 165H800" stroke="#dce5eb" stroke-dasharray="4 4"/><polygon fill="url(#fade)" points="0,180 ${points} 800,180"/><polyline fill="none" stroke="#078a6b" stroke-width="2.2" points="${points}"/></svg>
 <div class="row"><span>${timeStr(bars[0][6])}</span><span>收盘范围　${price(lo)} 至 ${price(hi)}</span><span>${timeStr(bars.at(-1)[6])}</span></div>
 <h2>最近 ${m.tape.length} 笔公开成交</h2>
 <div class="ratio"><div style="width:${ratio}%"></div></div>
 <div class="row"><span>主动买入　${num(f["主动买入额"])}　${num(ratio,1)}%</span><span>主动卖出　${num(f["主动卖出额"])}　${num(100-ratio,1)}%</span></div>
 <small>${esc(f["开始时间"])} 至 ${esc(f["结束时间"])}。按成交额统计，短时间内的成交分布不代表全天。</small>
 <h2>最近六根已收盘 K 线</h2><div style="overflow:auto"><table><thead><tr><th>收盘时间</th><th>开</th><th>高</th><th>低</th><th>收</th><th>成交量 (${base()})</th></tr></thead><tbody>${parts}</tbody></table></div>
 <footer>数据来自 Binance USDⓈ-M REST API 的 ticker/24hr、klines、trades、premiumIndex。各接口独立采样。最大回撤按每根收盘价相对区间内此前最高收盘价的最大跌幅计算。图表与文字由本地程序生成，仅作历史数据分析。</footer></main></body></html>`;
    download("QuantAgent-" + symbol + "-" + period + "-" + m.ts + ".html", report, "text/html")
};
