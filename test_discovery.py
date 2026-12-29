"""Isolated checks for intent, experiments and non-trading telemetry."""

import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import arena
import designer
import discovery
import engine
import telemetry as log
import workspace
from market import SafeError
from test_strategy import CFG, sample


class ResearchCases(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(log, "DB", None))
        self.path = Path(tmp.name) / "log.db"
        log.init(self.path)
        self.enterContext(patch.object(arena, "FILE", Path(tmp.name) / "ledger.json"))
        self.params = {
            "spec": CFG,
            "symbols": ["BTCUSDT", "ETHUSDT"],
            "kinds": list(engine.NAMES),
        }

    def finish(self, item):
        for _ in range(400):
            if item["id"] not in discovery.ACTIVE:
                return discovery.get(item)
            time.sleep(0.015)
        self.fail("study did not terminate")

    def test_only_new_valid_experiments_consume_report_quota(self):
        d = workspace.read()
        d["reports"] = 999
        workspace.write(d)
        with self.assertRaises(SafeError):
            discovery.start({"plan": dict(self.params, symbols=[])})
        with patch("research.bars", return_value=sample()):
            out = self.finish(discovery.start({"plan": self.params}))
        self.assertEqual(out["status"], "完成")
        self.assertEqual(discovery.get(out)["id"], out["id"])
        with self.assertRaisesRegex(SafeError, "研报任务已达 1000"):
            discovery.start({"plan": self.params})
        self.finish(discovery.start({"kind":"eval"}))
        usage = workspace.read()
        self.assertEqual((usage["reports"], usage["calls"]), (1000, 0))

    def test_intent_examples(self):
        result = self.finish(discovery.start({"kind": "eval"}))
        self.assertEqual(len(result["evaluation"]), 14)
        self.assertTrue(all(x["match"] for x in result["evaluation"]))
        self.assertFalse(arena.FILE.exists())

    def test_explicit_fields_override_model(self):
        with patch(
            "designer.agent.send",
            return_value={
                "content": '{"side":"short","kind":"combo","size":80,"stop":5}'
            },
        ):
            out = designer.draft(
                {
                    "spec": CFG,
                    "text": "只做多，不做空。只用MACD，不考虑RSI和成交量。仓位从30%改到10%，不要止损。",
                    "config": {"format": "zhipu"},
                }
            )
        p = out["spec"]
        self.assertEqual(
            (p["side"], p["size"], p["kind"], p["stop"]), ("long", 10, "macd", 0)
        )
        self.assertEqual(out["changes"]["size"], [CFG["size"], 10])

    def test_negation_with_cap(self):
        p = designer.draft({"text": "BTC 止损不要超过3%，不要做空", "spec": CFG})[
            "spec"
        ]
        self.assertEqual((p["stop"], p["side"]), (3, "long"))
        with self.assertRaises(SafeError):
            designer.draft({"text": "仓位10%或20%", "spec": CFG})

    def test_markets(self):
        for mode in ("trend", "range", "adaptive"):
            p = dict(CFG, regime=mode)
            bars = sample()
            self.assertEqual(
                engine.targets(bars, p)[:200], engine.targets(bars[:200], p)
            )
        with self.assertRaises(SafeError):
            engine.spec(dict(CFG, regime="unknown"))

    def test_halt_overrides_underlying_signal(self):
        prices = [100 + i for i in range(40)] + [100 + i for i in range(80)]
        bars = [
            [i * 3600000, x, x, x, x, 1, (i + 1) * 3600000 - 1]
            for i, x in enumerate(prices)
        ]
        p = dict(engine.DEFAULT, period="1h", maxDD=5, size=30, count=120)
        r = engine.simulate(bars, p)
        self.assertEqual(r["rawSignal"], "持有多头")
        self.assertEqual(r["signal"], "空仓观察")
        self.assertEqual(r["riskState"], "最大回撤熔断")
        self.assertAlmostEqual(r["matched"], r["baseline"] * 0.3, places=3)
        self.assertTrue(all(row[4] == 10000 for row in r["curve"]))

    def test_training_no_holdout_leak(self):
        rows = sample()
        key = "offline"
        with patch.dict(discovery.ACTIVE, {key: {"stop": threading.Event()}}):
            args = (key, rows, CFG, ["ma", "macd", "rsi"], 210)
            first = discovery.screen(*args)
            for r in rows[210:]:
                r[4] *= 3
            self.assertEqual(first, discovery.screen(*args))

    def test_flat_market_rejects_all(self):
        rows = sample()
        for x in rows:
            x[1:5] = [10, 10, 10, 10]
        with patch("research.bars", return_value=rows):
            out = self.finish(discovery.start({"plan": self.params}))
        self.assertEqual(out["status"], "完成")
        self.assertEqual(out["passed"], 0)
        self.assertTrue(all(r["reasons"] for r in out["results"]))
        self.assertFalse(arena.FILE.exists())
        self.assertEqual(log.load(out["id"])["message"], out["message"])

    def test_single_retry_and_failure(self):
        with (
            patch("research.bars", side_effect=SafeError("断线")) as fn,
            patch("discovery.time.sleep", return_value=None),
        ):
            plan = dict(self.params, symbols=["ETHUSDT"])
            key = "test_retry"
            with (
                patch.dict(
                    discovery.ACTIVE,
                    {
                        key: {
                            "stop": threading.Event(),
                            "data": {"id": key, "started": log.ms(), "steps": []},
                        }
                    },
                ),
                self.assertRaises(SafeError),
            ):
                discovery.experiment(key, plan)
            self.assertEqual(fn.call_count, 2)

    def test_cancel(self):
        gate = threading.Event()
        started = threading.Event()

        def blocked(*args):
            started.set()
            gate.wait(3)
            return sample()

        with patch("research.bars", side_effect=blocked):
            item = discovery.start({"plan": self.params})
            self.assertTrue(started.wait(2))
            discovery.get({"id": item["id"], "cancel": True})
            gate.set()
            r = self.finish(item)
        self.assertEqual(r["status"], "已取消")
        self.assertEqual(r["results"], [])
        self.assertFalse(arena.FILE.exists())

    def test_plan(self):
        p = discovery.plan(
            {
                **self.params,
                "text": "对比 BTC 和 ETH 最近 90 天，1 小时，震荡行情，仓位 25%，最大回撤限制 10%",
            }
        )
        self.assertEqual(p["symbols"], ["BTCUSDT", "ETHUSDT"])
        self.assertEqual(p["spec"]["regime"], "range")
        self.assertEqual(p["spec"]["count"], 2160)
        p = discovery.plan({**self.params, "text": "扫描全市场，自动切换策略"})
        self.assertEqual(len(p["symbols"]), 6)
        self.assertEqual(p["spec"]["regime"], "adaptive")

    def test_no_key_in_saved_eval(self):
        with patch(
            "designer.model_fields", side_effect=SafeError("secret-test-value")
        ) as fn:
            res = self.finish(
                discovery.start(
                    {
                        "kind": "eval",
                        "compare": True,
                        "config": {"key": "secret-test-value"},
                    }
                )
            )
        self.assertEqual(fn.call_count, 1)
        self.assertNotIn("secret-test-value", json.dumps([res, log.journal()]))
        self.assertTrue(res["evaluation"][-1]["unavailable"])

    def test_real_token_mapping(self):
        with log.span("测试", "LLM") as info:
            log.usage(info, {"usage": {"prompt_tokens": 12, "completion_tokens": 7}})
        self.assertEqual(log.journal()[0]["input"], 12)
        self.assertEqual(log.journal()[0]["output"], 7)
        with log.span("测试", "LLM"):
            pass
        self.assertIsNone(log.journal()[0]["input"])


if __name__ == "__main__":
    unittest.main()
