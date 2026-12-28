"""Cross-sectional causality checks and a paper basket with no external requests."""
import json
import math
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import engine
import market
import paper
import quantlab as q
from market import SafeError


def sample(j,n=200):
    start = 1_768_000_000_000
    prices = [100+j*3+math.sin(i/(3+j))*4+math.cos(i/9+j)*3+.03*i for i in range(n+1)]
    return [[start+i*3600000, a,max(a,b)+.1,min(a,b)-.1,b,100+j+i%9,
             start+(i+1)*3600000-1] for i,(a,b) in enumerate(zip(prices,prices[1:]))]


class QuantlabTests(unittest.TestCase):
    def setUp(self):
        scope = ExitStack()
        self.addCleanup(scope.close)
        self.enter = scope.enter_context
        self.path = Path(self.enter(tempfile.TemporaryDirectory()))
        self.enter(patch.object(paper,"FILE",self.path/"ledger.json"))
        self.enter(patch.object(q.log,"DB",None))
        self.enter(patch.object(q,"RUNS",{}))
        self.data = [sample(j) for j in range(q.N)]
        self.rates = [None]*q.N
        self.p = q.settings({"count":200})
        self.now = self.data[0][-1][6]+2000
        self.enter(patch.object(q.log,"ms",return_value=self.now))
        self.enter(patch.object(q.research,"bars",side_effect=lambda sym,*_:
                                self.data[market.SYMBOLS.index(sym)]))
        self.quote = dict(bid="99",ask="101",mark="100",bidQty=1000,askQty=1000,
                          time=self.now,markTime=self.now)
        self.enter(patch.object(q.paper,"fresh_quotes",return_value=self.quote))

    def test_settings_and_synchronized_close(self):
        for raw in ({"count":2000},{"period":"5h"},{"factors":[50,50]},{"mix":[40,10,50,True]},
                    {"policy":"all"},{"exposure":101},{"drawLimit":0},{"band":.1}):
            with self.assertRaises(SafeError):
                q.settings(raw)
        self.data[2][-1][6]+=1
        with self.assertRaises(SafeError):
            q.aligned(self.p)

    def test_funding_is_asof_or_rejected(self):
        rows = self.data[0]
        items = [dict(symbol="BTCUSDT",fundingTime=r[6],fundingRate=0.0001*i)
                 for i,r in enumerate(rows)]
        y = q.funding_curve(items,rows,"BTCUSDT")
        self.assertEqual(y[40],items[39]["fundingRate"])
        with self.assertRaises(SafeError):
            q.funding_curve(items[:20],rows,"BTCUSDT")
        with self.assertRaises(SafeError):
            q.funding_curve(items,rows,"DOGEUSDT")

    def test_ties_and_constant_factors(self):
        tie = q.allocation([9,8,8,7,1,3],2)
        self.assertEqual(tie,[.5,.25,.25,0,0,0])
        self.assertEqual(q.composite([[1] for _ in range(6)],[100]),[50]*6)
        rows=[self.data[0]]*q.N
        r,_ = q.study(rows,self.rates,self.p)
        for f in r["factors"]:
            self.assertIsNone(f["icir"])
            self.assertEqual(f["n"],0)
            self.assertEqual(f["groups"],[None,None,None])

    def test_model_frozen_before_holdout_and_signal_is_causal(self):
        first = q.signals(self.data,self.rates,self.p)
        cut = first["cut"]
        for j in range(q.N):
            for bar in self.data[j][cut+8:]:
                bar[1:5] = [x*1.15 for x in bar[1:5]]
        after = q.signals(self.data,self.rates,self.p)
        self.assertEqual(first["model"],after["model"])
        for i in range(cut-1,cut+8):
            self.assertEqual(first["targets"][i],after["targets"][i])
        self.assertGreater(len(first["model"][1]),0)
        self.assertEqual(first["train"],(cut-21)*q.N)

    def test_wallet_cash_conservation_and_drawdown_stop(self):
        w = q.fresh_wallet()
        p = dict(self.p,policy="signal",exposure=100)
        prices = [100]*q.N
        target = [1,0,0,0,0,0]
        q.rebalance(w,p,target,prices,self.now)
        self.assertGreaterEqual(w["cash"],0)
        self.assertAlmostEqual(q.mark(w,prices)+w["fees"]+w["slippage"],engine.START)
        q.rebalance(w,p,target,prices,self.now+1)
        self.assertEqual(w["batches"],1)
        q.rebalance(w,p,target,[75]*q.N,self.now+2)
        self.assertTrue(w["halted"])
        self.assertFalse(any(w["qty"]))
        self.assertEqual(w["orders"][0]["why"],"回撤熔断")

    def test_clock_and_weight_drift(self):
        target = [.5,0,0,0,0,0]
        w = q.fresh_wallet()
        q.rebalance(w,self.p,target,[100]*6,self.now)
        q.rebalance(w,self.p,target,[130]*6,self.now+1)
        self.assertEqual(w["batches"],1)
        q.rebalance(w,self.p,target,[130]*6,self.now+12*3600000)
        self.assertEqual(w["batches"],2)
        q.rebalance(w,dict(self.p,policy="band"),target,[200]*6,self.now+13*3600000)
        self.assertEqual(w["batches"],3)

    def test_attribution_reconciles_to_final_equity(self):
        r = q.handle(dict(p=self.p))
        self.assertEqual(r["start"],r["trainEnd"]+1)
        self.assertAlmostEqual(sum(r["attribution"]),r["stats"]["equity"]-engine.START)
        self.assertAlmostEqual(sum(x[1] for x in r["phases"]),sum(r["attribution"]))
        self.assertLessEqual(sum(x["weight"] for x in r["ranking"]),self.p["exposure"]+1e-7)
        self.assertEqual(len(r["factors"]),5)
        self.assertEqual(len(r["curve"]),61)
        self.assertEqual(r["model"]["test"],60*q.N)
        json.dumps(r,allow_nan=False)

    def test_recompute_saved_versions_on_identical_bars(self):
        r = q.handle(dict(p=self.p))
        data = q.handle(dict(action="save",run=r["run"],name="A",net=999))
        self.assertEqual(data["versions"][0]["stats"],r["stats"])
        self.assertTrue((self.path/"quantlab.json").exists())
        c = q.handle(dict(action="compare",run=r["run"],version=1))
        self.assertAlmostEqual(c["base"]["net"],c["other"]["net"])
        self.assertEqual(c["start"],r["start"])
        self.assertEqual(c["end"],r["end"])
        with self.assertRaises(SafeError):
            q.handle(dict(action="save",run="bogus"))

    def test_forward_requires_confirmation_and_fresh_quotes(self):
        r = q.handle(dict(p=self.p))
        b = dict(action="forward",run=r["run"])
        with self.assertRaises(SafeError):
            q.handle(b)
        self.quote["markTime"] = self.now-20000
        with self.assertRaises(SafeError):
            q.handle(dict(b,confirm=True))
        self.assertIsNone(q.load_state()["forward"])
        self.quote["markTime"] = self.now
        f = q.handle(dict(b,confirm=True))["forward"]
        self.assertGreater(f["wallet"]["fills"],0)
        self.assertFalse(paper.FILE.exists())
        self.assertNotIn("model",f)
        second = q.handle(dict(action="forward",id=f["id"]))["forward"]
        self.assertEqual(f["wallet"]["fills"],second["wallet"]["fills"])
        self.assertTrue(q.handle(dict(action="pause",id=f["id"]))["forward"]["paused"])
        with self.assertRaises(SafeError):
            q.handle(dict(action="forward",id=f["id"]))

    def test_approval_bound_to_closed_sample(self):
        r = q.handle(dict(p=self.p))
        self.data[1][-2][5]+=10
        with self.assertRaises(SafeError):
            q.handle(dict(action="forward",run=r["run"],confirm=True))
        self.assertIsNone(q.load_state()["forward"])
