"""Offline integration tests for the research workflow, monitoring and public snapshots."""
import datetime
import io
import json
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import agent
import arena
import desk
import discovery
import market
import paper
import server
import telemetry as log
import workspace
from market import SafeError
from test_strategy import CFG, sample


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        stack=ExitStack()
        self.addCleanup(stack.close)
        self.root=Path(stack.enter_context(tempfile.TemporaryDirectory()))
        stack.enter_context(patch.object(log,"DB",None))
        stack.enter_context(patch.object(paper,"FILE",self.root/"ledger.json"))
        stack.enter_context(patch.object(arena,"FILE",self.root/"strategies.json"))
        log.init(self.root/"research.sqlite3")

    def test_daily_model_and_report_limits_and_legacy_settings(self):
        d=workspace.read()
        self.assertEqual(d["prefs"]["maxCalls"],1000)
        d["prefs"]["maxCalls"]=40
        del d["reports"]
        d.update(calls=999, cost=2)
        workspace.write(d)
        usage=workspace.preferences({})
        self.assertEqual((usage["prefs"]["maxCalls"], usage["cost"]), (1000, 2))
        self.assertEqual((usage["reports"],usage["reportLimit"]), (0,1000))
        with workspace.meter({"model":"offline"},{}):
            pass
        with self.assertRaisesRegex(SafeError,"模型调用次数上限"):
            with workspace.meter({"model":"offline"},{}):
                self.fail("expected quota gate")
        workspace.reserve_report()
        d=workspace.read()
        self.assertEqual((d["calls"],d["reports"]),(1000,1))
        d["day"]="2000-01-01"
        workspace.write(d)
        usage=workspace.preferences({})
        self.assertEqual((usage["calls"], usage["reports"]), (0,0))
        for limit in (0, 12, 40):
            workspace.preferences(dict(prefs={"maxCalls":limit},action="save"))
            self.assertEqual(workspace.read()["prefs"]["maxCalls"],limit)
        with self.assertRaises(SafeError):
            workspace.settings({"maxCalls":1001})

    def test_meter_reserves_before_dispatch(self):
        prefs=dict(maxCalls=1,inRate=4,outRate=8)
        workspace.preferences(dict(prefs=prefs,action="save"))
        def echo(config,messages,tools,system,event):
            log.usage(event,{"usage":{"prompt_tokens":20,"completion_tokens":40}})
            return {"content":"hi"}
        with patch.object(agent,"_request",side_effect=echo) as req:
            cfg=dict(key="private-credential",model="offline")
            agent.send(cfg,[])
            with self.assertRaises(SafeError):
                agent.send(cfg,[])
            self.assertEqual(req.call_count,1)
        d=workspace.read()
        self.assertEqual(d["reported"],1)
        self.assertAlmostEqual(d["cost"],.0004)
        self.assertNotIn("private-credential",json.dumps(d))

    def test_cost_gate_and_invalid_settings(self):
        for bad in ({"size":0},{"maxCost":5},{"maxCalls":2.5},{"dayLoss":-1},{"maxDD":float("nan")},{"key":"x"}):
            with self.assertRaises(SafeError):
                workspace.settings(bad)
        workspace.preferences(dict(prefs=dict(maxCost=.001,inRate=1,outRate=1),action="save"))
        with workspace.meter({"model":"test"},dict(input=500,output=500)):
            with workspace.meter({"model":"test"},{}):
                pass
        self.assertEqual(workspace.read()["calls"],2)
        with self.assertRaises(SafeError):
            with workspace.meter({"model":"test"},{}):
                pass

    def test_adaptation_never_crosses_pairs(self):
        for _ in range(2):
            desk.memories(dict(symbol="ETHUSDT",passed=False,text="hold",net=-2))
        self.assertFalse(workspace.preferences({})["memory"]["adapted"])
        body=dict(symbol="ETHUSDT")
        self.assertEqual(workspace.preferences(body)["memory"]["size"],15)
        self.assertEqual(workspace.preferences(dict(body,action="save",prefs=dict(adapt=False)))["memory"]["size"],30)

    def test_benchmark_requires_explicit_model_confirmation(self):
        with patch.object(agent,"send",side_effect=AssertionError):
            with self.assertRaises(SafeError):
                workspace.benchmark({"config":{"model":"x"}})
            r=server.handle_api("/api/benchmark",{})
        self.assertEqual(len(r["trials"]),4)
        self.assertTrue(r["stable"])
        self.assertEqual(r["accuracy"],100)
        self.assertEqual(len(workspace.read()["bench"]),1)

    def test_mcp_is_public_only(self):
        names=[x["name"] for x in workspace.tools({})["definitions"]]
        self.assertIn("price_trend",names)
        with self.assertRaises(SafeError):
            workspace.tools(dict(name="account_review"))
        with self.assertRaises(SafeError):
            workspace.tools(dict(name="unknown"))

    def test_equities_long_only_skip_today(self):
        dates=[datetime.date.today()-datetime.timedelta(days=i) for i in range(155,-1,-1)]
        rows=[[str(d),20,21,22,19,200] for d in dates]
        for code in ("sh600519","sz000001","usAAPL.OQ","usKO.N"):
            r=workspace.stocks(dict(code=code,bars=rows))
            self.assertIn(r["count"],(154,155,156))
            self.assertEqual(r["last"],21)
            self.assertEqual(len(r["curve"]),r["count"]-25)
        for b in (dict(code="http://bad",bars=rows),dict(code="sz000001",bars=rows[::-1])):
            with self.assertRaises(SafeError):
                workspace.stocks(b)

    def test_repair_only_when_enabled(self):
        for allowed in (False,True):
            key="run"+str(allowed)
            params=dict(symbols=["BTCUSDT"],kinds=["ma"],spec=CFG,news=False,repair=allowed)
            job={"data":{"id":key,"started":log.ms(),"plan":params,"steps":[],"kind":"experiment"},"stop":discovery.threading.Event()}
            def bars(sym,tf,count):
                if count>200:
                    raise SafeError("当前可用的已收盘历史样本仅有 200 根，请缩短范围。")
                return sample(200)
            with patch.dict(discovery.ACTIVE,{key:job}),patch("research.bars",side_effect=bars):
                discovery.work(key,None)
            data=job["data"]
            self.assertEqual(data["status"],"完成" if allowed else "失败")
            if allowed:
                self.assertEqual(data["results"][0]["spec"]["count"],200)
                self.assertIn("repair",[x["tool"] for x in data["steps"]])

    def test_replay_never_contains_access_data(self):
        data=json.loads((server.WEB/"case.json").read_text(encoding="utf8"))
        self.assertEqual(len(data["calls"]),5)
        self.assertTrue(data["blocks"])
        self.assertNotIn("proof",data)
        self.assertTrue(data["tools"])
        self.assertLess(data["end"],data["finished"])

    def test_intro_example_matches_the_recorded_decision(self):
        case=json.loads((server.WEB/"case.json").read_text(encoding="utf8"))
        self.assertEqual(case["choice"]["symbol"],"ETHUSDT")
        self.assertEqual(case["choice"]["kind"],"ma")
        self.assertGreater(case["full"]["net"],0)
        self.assertLess(case["validation"]["net"],case["validation"]["matched"])
        self.assertLess(case["validation"]["net"],0)
        self.assertLess(case["stress"]["net"],case["validation"]["net"])
        self.assertFalse(case["eligible"])
        self.assertEqual(case["verdict"],"暂缓自动模拟")
