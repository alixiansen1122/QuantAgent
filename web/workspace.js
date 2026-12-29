"use strict";
(() => {
    const spaces={terminal:"交易终端",flow:"AI 投研",radar:"市场雷达",quantlab:"组合研究",margin:"合约模拟",tools:"调用监控",showcase:"历史回放"};
    let active="",cycle=0;
    window.leaveWorkspace=()=>{
        if(!active)return;
        const old=active;
        active="";cycle++;
        window.workspaceName="";
        window["leave"+old[0].toUpperCase()+old.slice(1)]?.();
        $(old+"Page").hidden=true;
        $(old+"Page").replaceChildren();
        $(old+"Nav").classList.remove("active");
    };
    window.openWorkspace=key=>{
        if(!Object.hasOwn(spaces,key))return;
        window.leaveDesk();
        active=key;
        cycle++;
        window.workspaceName=spaces[key];
        personal=true;paperMode=false;labSeq++;
        $("labPage").hidden=$("market").hidden=document.querySelector(".columns").hidden=true;
        for(const b of document.querySelectorAll("header button.active"))b.classList.remove("active");
        $(key+"Nav").classList.add("active");
        $(key+"Page").hidden=false;
        notice("");status();window.scrollTo(0,0);
        const current=cycle;
        return ()=>current===cycle;
    };
    for(const key of Object.keys(spaces)){
        $(key+"Nav").onclick=()=>window["open"+key[0].toUpperCase()+key.slice(1)]();
    }
    $("wsMenu").onclick=()=>{
        const links=[...document.querySelectorAll("header nav button,.wsLinks button,#settings,#connect")];
        modal("全部功能",`<div class="wsDirectory">${links.map(b=>`<button class="outline" data-jump="${b.id}">${esc(b.textContent)}</button>`).join("")}</div>`);
        document.querySelectorAll("[data-jump]").forEach(b=>b.onclick=()=>{
            const target=$(b.dataset.jump);
            $("modal").close();target.click();
            if(target.matches("nav button,.wsLinks button"))window.scrollTo(0,0);
        });
    };
    const panel=(title,body,extra="",cls="")=>`<section class="box wsPanel ${cls}"><div class="bar"><h2>${title}</h2>${extra}</div><div class="wsPad">${body}</div></section>`;
    const head=(title,note="",btns="")=>`<div class="wsHead"><div><h1>${title}</h1><div class="hint">${note}</div></div><div class="wsBtns">${btns}</div></div>`;
    const table=(cols,rows)=>`<div class="dScroll"><table><thead><tr>${cols.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    const metrics=data=>`<div class="wsMetrics">${data.map(x=>metric(...x)).join("")}</div>`;
    const cell=(n,d=2,s="%")=>Number.isFinite(n)?`<span class="${sign(n)}">${signed(n,d)}${s}</span>`:"—";
    const jview=(d,t="查看原始结果")=>`<details class="wsDetail"><summary>${esc(t)}</summary><pre>${esc(JSON.stringify(d,null,2))}</pre></details>`;
    const fail=err=>`<div class="warn wsPad">${esc(err.message||err)}</div>`;
    const button=(id,t,c="outline")=>`<button type="button" id="${id}" class="${c}">${t}</button>`;
    function chart(data,labels,colors=["#52e1b3","#ab96fb","#ffbf66"],height=180){
        const nums=data.flat().filter(Number.isFinite);
        if(nums.length<2)return '<p class="hint">样本不足，无法绘图。</p>';
        const lo=Math.min(...nums),hi=Math.max(...nums),dy=(hi-lo)||1;
        const y=v=>12+(height-40)*(hi-v)/dy;
        const tracks=data.map((values,k)=>{
            const pts=values.map((v,i)=>[10+i*586/(values.length-1||1),y(v),i,v]).filter(p=>Number.isFinite(p[3]));
            const list=pts.map(([x,y])=>`${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
            return `<polyline points="${list}" stroke="${colors[k]}" stroke-width="2" fill="none" stroke-linejoin="round"/>`+
                pts.map(([x,y,i,v])=>`<circle cx="${x}" cy="${y}" r="4" fill="transparent"><title>${esc(labels[i])} · ${short(v)}</title></circle>`).join("");
        }).join("");
        return `<svg class="wsChart" viewBox="0 0 692 ${height}" role="img" aria-label="历史序列">${[0,.5,1].map(t=>`<path stroke="var(--edge)" d="M8 ${y(lo+dy*t)}H600" stroke-dasharray="4 4"/><text x="689" text-anchor="end" y="${y(lo+dy*t)+4}">${short(+(lo+dy*t).toPrecision(6))}</text>`).join("")}${tracks}<text x="8" y="${height-4}">${esc(labels[0])}</text><text text-anchor="end" x="598" y="${height-4}">${esc(labels.at(-1))}</text></svg>`;
    }

    // Image-based A4 pages keep CJK glyphs intact without sending reports to an external renderer.
    function makePdf(images){
        const enc=new TextEncoder(),chunks=[],offsets=[0];let size=0;
        const write=src=>{
            const part=typeof src==="string"?enc.encode(src):src;
            chunks.push(part);size+=part.length;
        };
        const obj=(i,raw,stream)=>{
            offsets.push(size);write(`${i} 0 obj\n<< ${raw}${stream?" /Length "+stream.length:""} >>\n`);
            if(stream){write("stream\n");write(stream);write("\nendstream\n")}
            write("endobj\n");
        };
        write("%PDF-1.4\n");
        obj(1,"/Type /Catalog /Pages 2 0 R");
        obj(2,`/Type /Pages /Kids [${images.map((_,i)=>`${3*i+3} 0 R`).join(" ")}] /Count ${images.length}`);
        images.forEach((jpg,i)=>{
            const n=3*i+3;
            obj(n,`/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Fig ${n+1} 0 R >> >> /Contents ${n+2} 0 R`);
            obj(n+1,"/Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode",jpg);
            obj(n+2,"",enc.encode("q 595 0 0 842 0 0 cm /Fig Do Q"));
        });
        const base=size;
        write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
        offsets.slice(1).forEach(pos=>write(`${String(pos).padStart(10,"0")} 00000 n \n`));
        write(`trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${base}\n%%EOF\n`);
        return new Blob(chunks,{type:"application/pdf"});
    }
    function report(task,context={}){
        const images=[],valid=task.results.filter(r=>r.spec&&r.validation);
        if(!valid.length)return toast("暂无已完成的验证结果，请先运行研究。");
        valid.forEach((r,i)=>{
            const canvas=document.createElement("canvas");
            canvas.width=1240;canvas.height=1754;
            const c=canvas.getContext("2d"),p=r.spec,v=r.validation;
            const ink="#132436",green="#007855",red="#ae3850",gray="#53677a";
            function rect(x,y,w,h,bg){c.fillStyle=bg;c.fillRect(x,y,w,h)}
            function text(t,x,y,n=25,color=ink,weight=400,w=1080){
                c.fillStyle=color;c.font=`${weight} ${n}px "Microsoft YaHei","PingFang SC",sans-serif`;c.fillText(String(t),x,y,w);
            }
            function lines(t,x,y,count,width=1050){
                c.font='25px "Microsoft YaHei",sans-serif';
                let line="",n=0;
                for(const ch of String(t)){
                    if(c.measureText(line+ch).width>width){text(line,x,y+38*n++,25,gray);line="";if(n>=count)return}
                    line+=ch;
                }
                if(line)text(line,x,y+38*n,25,gray);
            }
            rect(0,0,1240,1754,"#fff");rect(0,0,1240,216,ink);
            text("QUANTAGENT   /   量化研究报告",80,76,28,"#62e4be",600);
            text(`${p.symbol}   ${stratNames[p.kind]}`,80,162,52,"#fff",700);
            text(`${timeStr(task.started)}   UTC+8`,805,76,23,"#c5d0de");
            text(`${p.period}   ×   ${p.count} 根     ${sideNames[p.side]}     窗口 ${p.fast} / ${p.slow}     仓位 ${p.size}%     费率 / 滑点 ${p.fee} / ${p.slip} bp`,80,280,28);
            text(`验证期   ${timeStr(v.start)}   至   ${timeStr(v.end)}   UTC+8`,80,327,25,gray);
            const values=[["验证收益",v.net],["等仓位持有",v.matched],["压力收益",r.stress.net],["最大回撤",-v.draw]];
            values.forEach(([t,x],j)=>{
                const left=80+j*274;rect(left,375,255,140,"#f0f5f7");text(t,left+16,418,23,gray);
                text(pctText(x),left+16,482,40,x<0?red:green,600);
            });
            text("分段表现   /   净收益率",80,590,32,ink,700);
            const pieces=[["训练期",r.rank?.[0]?.net],...values.slice(0,3)].filter(x=>Number.isFinite(x[1]));
            const max=Math.max(...pieces.map(x=>Math.abs(x[1])),.01);
            pieces.forEach(([label,v],j)=>{
                const y=643+67*j,w=354*v/max;
                text(label,80,y+23);rect(614,y,2,32,"#bac7ce");
                rect(615+Math.min(0,w),y,Math.abs(w),32,v>=0?green:red);
                text(pctText(v),1000,y+23,24,v>=0?green:red);
            });
            text(`风险评估   /   ${r.eligible?"通过历史验证":"未通过历史验证"}`,80,970,32,ink,700);
            lines(`验证期完成 ${v.total} 次往返。止损 ${p.stop}%，止盈 ${p.take}%，日亏上限 ${p.dayLoss}%，回撤上限 ${p.maxDD}%。${r.reasons.join("。")||"满足当前研究筛选条件。启动模拟前仍需独立评审与确认。"}`,80,1028,4);
            text("研究结论与局限",80,1220,32,ink,700);
            const review=context.review;
            lines(review?.spec?.symbol===r.symbol?`${review.verdict}。${review.reasons.join("。")} ${review.chair||""}`:`前 70% 数据筛选候选，后 30% 独立验证。提高交易成本后净收益为 ${pctText(r.stress.net)}。验证不包含资金费、强平或未来市场冲击。`,80,1275,4);
            lines(`数据源为 Binance USDⓈ-M。${r.news?.count!=null?"近期相关新闻 "+r.news.count+" 条，仅作背景。":""}历史研究仅供模拟，结果不代表未来表现。`,80,1474,3);
            rect(80,1625,1080,2,"#c4d1de");text("QuantAgent     /     研究档案",80,1688,22,gray);
            text(`${i+1}  /  ${valid.length}`,1080,1688,22,gray);
            const raw=atob(canvas.toDataURL("image/jpeg",.94).split(",")[1]);
            images.push(Uint8Array.from(raw,ch=>ch.charCodeAt(0)));
        });
        const url=URL.createObjectURL(makePdf(images)),a=document.createElement("a");
        a.href=url;a.download="QuantAgent-"+timeStr(task.started).slice(0,10)+".pdf";a.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
    }
    window.WS={panel,head,table,metrics,cell,jview,fail,button,chart,report};
})();
