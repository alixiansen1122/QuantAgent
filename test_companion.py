"""Offline checks for the narrow, single-account market-data channel."""
import json
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import arena
import cloud_feed
import cloud_server as cloud
import companion
import keepalive
import margin
import market
import paper
import quantlab
from market import SafeError
from test_margin import BTC, ETH, START, quote


class PairingTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.clock=stack.enter_context(patch.object(companion,"now",return_value=START))
        self.key="a"*32
        self.other="b"*32
        self.v=SimpleNamespace(profile=SimpleNamespace(sync=Mock(),error=""),pending=0,
            last=cloud.time.monotonic(),companion=companion.Grant(),folder=SimpleNamespace(name="."),
            run=Mock(return_value={"ok":True}))
        stack.enter_context(patch.object(cloud,"SESSIONS",{self.key:self.v}))

    def manage(self,action="pair"):
        return cloud.route("/api/companion",dict(action=action),self.key,signed=True)

    def redeem(self,code):
        return cloud.route("/api/uplink",dict(code=code),"")

    def test_registered_browser_only(self):
        for key,local,signed in [(self.other,False,True),(self.key,True,True),(self.key,False,False)]:
            with self.assertRaises(SafeError):
                cloud.route("/api/companion",dict(action="pair"),key,local,signed)
        self.v.last=cloud.time.monotonic()-cloud.IDLE-1
        with self.assertRaises(SafeError):
            self.manage()

    def test_single_use_and_no_other_apis(self):
        code=self.manage()["code"]
        grant=self.redeem(code)
        with self.assertRaises(SafeError):
            self.redeem(code)
        self.assertNotIn(code,json.dumps(self.manage("status")))
        token=grant["token"]
        for path in ("/api/paper","/api/margin","/api/deploy","/api/quantlab","/api/companion"):
            with self.assertRaises(SafeError):
                cloud.route(path,dict(action="order"),token,signed=True)
        for extra in ({"action":"buy"},{"config":{}},{"id":self.other},{"_feed":[]},{"command":"reset"}):
            with self.assertRaises(SafeError):
                cloud.route("/api/uplink",dict(extra,token=token),"")
        self.assertFalse(self.v.run.called)
        cloud.route("/api/uplink",dict(token=token,quotes={}),self.other)
        self.v.run.assert_called_once_with("/api/uplink",{"quotes":{}})
        self.assertEqual(self.v.pending,0)
        self.assertNotIn(token,json.dumps(self.manage("status")))
        self.manage("revoke")
        with self.assertRaises(SafeError):
            cloud.route("/api/uplink",dict(token=token),"")

    def test_expiry_and_session_removal(self):
        code=self.manage()["code"]
        self.clock.return_value+=121000
        with self.assertRaises(SafeError):
            self.redeem(code)
        grant=self.redeem(self.manage()["code"])
        self.clock.return_value+=121000
        self.assertFalse(self.manage("status")["active"])
        with self.assertRaises(SafeError):
            cloud.route("/api/uplink",dict(token=grant["token"]),"")
        grant=self.redeem(self.manage()["code"])
        cloud.SESSIONS.clear()
        with self.assertRaises(SafeError):
            cloud.route("/api/uplink",dict(token=grant["token"]),"")

    def test_absolute_lifetime(self):
        grant=self.redeem(self.manage()["code"])
        self.assertEqual(grant["expires"]-START,8*3600000)
        self.clock.return_value=grant["expires"]
        self.v.companion.last=grant["expires"]-100
        self.assertFalse(self.manage("status")["active"])


class FeedTests(unittest.TestCase):
    def setUp(self):
        stack=ExitStack()
        self.addCleanup(stack.close)
        self.enter=stack.enter_context
        folder=Path(self.enter(tempfile.TemporaryDirectory()))
        for obj,name,value in (
            (paper,"FILE",folder/"ledger.json"),(arena,"FILE",folder/"strategies.json"),
            (market,"DEMO_FEED",cloud_feed),(cloud_feed,"_books",{}),
            (cloud_feed,"_history",{}),(arena,"WAKE",Mock()),
        ):
            self.enter(patch.object(obj,name,value))
        for obj,name in ((paper,"clock"),(margin,"now"),(companion,"now")):
            self.enter(patch.object(obj,name,return_value=START))

    def test_push_no_new_positions_or_account_data(self):
        self.assertFalse(companion.requirements()["symbols"])
        r=companion.push(dict(action="order",quotes={BTC:quote()}))
        self.assertFalse(paper.FILE.exists())
        self.assertFalse(margin.path().exists())
        self.assertEqual(r["received"],0)
        self.assertFalse(cloud_feed._books)

    def test_active_subscription_validates_depth_and_price(self):
        initial=margin.handle(dict(action="view",symbol=BTC,feed={BTC:quote()}))
        position=margin.handle(dict(action="order",symbol=BTC,stake=100,side=1,lev=5,
            feed={BTC:quote()},version=initial["version"]))
        self.assertTrue(position["positions"])
        stale=companion.push(dict(quotes={BTC:quote(START-20000)}))
        self.assertEqual(stale["received"],0)
        message=companion.push(dict(quotes={BTC:quote(),ETH:quote(sym=ETH)}))
        self.assertEqual(message["received"],1)
        self.assertNotIn(ETH,cloud_feed._books)
        self.assertEqual(message["subscriptions"]["symbols"],[BTC])
        self.assertEqual(float(paper.fresh_quotes(BTC)["ask"]),100.0)
        for private in ("wallet","positions","qty","version","model"):
            self.assertNotIn(private,json.dumps(message))

    def test_subscription_minimization_and_pause(self):
        arena.write({"A":dict(status="running",p=dict(symbol=BTC,period="1h",count=300)),
                     "B":dict(status="running",p=dict(symbol=BTC,period="1h",count=500))})
        self.assertEqual(companion.requirements()["history"],[[BTC,"1h",500]])
        f=dict(id="confirmed",p=quantlab.DEFAULT,wallet=quantlab.fresh_wallet(),
               asof=START-30000,paused=True,revision=1)
        quantlab.store_state({"forward":f,"versions":[]})
        with patch.object(quantlab,"forward") as forward:
            self.assertFalse(companion.advance())
            forward.assert_not_called()
            f["paused"]=False
            quantlab.store_state({"forward":f,"versions":[]})
            self.assertEqual(len(companion.requirements()["history"]),6)
            self.assertTrue(companion.advance())
            forward.assert_called_once_with({"id":"confirmed","funding":None})

    def test_service_restart_never_resumes_basket(self):
        quantlab.store_state({"forward":{"paused":False,"revision":1},"versions":[]})
        with patch.object(market,"DEMO_FEED",None),patch.object(companion,"WATCHER",None),\
                patch.object(companion.threading,"Thread"):
            companion.startup()
        updated=quantlab.load_state()["forward"]
        self.assertTrue(updated["paused"])
        self.assertEqual(updated["revision"],2)

    def test_client_does_not_accept_arbitrary_destinations(self):
        with patch.object(margin,"local_fetch") as fetch:
            with self.assertRaises(SafeError):
                keepalive.collect({"symbols":["https://example.org"]})
            with self.assertRaises(SafeError):
                keepalive.Collector().pending({"history":[[BTC,"not-period",200]]})
            fetch.assert_not_called()

    def test_isolated_worker_has_only_empty_subscriptions_initially(self):
        profile=SimpleNamespace(restore=Mock(),sync=Mock(),error="")
        visitor=cloud.Visitor(profile)
        self.addCleanup(visitor.close)
        reply=visitor.run("/api/uplink",{})
        self.assertEqual(reply["subscriptions"]["symbols"],[])
        self.assertEqual(reply["received"],0)
