"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {indicators,distribution,depthSide,inBar,zoomWindow,fresh,triggered}=require("./web/terminal.js");

function bars(count,d=1){
    return Array.from({length:count},(_,i)=>{
        const c=100+i*d;
        return [i*60,c,c+1,c-1,c,500,(i+1)*60-1];
    });
}
test("indicator warm-up, volatility and monotone series",()=>{
    const r=indicators(bars(42));
    assert.equal(r.rsi[13],null);
    assert.equal(r.rsi[14],100);
    assert.equal(r.k[7],null);
    assert.equal(r.k[8],(100+90)/3);
    assert.equal(r.d[8],(100+r.k[8])/3);
    assert.equal(r.j[8],3*r.k[8]-2*r.d[8]);
    assert.equal(r.mid[18],null);
    assert.equal(r.mid[19],109.5);
    assert.equal(r.upper[19],109.5+2*Math.sqrt(33.25));
    assert.equal(r.lower[19],109.5-2*Math.sqrt(33.25));
    assert.equal(r.atr[12],null);
    assert.ok(Math.abs(r.atr[13]-2)<1e-12);
    assert.equal(r.dif.at(-1),r.fast.at(-1)-r.slow.at(-1));
    assert.equal(r.hist.at(-1),2*(r.dif.at(-1)-r.dea.at(-1)));
    assert.equal(indicators(bars(30,-1)).rsi.at(-1),0);
});
test("constant bars remain finite and changing future bars does not change history",()=>{
    const constant=indicators(bars(30,0));
    assert.equal(constant.rsi.at(-1),50);
    assert.equal(constant.k.at(-1),50);
    assert.equal(constant.hist[0],0);
    const short=indicators(bars(23)),long=indicators(bars(120));
    for(const [k,v] of Object.entries(short))assert.deepEqual(v,long[k].slice(0,23));
});
test("volume profiles retain both endpoints and handle a constant price",()=>{
    const trade=(p,d,q)=>[0,10,p,q,d,p*q];
    const fills=[trade(100,"BUY",2),trade(101,"SELL",4),trade(101,"BUY",1)];
    const rows=distribution(fills,4);
    assert.equal(rows.at(-1).buy,200);
    assert.equal(rows[0].buy,101);
    assert.equal(rows[0].sell,404);
    assert.equal(distribution(fills.slice(1)).length,1);
    assert.equal(distribution([]).length,0);
});
test("depth uses cumulative quantity and rejects crossed level ordering",()=>{
    assert.deepEqual(depthSide([["10","2"],["9","4"]],false).map(r=>r.total),[2,6]);
    assert.equal(depthSide([[1,4],[2,3]],false),null);
    assert.equal(depthSide([[1,1],[1,4]],true),null);
    assert.equal(depthSide([[1,NaN]],false),null);
});
test("linked candles and cursor anchored zoom respect boundaries",()=>{
    assert.equal(inBar(bars(3),59),0);
    assert.equal(inBar(bars(3),60),1);
    assert.equal(inBar(bars(3),180),-1);
    assert.deepEqual(zoomWindow(120,80,10,40,.5),{size:40,offset:30});
    assert.deepEqual(zoomWindow(120,80,0,300,.3),{size:120,offset:0});
});
test("alerts cannot be triggered by stale, future or invalid prices",()=>{
    const a={up:true,value:100},r={ts:100000,price:100};
    assert.ok(triggered(a,r,100100));
    assert.ok(triggered({...a,up:false},{...r,price:90},100100));
    assert.equal(triggered(a,{...r,price:80},100100),false);
    assert.equal(triggered(a,{...r,stale:true},100000),false);
    assert.equal(triggered(a,{...r,price:NaN},100000),false);
    assert.equal(fresh(r,200000),false);
    assert.equal(fresh(r,0),false);
});
