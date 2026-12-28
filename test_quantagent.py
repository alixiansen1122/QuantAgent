"""Offline test fixtures never appear in the application."""

import json
import unittest
from decimal import Decimal
from unittest.mock import patch

import agent
import market
import mcp_server
import server
from analysis_tools import flow, stats, trend


class Tests(unittest.TestCase):
    def setUp(self):
        self.header = ",".join(market.CSV_COLS) + "\n"
        self.record = "BTCUSDT,2025-01-01 10:10:10,BUY,100,1,2,3,USDT"
        self.ledger = market.import_csv(self.header + self.record)
        self.snapshot = {
            "ts": 1700000000000,
            "received": 1700000001000,
            "symbol": "BTCUSDT",
            "period": "15m",
            "price": "100.00",
            "high": "104",
            "low": "98",
            "turnover": "98765",
            "pct": "-1",
            "funding": "0.0001",
            "mark": "99.9",
            "stale": False,
            "bars": [[i, 1, 1, 1, 100, 1, i + 1] for i in range(25)]
            + [[26, 1, 1, 1, 90, 1, 27], [27, 1, 1, 1, 1, 1, 1800000000000]],
            "tape": [
                ["2", 1000, "1", "1", "BUY", "20"],
                ["1", 999, "1", "1", "SELL", "80"],
            ],
        }

    def test_decimal_and_excluded_assets(self):
        ledger = market.import_csv(
            self.header
            + self.record
            + "\nETHUSDT,2025-01-01 10:10:11,SELL,100,1,0.01,0.001,BNB"
        )
        s = stats(ledger["rows"])
        self.assertEqual(Decimal(s["net"]), Decimal("-0.99"))
        self.assertEqual(s["fees"]["BNB"], "0.001")
        self.assertEqual(s["draw"], "1")
        self.assertEqual(s["flips"], 1)

    def test_missing_invalid_and_duplicate_values(self):
        for row in [
            self.record.replace(",3,", ",,"),
            self.record.replace(",3,", ",NaN,"),
            self.record.replace("BUY", "ERROR"),
            self.record.replace("2025", "2099"),
        ]:
            with self.assertRaises(market.SafeError):
                market.import_csv(self.header + row)
        with self.assertRaises(market.SafeError):
            market.import_csv(
                "id," + self.header + "a," + self.record + "\na," + self.record
            )

    def test_exchange_csv(self):
        data = market.import_csv(
            "Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Fee Coin,Realized Profit\n2025-01-01 02:10:10,BTCUSDT,BUY,100,1,100,3,USDT,2"
        )
        self.assertEqual(data["rows"], self.ledger["rows"])

    def test_closed_bars_only(self):
        tr = trend(self.snapshot)
        self.assertEqual(tr["已收盘根数"], 26)
        self.assertEqual(Decimal(tr["收盘价最大回撤%"]), 10)
        self.assertEqual(Decimal(flow(self.snapshot)["买入额占比%"]), 20)

    def test_stdio_and_private_isolation(self):
        with patch("market.fetch", side_effect=AssertionError):
            calls = mcp_server.run_tools(
                {"market": self.snapshot}, ["market_quote", "trade_flow"]
            )
        self.assertEqual(calls[0]["facts"]["最新价"], "100.00")
        public = [t["name"] for t in mcp_server.definitions(None)]
        self.assertNotIn("account_review", public)
        self.assertTrue(
            mcp_server.dispatch(
                {"id": 2, "method": "tools/call", "params": {"name": "account_review"}},
                None,
            )["result"]["isError"]
        )

    def test_model_tools_and_guard(self):
        first = {
            "role": "assistant",
            "tool_calls": [
                {
                    "type": "function",
                    "id": "t1",
                    "function": {"name": "market_quote", "arguments": "{}"},
                }
            ],
        }
        for answer, mode in [
            ("最新价 100 USDT", "test"),
            ("价格为 1234567 USDT", "本地计算"),
        ]:
            with patch("agent.send", side_effect=[first, {"content": answer}]) as send:
                result = agent.ask("查价格", self.snapshot, None, {"model": "test"})
                self.assertEqual(result["mode"], mode)
                self.assertEqual(send.call_count, 2)
                self.assertNotIn("1234567", result["answer"])

    def test_anthropic_path(self):
        with patch(
            "agent.send",
            side_effect=[
                [{"type": "tool_use", "id": "t", "name": "price_trend", "input": {}}],
                [{"type": "text", "text": "最大回撤 10%"}],
            ],
        ):
            result = agent.ask(
                "回撤", self.snapshot, None, {"model": "test", "format": "anthropic"}
            )
            self.assertEqual(result["mode"], "test")
            self.assertEqual(result["tools"][0]["name"], "price_trend")

    def test_account_privacy_default(self):
        with patch("agent.send", side_effect=AssertionError) as send:
            res = server.handle_api(
                "/api/ask",
                {
                    "question": "手续费",
                    "personal": True,
                    "rows": self.ledger["rows"],
                    "config": {"model": "test"},
                },
            )
            send.assert_not_called()
            self.assertNotIn("curve", res["tools"][0]["facts"])
            self.assertIn("USDT", res["answer"])

    def test_private_routes_get_only(self):
        requests = []

        def stub(req):
            requests.append(req)
            return []

        with (
            patch("market.public", return_value={"serverTime": 1700000000000}),
            patch("market.fetch", side_effect=stub),
        ):
            result = market.account("BTCUSDT", "x" * 20, "y" * 20)
        self.assertEqual(len(requests), 2)
        self.assertEqual({r.get_method() for r in requests}, {"GET"})
        self.assertEqual(
            {r.full_url.split("?")[0] for r in requests},
            {
                market.BASE + "/fapi/v1/userTrades",
                market.BASE + "/fapi/v3/positionRisk",
            },
        )
        self.assertNotIn("y" * 20, json.dumps(result))
        with self.assertRaises(market.SafeError):
            market.signed_read("v1/order", "", "", 0)

    def test_offline_cache_is_flagged(self):
        with (
            patch.dict(market._recent, {("BTCUSDT", "15m"): self.snapshot}, clear=True),
            patch("market.public", side_effect=market.SafeError("offline")),
        ):
            self.assertTrue(market.load_market("BTCUSDT", "15m")["stale"])

    def test_local_no_unsupported_claims(self):
        for text in ["为什么下跌", "我的成交", "未来走势"]:
            with self.assertRaises(market.SafeError):
                agent.ask(text, self.snapshot, None, None)
        with self.assertRaises(market.SafeError):
            market.validate("AAA", "15m")


if __name__ == "__main__":
    unittest.main()
