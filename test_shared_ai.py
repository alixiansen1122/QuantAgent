"""Shared cloud inference, isolated from live credentials, provider and account DB."""
import json
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import agent
import cloud_server as cloud
import profiles
import shared_ai as ai
import telemetry
from market import SafeError


class SharedTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = stack.enter_context(tempfile.TemporaryDirectory())
        stack.enter_context(patch.dict(os.environ, dict(
            QA_PROJECT="", QA_GATE="", QA_PUBLIC="", QA_SHARED_QWEN_KEY="",
            QA_AI_SITE_DAILY="240", QA_AI_USER_DAILY="24")))
        stack.enter_context(patch.object(profiles, "DB", Path(root)/"test.sqlite"))
        stack.enter_context(patch.object(telemetry, "DB", None))
        stack.enter_context(patch.object(ai, "KEY", "test-only"))
        stack.enter_context(patch.object(ai, "BUDGET", ai.Allowance()))
        self.guest = ai.caller("a"*32, None)
        self.account = ai.caller("x", SimpleNamespace(uid="user"))
        self.budget = ai.BUDGET

    def test_default_thousandth_request_and_site_cap(self):
        for key in ("QA_AI_SITE_DAILY", "QA_AI_USER_DAILY"):
            os.environ.pop(key)
        with patch.object(ai.time, "time", return_value=16*3600-1) as clock:
            budget = ai.Allowance()
            self.assertEqual((budget.personal, budget.daily), (1000, 1000))
            state = dict(day=0, total=999, counts={self.account:999}, recent=[])
            profiles.store("new", ai.ROW, 0, json.dumps(state))
            budget.reserve(self.account)
            self.assertEqual(budget.remaining(self.guest), 0)
            with self.assertRaisesRegex(SafeError, "今日共享"):
                budget.reserve(self.guest)
            budget.daily = 2000
            with self.assertRaisesRegex(SafeError, "今日共享"):
                budget.reserve(self.account)
            clock.return_value += 1
            self.assertEqual(budget.remaining(self.account), 1000)

    def test_public_config_only_contains_model_and_limits(self):
        key = "sk-"+"x"*36
        os.environ.update(QA_PROJECT="qa", QA_GATE="test", QA_PUBLIC="test", QA_SHARED_QWEN_KEY=key)
        ai.configure()
        self.assertNotIn("QA_SHARED_QWEN_KEY", os.environ)
        metadata = cloud.route("/api/config", {}, "")
        self.assertEqual(metadata["shared"], dict(model="qwen-flash",limit=24,minute=10))
        self.assertNotIn(key, json.dumps(metadata))
        self.assertNotIn("shared", cloud.route("/api/config", {}, "", local=True))
        for k in ("QA_PROJECT", "QA_GATE", "QA_PUBLIC"):
            with patch.dict(os.environ, {k:"","QA_SHARED_QWEN_KEY":key}):
                ai.configure()
                self.assertFalse(ai.KEY)
        self.budget.daily = 0
        os.environ["QA_SHARED_QWEN_KEY"] = key
        ai.configure()
        self.assertFalse(ai.info())

    def test_identity_reload_persistence_and_beijing_midnight(self):
        with patch.object(ai.time, "time", return_value=16*3600-1) as clock:
            self.budget.reserve(self.account)
            self.budget.reserve(self.account)
            fresh = ai.Allowance()
            fresh.personal = 2
            login = ai.caller("new-session", SimpleNamespace(uid="user"))
            self.assertEqual(fresh.remaining(login), 0)
            with self.assertRaisesRegex(SafeError, "今日共享"):
                fresh.reserve(login)
            fresh.reserve(self.guest)
            self.assertEqual(fresh.remaining(self.guest), 1)
            self.assertNotIn("user", profiles.store("get", ai.ROW)["data"])
            clock.return_value += 1
            self.assertEqual(fresh.remaining(login), 2)
            fresh.reserve(login)
            self.assertEqual(fresh.remaining(login), 1)

    def test_concurrent_overall_limit(self):
        self.budget.daily = 7
        def run(i):
            try:
                self.budget.reserve(ai.caller(str(i),None))
                return 1
            except SafeError:
                return 0
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(run,range(24))), 7)
        self.assertEqual(json.loads(profiles.store("get",ai.ROW)["data"])["total"],7)

    def test_simultaneous_deployments_do_not_overwrite(self):
        other = ai.Allowance()
        other.daily = 2
        self.budget.reserve(self.account)
        self.assertEqual(other.remaining(self.guest), 1)
        self.budget.reserve(self.account)
        with self.assertRaisesRegex(SafeError, "今日共享"):
            other.reserve(self.guest)
        self.assertEqual(other.remaining(self.guest), 0)

    def test_minute_limits(self):
        self.budget.burst = 1
        self.budget.site_burst = 2
        with patch.object(ai.time, "time", return_value=100) as clock:
            self.budget.reserve(self.guest)
            with self.assertRaisesRegex(SafeError, "一分钟"):
                self.budget.reserve(self.guest)
            self.budget.reserve(self.account)
            with self.assertRaisesRegex(SafeError, "一分钟"):
                self.budget.reserve("fresh")
            clock.return_value += 60
            self.budget.reserve(self.guest)

    def test_fixed_provider_and_one_grant_per_call(self):
        self.budget.personal = 1
        with ai.channel_for(self.guest) as channel, patch.object(ai, "CHANNEL", channel), \
                patch.object(agent, "_request", return_value={"content":"ok"}) as fetch:
            visitor = SimpleNamespace(ai_channel=channel)
            raw = dict(format="shared", model="other", url="https://invalid.test", key="other", share=1)
            fixed = cloud.attach_model(visitor, "/api/ask", {"config":raw})["config"]
            self.assertEqual(fixed, dict(format="shared",model="qwen-flash",share=False))
            self.assertTrue(cloud.attach_model(visitor,"/api/model",dict(raw,share=True))["share"])
            with self.assertRaisesRegex(SafeError, "输入上限"):
                agent.send(raw,[{"content":"数"*10000}])
            agent.send(raw,[{"content":"hello"}])
            self.assertEqual(fetch.call_args.args[0],dict(ai.QWEN,key=ai.KEY))
            with self.assertRaisesRegex(SafeError, "今日共享"):
                agent.send(fixed,[])
            self.assertEqual(fetch.call_count, 1)

    def test_fail_closed_on_database_outage(self):
        with ai.channel_for(self.guest) as channel, patch.object(ai,"CHANNEL",channel), \
                patch.object(profiles, "store", side_effect=OSError("private data")), \
                patch.object(agent,"_request") as fetch:
            with self.assertRaisesRegex(SafeError, "无法核验"):
                agent.send({"format":"shared"},[])
            fetch.assert_not_called()

    def test_spawned_visitor_uses_host_quota(self):
        self.budget.daily = 0
        visitor = cloud.Visitor(token="a"*32)
        try:
            with self.assertRaisesRegex(SafeError, "今日共享"):
                visitor.run("/api/model",dict(format="shared", model="qwen-flash"))
        finally:
            visitor.close()


if __name__ == "__main__":
    unittest.main()
