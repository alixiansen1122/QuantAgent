import json
import tempfile
import unittest
from decimal import Decimal as D
from pathlib import Path
from unittest.mock import patch

import agent
import market
import paper


class PaperTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        ledger = patch.object(paper, "FILE", Path(self.tmp.name) / "test.json")
        ledger.start()
        self.addCleanup(ledger.stop)
        self.s = paper.initial(False)
        paper.save(self.s)
        self.quote = {
            "bid": "99",
            "ask": "100",
            "mark": "99.50",
            "time": paper.clock(),
            "markTime": paper.clock(),
            "askQty": "500",
            "bidQty": "500",
        }
        quotes = patch("paper.fresh_quotes", return_value=self.quote)
        self.quotes = quotes.start()
        self.addCleanup(quotes.stop)

    def take(self, action="long", stake="1000"):
        r = paper.handle(
            {
                "action": action,
                "version": self.s["version"],
                "symbol": "BTCUSDT",
                "stake": stake,
            }
        )
        self.s = r
        return r

    def test_mark_price_and_fees(self):
        opened = self.take()
        self.assertEqual(D(opened["floating"]), -5)
        self.assertEqual(D(opened["equity"]), D("9994.5"))
        self.assertEqual(opened["rows"][-1]["price"], "100")
        closed = self.take("close")
        self.assertEqual(closed["rows"][-1]["price"], "99")
        self.assertEqual(D(closed["stats"]["net"]), D("-10.995"))
        self.assertEqual(D(closed["scenarios"][2]["net"]), D(closed["stats"]["net"]))
        self.assertEqual(D(closed["scenarios"][0]["net"]), D(-10))
        self.assertEqual(paper.handle({})["version"], closed["version"])

    def test_short_and_no_duplicate_submit(self):
        ver = self.s["version"]
        opened = self.take("short", "990")
        self.assertEqual(opened["rows"][0]["price"], "99")
        with self.assertRaises(market.SafeError):
            paper.handle({"action": "close", "version": ver})
        self.assertEqual(len(paper.read_state()["rows"]), 1)
        closed = self.take("close")
        self.assertEqual(closed["rows"][1]["price"], "100")
        self.assertEqual(D(closed["stats"]["gross"]), -10)

    def test_reject_insufficient_depth_or_funds(self):
        with self.assertRaises(market.SafeError):
            self.take(stake="10000")
        self.quote["askQty"] = "0.01"
        with self.assertRaises(market.SafeError):
            self.take()
        self.assertFalse(paper.read_state()["rows"])

    def test_offline_no_execution(self):
        self.take()
        self.quotes.side_effect = market.SafeError("offline")
        self.assertIsNone(paper.handle({})["equity"])
        with self.assertRaises(market.SafeError):
            self.take("close")
        self.assertIn("BTCUSDT", paper.read_state()["positions"])

    def test_replay_is_deterministic(self):
        data = {
            "bars": [[i, 100, 100, 100, "100", 10, i + 1] for i in range(100)],
            "received": 100,
        }
        with patch("paper.load_market", return_value=data):
            a = self.take("replay")
        self.assertEqual(len(a["rows"]), 5)
        self.assertEqual(a["rows"][-1]["time"], 91)
        self.assertTrue(all(r["evidence"]["source"] == "15m 已收盘" for r in a["rows"]))
        self.assertTrue(paper.summary(a["version"])["模拟账户"])

    def test_zhipu_preset_cannot_change_host_or_switch_to_paid_model(self):
        cfg = {
            "format": "zhipu",
            "url": "https://invalid.example",
            "key": "unit-test",
            "model": "other",
        }
        with patch("agent.urllib.request.build_opener") as builder:
            result = builder.return_value.open.return_value.__enter__.return_value
            result.read.return_value = b'{"choices":[{"message":{"content":"OK"}}]}'
            reply = agent.send(cfg, [{"role": "user", "content": "test"}])
            req = builder.return_value.open.call_args.args[0]
            self.assertEqual(reply["content"], "OK")
            self.assertEqual(json.loads(req.data)["model"], "glm-4.7-flash")
            self.assertEqual(
                req.full_url, "https://open.bigmodel.cn/api/paas/v4/chat/completions"
            )


if __name__ == "__main__":
    unittest.main()
