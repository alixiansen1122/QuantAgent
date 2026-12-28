"""Offline coverage for the desk, paper-only authorizations and saved profiles."""
import io
import json
import os
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import agent
import arena
import cloud_server
import desk
import engine
import paper
import profiles
import telemetry
from market import SafeError
from test_strategy import CFG, sample


class DeskTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.enter = self.stack.enter_context
        self.folder = Path(self.enter(tempfile.TemporaryDirectory()))
        for obj, name, value in (
            (paper, "FILE", self.folder / "ledger.json"),
            (arena, "FILE", self.folder / "strategies.json"),
            (arena, "CHECKS", {}),
            (telemetry, "DB", None),
            (desk, "APPROVALS", {}),
        ):
            self.enter(patch.object(obj, name, value))
        self.rows = sample()
        self.data = self.enter(patch("research.bars", return_value=self.rows))
        self.enter(patch("telemetry.ms", return_value=self.rows[-1][6] + 2000))
        self.enter(patch("team.news_agent", return_value={"facts":{"missing":False},"text":"ok"}))
        self.enter(patch("paper.fresh_quotes",return_value={}))
        self.p = engine.spec(CFG, True)

    def review(self):
        val = dict(net=2, matched=1, total=6, draw=2, reason="")
        with patch("discovery.validate", return_value=(val, val, dict(val, signal="观望"))):
            return desk.handle("/api/debate", dict(spec=self.p))

    def test_risk_and_fold_boundaries(self):
        r = desk.risk(dict(spec=CFG, weights={"BTCUSDT":70,"ETHUSDT":30}))
        self.assertEqual(r["overlap"], len(self.rows)-CFG["slow"])
        self.assertEqual(r["matrix"][0][1], 1)
        self.assertEqual(len(r["factors"]), 5)
        self.assertEqual(len(r["folds"]), 3)
        self.assertEqual(r["folds"][0]["end"]+1, r["folds"][1]["start"])
        self.assertEqual(r["factors"][0]["n"], 279)
        self.assertGreaterEqual(r["portfolio"]["cvar"], r["portfolio"]["var"])
        self.assertEqual(r["mc"]["interval"], sorted(r["mc"]["interval"]))
        self.assertAlmostEqual(r["strategy"]["net"],engine.simulate(self.rows,self.p)["net"],places=2)
        json.dumps(r,allow_nan=False)

    def test_delayed_series_uses_shared_window(self):
        frames = sample(304)
        self.data.side_effect = lambda s,*_: frames[:300] if s=="BTCUSDT" else frames[4:]
        r = desk.risk(dict(spec=CFG,weights={"BTCUSDT":30,"SOLUSDT":70}))
        self.assertEqual(r["overlap"],296-CFG["slow"])
        self.assertEqual(r["end"],frames[299][6])
        self.assertEqual(r["start"],frames[4+CFG["slow"]-1][6])

    def test_invalid_weights_and_no_overlap(self):
        for w in ({},{"BTCUSDT":True},{"USDT":100},{"BTCUSDT":99},{"BTCUSDT":float("nan")}):
            with self.assertRaises(SafeError):
                desk.risk(dict(spec=CFG,weights=w))
        self.data.side_effect = lambda s,*_: sample(600)[:300] if s=="BTCUSDT" else sample(600)[300:]
        with self.assertRaises(SafeError):
            desk.risk(dict(spec=CFG,weights={"BTCUSDT":20,"ETHUSDT":80}))

    def test_tail_stats_ranks_and_constants(self):
        self.assertEqual(desk.ranks([3,3,1,4]),[1.5,1.5,0,3])
        self.assertIsNone(desk.corr([0,0],[1,2]))
        r = desk.risk_stats([-.1,-.06]+[0]*38,"1h")
        self.assertEqual((r["var"],r["cvar"],r["dd"]),(6,8,15.4))
        self.assertIsNone(r["annual"])
        self.assertEqual(desk.bootstrap([0]*90)["negative"],0)

    def test_confirm_once_and_reuse_memory(self):
        r = self.review()
        self.assertTrue(r["proof"])
        self.assertEqual(self.review()["prev"][0]["title"],r["verdict"])
        body = dict(proof=r["proof"],spec=self.p)
        with self.assertRaises(SafeError):
            desk.automate(body)
        self.assertFalse(arena.read())
        body["confirm"]=True
        k=desk.automate(body)["id"]
        self.assertEqual(arena.read()[k]["status"],"running")
        self.assertFalse(paper.FILE.exists())
        with self.assertRaises(SafeError):
            desk.automate(body)

    def test_changed_parameters_prices_or_expired_review(self):
        body = dict(confirm=True,spec=self.p)
        with self.assertRaises(SafeError):
            desk.automate(dict(body,proof=self.review()["proof"],spec=dict(self.p,fast=6)))
        proof = self.review()["proof"]
        self.rows[0][5]+=1
        with self.assertRaises(SafeError):
            desk.automate(dict(body,proof=proof))
        proof = self.review()["proof"]
        with patch("desk.time.monotonic",return_value=10**12),self.assertRaises(SafeError):
            desk.automate(dict(body,proof=proof))
        self.assertFalse(arena.read())

    def test_stale_or_unavailable_quotes_block_approval(self):
        with patch("paper.fresh_quotes", side_effect=SafeError("stale")):
            self.assertIsNone(self.review()["proof"])
        with patch("telemetry.ms",return_value=self.rows[-1][6]+900001):
            self.assertIsNone(self.review()["proof"])

    def test_models_cannot_override_risk(self):
        with patch("team.interpret",return_value="同意") as llm:
            r=desk.debate(dict(spec=dict(self.p,stop=0),config={"format":"demo"}))
        self.assertEqual(llm.call_count,3)
        self.assertEqual(r["chair"],"同意")
        self.assertIsNone(r["proof"])
        self.assertFalse(arena.read())


class Streams(unittest.TestCase):
    def test_stream_only_emits_answer_text(self):
        calls=[]
        tok=telemetry.OUTPUT.set(calls.append)
        self.addCleanup(telemetry.OUTPUT.reset,tok)
        parts=[{"reasoning_content":"private"},{"content":"甲"},{"content":"乙"}]
        lines=["data: "+json.dumps(dict(choices=[dict(delta=p)])) for p in parts]
        data=io.BytesIO(("\n".join(lines)+"\ndata: [DONE]\n").encode())
        self.assertEqual(agent.get_text(agent.read_stream(data,{},False)),"甲乙")
        self.assertEqual([e["text"] for e in calls],["甲","乙"])
        response=io.BytesIO(b'data: {"delta":{"text":"sample"}}\n')
        self.assertEqual(agent.get_text(agent.read_stream(response,{},True)),"sample")

    def test_stream_error_does_not_become_answer(self):
        with self.assertRaises(SafeError):
            agent.read_stream([b'data: {"error":"provider error"}'],{},False)


class ProfileTests(unittest.TestCase):
    def setUp(self):
        stack=ExitStack()
        self.addCleanup(stack.close)
        self.path=Path(stack.enter_context(tempfile.TemporaryDirectory()))
        stack.enter_context(patch.dict(os.environ,{"QA_PROJECT":""}))
        stack.enter_context(patch.object(profiles,"DB",self.path/"profiles.sqlite3"))
        stack.enter_context(patch.object(profiles,"ATTEMPTS",[]))
        stack.enter_context(patch.object(telemetry,"DB",None))
        stack.enter_context(patch.object(cloud_server,"SESSIONS",{}))
        self.cred=dict(name="test_user",password="a temporary test value")
        self.addCleanup(lambda: [v.close() for v in cloud_server.SESSIONS.values()])

    def test_registration_logout_relogin(self):
        def auth(action,token="",**data):
            return cloud_server.route("/api/profile",dict(action=action,**data),token,local=True)
        r=auth("register",**self.cred)
        key=r["token"]
        self.assertNotIn("digest",r)
        self.assertEqual(auth("status",key)["name"],self.cred["name"])
        with self.assertRaises(SafeError):
            auth("login",**dict(self.cred,password="incorrect password"))
        path=Path(cloud_server.SESSIONS[key].folder.name)
        (path/"memories.json").write_text("[1]",encoding="utf8")
        (path/"ledger.json").write_text("{}",encoding="utf8")
        (path/"ignored.key").write_text("not saved",encoding="utf8")
        telemetry.init(path/"research.sqlite3")
        telemetry.persist(dict(id="test",started=1,status="完成"))
        auth("logout",key)
        with self.assertRaises(SafeError):
            cloud_server.route("/api/memory",{},key,local=True,signed=True)
        key2=auth("login",**self.cred)["token"]
        self.assertNotEqual(key,key2)
        saved=Path(cloud_server.SESSIONS[key2].folder.name)
        self.assertEqual((saved/"memories.json").read_text(),"[1]")
        self.assertTrue((saved/"ledger.json").is_file())
        self.assertFalse((saved/"ignored.key").exists())
        telemetry.init(saved/"research.sqlite3")
        self.assertEqual(telemetry.history()[0]["id"],"test")
        self.assertNotIn(self.cred["password"].encode(),profiles.DB.read_bytes())

    def test_conflicting_writes_do_not_overwrite(self):
        p1=profiles.authenticate(dict(self.cred,action="register"))
        p2=profiles.authenticate(dict(self.cred,action="login"))
        (self.path/"memories.json").write_text("[1]")
        p1.sync(self.path,True)
        (self.path/"memories.json").write_text("[2]")
        with self.assertRaises(SafeError):
            p2.sync(self.path,True)
        self.assertTrue(p2.error)
        self.assertEqual(profiles.store("get",p1.uid)["v"],2)

    def test_limits(self):
        with self.assertRaises(SafeError):
            profiles.authenticate(dict(name="usr",password="short"))
        with self.assertRaises(SafeError):
            profiles.store("save","id",body=" " * 4000001)
