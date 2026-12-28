"""No real accounts, quotes or APIs. Exercise the public and local paper-only boundary."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import margin
import market
import paper
from market import SafeError

BTC, ETH = market.SYMBOLS[:2]
START = 1760000000000


def quote(t=START, sym=BTC, mark=100, qty=10000, seq=1, due=None):
    return {
        "mark": dict(symbol=sym, markPrice=mark, time=t, lastFundingRate=.0001,
                     nextFundingTime=due or START+28800000),
        "depth": dict(E=t, T=t, lastUpdateId=seq,
                      asks=[[mark,qty],[mark*1.001,qty]],
                      bids=[[mark*.999,qty],[mark*.998,qty]])
    }


class MarginTests(TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for change in (patch.object(paper,"FILE",Path(self.tmp.name)/"ledger.json"),
                       patch.object(market,"DEMO_FEED",object()),
                       patch.object(margin,"now",return_value=START)):
            self.clock=change.start()
            self.addCleanup(change.stop)
        self.feed={BTC:quote()}
        self.r=self.call("view")

    def call(self,action="view",sym=BTC,**params):
        body=dict(action=action,symbol=sym,feed=self.feed,
                  version=self.r["version"] if hasattr(self,"r") else "")
        body.update(params)
        self.r=margin.handle(body)
        return self.r

    def enter(self,**opts):
        return self.call("order",**(dict(stake=100,lev=5,side=1)|opts))

    def step(self,t,mark=100,**args):
        self.clock.return_value=t
        self.feed[BTC]=quote(t,mark=mark,**(dict(seq=t)|args))
        return self.call()

    def test_virtual_account_is_separate_and_idempotent(self):
        version=self.r["version"]
        r=self.enter()
        self.assertEqual(r["positions"][0]["qty"],5)
        self.assertAlmostEqual(r["metrics"]["wallet"],9999.75)
        self.assertAlmostEqual(r["metrics"]["free"],9899.75)
        self.assertFalse(paper.FILE.exists())
        with self.assertRaises(SafeError):
            self.enter(version=version)
        self.call("close",pct=25)
        self.assertEqual(self.r["positions"][0]["qty"],3.75)
        with self.assertRaises(SafeError):
            self.call("reset")
        self.assertFalse(self.call("reset",confirm=True)["positions"])

    def test_shared_depth_partial_and_weighted_price(self):
        self.feed[BTC]=quote(qty=1)
        r=self.enter()
        self.assertAlmostEqual(r["positions"][0]["entry"],100.05)
        self.assertAlmostEqual(r["events"][0]["slip"],5)
        self.assertEqual(r["orders"][0]["remaining"],3)
        self.assertEqual(self.call()["positions"][0]["qty"],2)
        self.step(START+2000,qty=4)
        self.assertEqual(self.r["positions"][0]["qty"],5)
        self.assertFalse(self.r["orders"])

    def test_order_delay_and_tranches(self):
        self.enter(count=2,gap=3,delay=500)
        self.assertFalse(self.r["positions"])
        self.step(START+400)
        self.assertFalse(self.r["positions"])
        self.step(START+500)
        self.assertEqual(self.r["positions"][0]["qty"],2.5)
        self.step(START+3499)
        self.assertEqual(len(self.r["orders"]),1)
        self.step(START+3500)
        self.assertEqual(self.r["positions"][0]["qty"],5)

    def test_entry_without_collateral_is_rejected(self):
        with self.assertRaises(SafeError):
            self.enter(stake=10000)
        self.enter(stake=6000,kind="limit",price=80)
        with self.assertRaises(SafeError):
            self.enter(stake=4000)
        o=self.r["orders"][0]
        self.call("cancel",id=o["id"])
        self.assertEqual(self.r["metrics"]["pending"],0)

    def test_stale_crossed_and_malformed_depth_block_matching(self):
        self.enter(kind="limit",price=90)
        for bad in (quote(t=START-15500),quote(sym=ETH),quote(mark=float("nan"))):
            self.feed={BTC:bad}
            self.assertIsNone(self.call()["quote"])
        self.feed={BTC:quote()}
        self.feed[BTC]["depth"]["asks"][0][0]=99
        self.assertIsNone(self.call()["quote"])
        self.assertFalse(self.r["positions"])
        with self.assertRaises(SafeError):
            self.enter()
        self.step(START+500,mark=89)
        self.assertEqual(len(self.r["positions"]),1)

    def test_trigger_waits_for_cross(self):
        self.enter(kind="stop",price=105)
        self.assertFalse(self.step(START+1000,104)["positions"])
        self.assertEqual(self.step(START+2000,106)["positions"][0]["entry"],106)

    def test_trailing_and_oco_cancel_other_orders(self):
        self.enter(count=2,gap=60)
        self.call("protect",stop=96,take=110,trail=2)
        self.step(START+500,108)
        self.step(START+1000,105)
        self.assertFalse(self.r["positions"])
        self.assertFalse(self.r["orders"])
        self.assertIn("追踪止损",self.r["events"][0]["title"])
        self.assertGreater(self.r["metrics"]["wallet"],10000)

    def test_short_take_profit_with_depth_remainder(self):
        self.enter(side=-1)
        self.call("protect",stop=110,take=90)
        self.step(START+1000,89,qty=1)
        self.assertEqual(self.r["positions"][0]["qty"],3)
        self.assertEqual(self.r["orders"][0]["title"],"保护止盈")
        self.step(START+3000,95)
        self.assertFalse(self.r["positions"])

    def test_isolated_liquidation_has_loss_cap(self):
        p=self.enter(lev=10)["positions"][0]
        self.assertAlmostEqual(p["liq"],90/(1-margin.MAINT))
        self.step(START+2000,40)
        self.assertFalse(self.r["positions"])
        self.assertAlmostEqual(self.r["metrics"]["wallet"],9899.5)
        self.assertIn("模拟强平",self.r["events"][0]["title"])

    def test_collateral_transfer_does_not_create_money(self):
        before=self.enter()
        after=self.call("collateral",amount=200)
        self.assertEqual(after["metrics"]["equity"],before["metrics"]["equity"])
        self.assertAlmostEqual(before["metrics"]["free"]-after["metrics"]["free"],200)
        self.assertLess(after["positions"][0]["liq"],before["positions"][0]["liq"])
        with self.assertRaises(SafeError):
            self.call("collateral",amount=10000)
        self.call("close")
        self.assertAlmostEqual(self.r["metrics"]["wallet"],self.r["metrics"]["free"])

    def test_cross_excludes_isolated_collateral(self):
        self.enter(mode="cross",stake=5000,lev=4)
        self.feed[ETH]=quote(sym=ETH)
        self.enter(sym=ETH,stake=4500)
        self.step(START+1000,70)
        self.assertEqual([p["symbol"] for p in self.r["positions"]],[ETH])
        self.assertGreaterEqual(self.r["metrics"]["wallet"],4500)
        self.assertEqual(self.r["metrics"]["free"],0)

    def test_confirmed_funding_once_at_published_mark(self):
        due=START+10000
        self.feed[BTC]=quote(due=due)
        self.enter()
        self.step(due-1)
        self.assertEqual(self.r["metrics"]["funding"],0)
        self.step(due+1000)
        self.assertEqual(self.r["requests"][BTC],due)
        self.feed[BTC]["rates"]=[dict(symbol=BTC,fundingTime=due,fundingRate=.01,markPrice=105)]
        self.call()
        self.assertAlmostEqual(self.r["metrics"]["funding"],-5.25)
        self.assertEqual(self.r["positions"][0]["initial"],94.75)
        self.assertFalse(self.r["requests"])
        self.assertEqual(self.call()["metrics"]["funding"],-5.25)

    def test_delayed_funding_after_flat_uses_original_quantity(self):
        due=START+2000
        self.feed[BTC]=quote(due=due)
        self.enter(side=-1)
        self.step(due+200)
        self.call("close")
        self.assertTrue(self.r["requests"])
        self.assertFalse(self.r["positions"])
        self.feed[BTC]["rates"]=[dict(symbol=BTC,fundingTime=due,fundingRate=.01,markPrice=102)]
        self.assertAlmostEqual(self.call()["metrics"]["funding"],5.1)
        self.assertFalse(self.r["requests"])

    def test_client_quotes_ignored_by_local_server(self):
        own={BTC:quote(mark=110)}
        with patch.object(market,"DEMO_FEED",None),patch.object(margin,"fetch_public",return_value=own):
            self.assertEqual(self.call()["quote"]["mark"],110)

    def test_same_book_cannot_refill_on_duplicate_request(self):
        self.feed[BTC]=quote(qty=1)
        self.enter()
        self.feed[BTC]=quote(qty=1000)
        self.assertEqual(self.call()["orders"][0]["remaining"],3)
        self.feed[BTC]=quote(qty=1000,seq=2)
        self.assertFalse(self.call()["orders"])

    def test_funding_boundary_move_and_wrong_pair(self):
        self.enter()
        self.step(START+100,due=START+5000)
        self.assertEqual(self.r["positions"][0]["due"],START+5000)
        self.step(START+5001)
        self.feed[BTC]["rates"]=[dict(symbol=ETH,fundingTime=START+5000,fundingRate=.01,markPrice=105)]
        self.assertIn(BTC,self.call()["requests"])
        self.assertEqual(self.r["metrics"]["funding"],0)
        with self.assertRaises(SafeError):
            self.enter()

    def test_invalid_modes_and_numbers(self):
        for kw in (dict(side=True),dict(lev=25),dict(lev=1.5),dict(mode="other"),dict(count=0),
                   dict(delay=float("inf")),dict(kind="stop",price=98),dict(stake=float("nan"))):
            with self.assertRaises(SafeError):
                self.enter(**kw)
        self.assertNotIn("lev",self.r["metrics"])
        self.assertFalse(self.call()["positions"])
