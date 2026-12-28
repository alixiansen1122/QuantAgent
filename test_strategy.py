"""No live APIs, tokens or user files are used in these tests."""

import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import arena
import designer
import engine
import research
import team
from market import SafeError

TS = 1760000000000
CFG = dict(
    engine.DEFAULT, count=300, side="both", size=20, maxDD=10, dayLoss=5, stop=2, take=4
)


def sample(n=300):
    values = [100 + math.sin(i / 4) * 3 + math.sin(i / 20) * 5 for i in range(n)]
    return [
        [
            TS + i * 900000,
            x,
            x + 1,
            x - 1,
            x,
            200 + math.cos(i / 3) * 10,
            TS + (i + 1) * 900000 - 1,
        ]
        for i, x in enumerate(values)
    ]


def quote(price=100, ts=TS):
    return {
        "ask": price + 0.01,
        "bid": price - 0.01,
        "mark": price,
        "time": ts,
        "markTime": ts,
        "bidQty": 1000,
        "askQty": 1000,
    }


class EngineTests(unittest.TestCase):
    def test_all_signals_are_prefix_invariant(self):
        rows = sample()
        for k in engine.NAMES:
            p = dict(CFG, kind=k)
            targets = engine.targets(rows, p)
            for cut in (50, 100, 231):
                self.assertEqual(targets[:cut], engine.targets(rows[:cut], p), k)
            b = engine.simulate(rows, p)
            self.assertAlmostEqual(
                b["curve"][-1][1], 10000 + sum(t["net"] for t in b["trades"]), places=3
            )
            self.assertTrue(all(t["exit"] >= t["entry"] for t in b["trades"]))

    def test_holdout_not_used_to_choose_parameters(self):
        rows = sample()
        test = engine.optimize(rows, CFG)
        for x in rows[210:]:
            x[1:5] = [v * 2 for v in x[1:5]]
        change = engine.optimize(rows, CFG)
        self.assertEqual(test["ranked"], change["ranked"])
        self.assertEqual(test["choice"], change["choice"])
        self.assertEqual(test["validation"]["start"], rows[210][0])

    def test_short_gain_with_fees(self):
        a = engine.account()
        p = dict(CFG, slip=0)
        engine.transact(a, p, -1, 100, TS, "open")
        self.assertLess(a["qty"], 0)
        self.assertEqual(engine.protective(a, p, 95, 104, 100)[0], "止损")
        result = engine.transact(a, p, 0, 90, TS + 1, "end")
        self.assertTrue(0 < result["net"] < 200)
        self.assertAlmostEqual(a["wallet"], 10000 + result["net"], places=5)

    def test_reject_invalid(self):
        for invalid in (
            {"size": 101},
            {"fast": 25},
            {"kind": "python"},
            {"dayLoss": 0},
            {"maxDD": 0},
            {"fee": float("nan")},
            {"side": "auto"},
        ):
            with self.assertRaises(SafeError):
                engine.spec({**CFG, **invalid}, True)

    def test_natural_language(self):
        p = designer.draft(
            {
                "text": "ETH 15分钟，MACD、RSI 和成交量，双向 12/26，最近90天，仓位30%，止损2%，手续费0.05%",
                "spec": CFG,
            }
        )["spec"]
        self.assertEqual(
            (
                p["symbol"],
                p["kind"],
                p["period"],
                p["count"],
                p["side"],
                p["fast"],
                p["slow"],
                p["size"],
                p["fee"],
            ),
            ("ETHUSDT", "combo", "15m", 8640, "both", 12, 26, 30, 5),
        )
        self.assertEqual(p["stop"], 2)
        with self.assertRaises(SafeError):
            designer.draft({"text": "BTC ETH 开仓"})

    def test_model_draft_or_fallback(self):
        for text, expected in [
            ('{"kind":"factor"}', "factor"),
            ('{"cmd":"buy"}', "ma"),
            ('{"fast":-2}', "ma"),
        ]:
            with patch("agent.send", return_value={"content": text}):
                r = designer.draft({"text": "创建策略", "config": {"model": "demo"}})
            self.assertEqual(r["spec"]["kind"], expected)
            self.assertNotIn("cmd", r["spec"])

    def test_agent_uses_selected_parameters(self):
        p = dict(CFG, kind="boll", fast=8, slow=41)
        with patch("research.bars", return_value=sample()):
            out = team.strategy_agent(p["symbol"], p["period"], None, p)
        self.assertEqual(out["facts"]["spec"], p)
        self.assertIn("8/41", out["text"])

    def test_paginated_history(self):
        data = sample(1940)

        def fetch(_route, **kw):
            return [x for x in data if x[0] <= kw.get("endTime", TS + 9999999999)][
                -kw["limit"] :
            ]

        with (
            patch("research.public", side_effect=fetch),
            patch.dict(research._CACHE, clear=True),
            patch("research.clock", return_value=data[-1][6] - 1),
        ):
            rows = research.bars("BTCUSDT", "15m", 1860)
        self.assertEqual(len(rows), 1860)
        self.assertEqual(rows[-1], data[-2])


class ArenaTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(arena, "FILE", Path(tmp.name) / "runs.json"))
        self.enterContext(patch.dict(arena.CHECKS, clear=True))
        self.enterContext(patch("research.bars", return_value=sample()))

    def deploy(self):
        trial = arena.validate(CFG)
        req = {"spec": CFG, "proof": trial["proof"]}
        key = arena.create(req)["id"]
        with self.assertRaises(SafeError):
            arena.create(req)
        return arena.read()[key]

    def active(self):
        r = self.deploy()
        arena.control({"id": r["id"], "version": 0, "cmd": "start"})
        return arena.read()[r["id"]]

    def test_tamper_and_expiration(self):
        trial = arena.validate(CFG)
        with self.assertRaises(SafeError):
            arena.create({"spec": dict(CFG, kind="rsi"), "proof": trial["proof"]})
        with (
            patch("arena.now", return_value=arena.now() + 2000000),
            self.assertRaises(SafeError),
        ):
            arena.create({"spec": CFG, "proof": trial["proof"]})
        self.assertEqual(arena.read(), {})

    def test_pause_and_restart(self):
        r = self.active()
        r2 = self.deploy()
        self.assertEqual(arena.read()[r2["id"]]["status"], "paused")
        with patch("arena.threading.Thread"):
            arena.startup()
        self.assertEqual(arena.read()[r["id"]]["status"], "paused")
        with self.assertRaises(SafeError):
            arena.control({"cmd": "start", "id": r["id"], "version": 0})

    def test_book_isolation_and_bar_idempotence(self):
        a, b = self.active(), self.active()
        for target in (1, 1, -1):
            arena.tick(a, quote(), (TS - 1, target), TS)
        self.assertEqual(len(a["orders"]), 1)
        self.assertGreater(a["account"]["qty"], 0)
        self.assertFalse(b["account"]["qty"])
        self.assertEqual(b["account"]["wallet"], 10000)
        with self.assertRaises(SafeError):
            arena.tick(a, quote(), (TS + 3, -1), TS + 30000)
        self.assertEqual(len(a["orders"]), 1)

    def test_pause_keeps_protection(self):
        a = self.active()
        arena.tick(a, quote(), (TS - 1, 1), TS)
        a["status"] = "paused"
        arena.tick(a, quote(96), None, TS)
        self.assertFalse(a["account"]["qty"])
        self.assertEqual(a["orders"][0]["reason"], "止损")
        a["status"] = "running"
        arena.tick(a, quote(96, TS + 100), (TS + 80, 1), TS + 100)
        self.assertFalse(a["account"]["qty"])

    def test_halt_and_retry(self):
        r = self.active()
        arena.tick(r, quote(), (TS - 1, 1), TS)
        with self.assertRaises(SafeError):
            arena.tick(r, dict(quote(40), bidQty=0.001), None, TS)
        self.assertEqual(r["status"], "halted")
        self.assertTrue(r["pending"])
        arena.tick(r, quote(40), None, TS)
        self.assertFalse(r["account"]["qty"])
        self.assertIn("熔断", r["account"]["halt"])

    def test_seven_roles_check_evidence_before_deploy(self):
        tape = [[1, TS, 100, 1, "BUY", 100]]
        snapshot = {
            "bars": sample(),
            "period": "15m",
            "received": TS + 900000000,
            "funding": "0.00015",
            "stale": False,
            "tape": tape,
        }
        account = {
            "positions": {},
            "rows": [],
            "quote": None,
            "equity": None,
            "available": "10000",
            "wallet": "10000",
        }
        with (
            patch("market.load_market", return_value=snapshot),
            patch("paper.handle", return_value=account),
            patch("research.news", return_value={"items": [], "unavailable": []}),
        ):
            out = team.collaborate(
                {"symbol": "BTCUSDT", "period": "15m", "spec": CFG, "extended": True}
            )
        self.assertEqual(len(out["agents"]), 7)
        self.assertTrue(all(i["tool"] != "unavailable" for i in out["agents"]))
        self.assertIsNone(out["plan"])

    def test_race(self):
        t = arena.race(CFG)
        self.assertEqual(len(t["items"]), 7)
        self.assertEqual(len({r["start"] for r in t["items"]}), 1)
        self.assertFalse(arena.read())


if __name__ == "__main__":
    unittest.main()
