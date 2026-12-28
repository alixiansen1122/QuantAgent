"""Offline checks for the public demo boundary."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import agent
import cloud_feed
import cloud_server as cloud
import market
import pack_cloudbase
import paper


class CloudDemoTests(unittest.TestCase):
    @patch.object(cloud, "TICKETS", {})
    @patch.object(cloud, "SESSIONS", {})
    def test_model_ticket_redeems_once_and_isolates_the_bound_key(self):
        first, other = "a"*32, "b"*32
        secret = "sk-" + "dummy" * 6
        ticket = cloud.route("/api/presenter", {"key": secret}, "")
        self.assertNotIn(secret, str(ticket))
        try:
            result = cloud.route("/api/config", ticket, first)
            self.assertEqual(result, {"zhipu": False, "presenter": True})
            with self.assertRaises(market.SafeError):
                cloud.route("/api/config", ticket, other)
            self.assertFalse(cloud.route("/api/config", {}, other).get("presenter"))
            config = {"format": "presenter", "url": "https://example.org/", "model": "other"}
            owner = cloud.SESSIONS[first]
            bound = cloud.attach_model(owner, "/api/ask", {"config": config})["config"]
            self.assertEqual(bound["key"], secret)
            self.assertEqual(bound["url"], cloud.QWEN["url"])
            self.assertEqual(bound["model"], "qwen-flash")
            self.assertFalse(bound["share"])
            cloud.route("/api/config", {"disconnect": True}, first)
            with self.assertRaises(market.SafeError):
                cloud.attach_model(owner, "/api/model", config)
        finally:
            for v in cloud.SESSIONS.values():
                v.close()

    @patch.object(cloud, "TICKETS", {})
    def test_expired_ticket(self):
        with patch.object(cloud.time, "monotonic", return_value=5):
            ticket = cloud.issue_ticket("sk-" + "a"*24)
        with patch.object(cloud.time, "monotonic", return_value=96):
            with self.assertRaises(market.SafeError):
                cloud.route("/api/config", ticket, "a"*32)
        self.assertEqual(cloud.TICKETS, {})

    @patch.object(market, "DEMO_FEED", cloud_feed)
    @patch.object(cloud_feed, "_books", {})
    def test_only_fresh_session_quotes_can_match(self):
        t = paper.clock()
        quote = {"symbol": "BTCUSDT", "time": t}
        sample = {
            "symbol": "BTCUSDT",
            "mark": dict(quote, markPrice="100", lastFundingRate="0"),
            "book": dict(quote, bidPrice="99", askPrice="101", bidQty="2", askQty="3"),
        }
        with self.assertRaises(market.SafeError):
            paper.fresh_quotes("BTCUSDT")
        cloud_feed.ingest([sample])
        self.assertEqual(float(paper.fresh_quotes("BTCUSDT")["ask"]), 101)
        with patch.object(paper, "clock", return_value=t + 16000):
            with self.assertRaises(market.SafeError):
                paper.fresh_quotes("BTCUSDT")

    @patch.object(cloud_feed, "_live", {})
    def test_backup_market_always_marked_stale(self):
        data = {"tick": {}, "mark": {}, "trades": [], "15m": []}
        with patch.object(cloud_feed, "archive", return_value=data):
            self.assertTrue(cloud_feed.snapshot("BTCUSDT", "15m")[-1])

    def test_bad_history_never_accepted(self):
        valid = [0, 1, 2, 1, 1, 1, 59999]
        with self.assertRaises(market.SafeError):
            cloud_feed.bars([valid, valid], "1m")
        with self.assertRaises(market.SafeError):
            cloud_feed.bars([[0, 1, 2, 1, "NaN", 1, 59999]], "1m")

    def test_origin_must_match_public_host(self):
        host = "example.ap-shanghai.run.tcloudbase.com"
        request = SimpleNamespace(command="POST", headers={"Host": host})
        for origin in ["", "null", "https://other.run.tcloudbase.com", "http://" + host]:
            request.headers["Origin"] = origin
            self.assertFalse(cloud.CloudHandler.valid(request))
        request.headers["Origin"] = "https://" + host
        self.assertTrue(cloud.CloudHandler.valid(request))

    @patch.object(agent, "PUBLIC_DEMO", True)
    def test_no_ambient_secrets_or_exchange_access(self):
        with patch.object(agent, "_session_key", "test-value"):
            self.assertEqual(cloud.route("/api/config", {}, ""), {"zhipu": False})
        with self.assertRaises(market.SafeError):
            cloud.route("/api/connect", {}, "a" * 32)
        with self.assertRaises(market.SafeError):
            cloud.route("/api/paper", {}, "")

    @patch.object(agent, "PUBLIC_DEMO", True)
    def test_model_allowlist_is_checked_before_network(self):
        with patch("urllib.request.build_opener") as network:
            for url in ("http://localhost:9000", "https://example.org/v1",
                        "https://api.openai.com/v1/untrusted"):
                with self.assertRaises(market.SafeError):
                    agent.send({"url": url, "model": "model", "key": "dummy"}, [])
            network.assert_not_called()

    def test_visitors_have_separate_history(self):
        first, second = "1" * 32, "2" * 32
        try:
            cloud.route("/api/monitor", {}, first)
            cloud.route("/api/monitor", {}, second)
            self.assertNotEqual(
                cloud.SESSIONS[first].folder.name, cloud.SESSIONS[second].folder.name
            )
            with self.assertRaises(market.SafeError):
                cloud.route("/api/ask", {"question": "test"}, first)
            self.assertTrue(cloud.route("/api/monitor", {}, first)["events"])
            self.assertFalse(cloud.route("/api/monitor", {}, second)["events"])
        finally:
            for key in (first, second):
                visitor = cloud.SESSIONS.pop(key, None)
                if visitor:
                    visitor.close()

    def test_only_runtime_files_packed(self):
        with tempfile.TemporaryDirectory() as tmp:
            dest = pack_cloudbase.build(Path(tmp).resolve())
            self.assertTrue((dest / "web/index.html").is_file())
            for item in dest.rglob("*"):
                self.assertFalse(item.name.startswith((".", "test_")))
                if item == dest / "web/case.json":
                    self.assertNotRegex(item.read_text(encoding="utf8"),r'(?i)sk-|"(?:key|token|ticket|session|config|proof)"')
                    continue
                self.assertNotIn(item.suffix, {".db", ".sqlite3", ".csv", ".json"})
