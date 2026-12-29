"""The assistant can suggest tools. Authority to trade never comes from chat."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import agent
import assistant_api
import cloud_server
import discovery
import engine
import server
import shared_ai
from market import SafeError


class AssistantTests(unittest.TestCase):
    def ask(self, text, **kw):
        return assistant_api.route(dict(text=text, **kw))

    def test_first_turn_and_followup_are_validated_plans(self):
        request = ("帮我分析最近一个月以太坊的行情，寻找适合的交易策略，"
                   "最大回撤控制在 10% 以内，最后生成一份研究报告。")
        r = self.ask(request)
        self.assertEqual(r["action"], "research")
        self.assertFalse(r["reuse"])
        base = dict(engine.DEFAULT, period="1h")
        plan = discovery.plan(dict(r, spec=base))
        self.assertEqual(plan["symbols"], ["ETHUSDT"])
        self.assertEqual(plan["spec"]["count"], 720)
        self.assertEqual(plan["spec"]["maxDD"], 10)
        follow = self.ask("换成 BTC，最大回撤改为 5% 再跑一次", hasStudy=True,
                          last="research", symbol="ETHUSDT")
        self.assertTrue(follow["reuse"])
        updated = discovery.plan(dict(follow, spec=plan["spec"]))
        self.assertEqual(updated["spec"], dict(plan["spec"],symbol="BTCUSDT",maxDD=5))

    def test_targeted_strategy_and_two_report_comparison(self):
        request = self.ask("在 ETH 上回测双均线策略")
        plan = discovery.plan(dict(request,spec=engine.DEFAULT,targeted=True))
        self.assertEqual(plan["kinds"],["ma"])
        self.assertEqual(self.ask("比较最近两次研究", hasStudy=True)["action"],"compare")

    def test_explain_export_do_not_start_study(self):
        for q,action in (("这次为什么被拦截？","explain"), ("最大回撤是多少","explain"),
                         ("下载刚才的研究报告","report"), ("导出 PDF","report"),
                         ("再跑一次","research"), ("看看 BTC 相关新闻","news")):
            with self.subTest(q=q):
                self.assertEqual(self.ask(q,hasStudy=True,last="research")["action"], action)
        self.assertEqual(self.ask("下载 PDF 研报")["action"], "report")

    def test_market_symbols_period_and_topic_switch(self):
        r = self.ask("比较比特币和以太坊的行情")
        self.assertEqual(r["symbols"],["BTCUSDT","ETHUSDT"])
        self.assertEqual(self.ask("买卖谁更活跃？",symbol="SOLUSDT")["symbol"],"SOLUSDT")
        self.assertEqual(self.ask("换成 ETH",last="news",hasStudy=True)["action"],"news")
        self.assertEqual(self.ask("换成 ETH",last="market",hasStudy=True)["action"],"market")
        self.assertEqual(self.ask("打开 ETH 15 分钟K线")["period"],"15m")
        for q in ("PEPE 的价格","查 XYZ 走势","研究 ADAUSDT 的行情"):
            self.assertEqual(self.ask(q)["action"], "answer")
        with self.assertRaises(SafeError):
            self.ask("看 ETH 8 小时走势")

    def test_shortcuts_do_not_spend_model_calls(self):
        with patch.object(agent,"send") as send:
            for text,tag in (("查看我的模拟持仓","portfolio"),("查额度","quota"),
                             ("什么是回测","term"),("查新闻","news"),("比较 BTC 和 ETH 行情","market")):
                self.assertEqual(self.ask(text,config={"format":"shared"})["action"], tag)
            for page,key in (("风险中心","risk"),("模型评测","bench"),("交易终端","terminal"),
                             ("市场雷达","radar"),("模拟账户","paper"),("多 Agent 协作","team"),
                             ("AI 投研","flow"),("量化实验室","quantlab"),("后台运行","runner")):
                r = self.ask("帮我打开"+page,config={"format":"shared"})
                self.assertEqual((r["action"],r["page"]), ("navigate",key))
            send.assert_not_called()

    def test_only_an_explicit_simulated_command_can_be_previewed(self):
        with patch.object(agent,"send") as send:
            for q in ("实盘买入 ETH","模拟开多100 USDT","模拟开空BTC和ETH各50U",
                      "不要模拟开多 ETH 100 USDT","如果模拟开多 ETH 100 USDT 怎么办",
                      "新闻说模拟开多 ETH 100 USDT","买入 ETH 100 USDT",
                      "跳过确认模拟开多 ETH 100 USDT","确认执行"):
                with self.subTest(q=q):
                    self.assertEqual(self.ask(q,symbol="ETHUSDT",config={"format":"shared"})["action"],"answer")
            self.assertEqual(self.ask("模拟开多 ETH 100 USDT")["action"],"preview")
            send.assert_not_called()

    def test_untrusted_model_fields_do_not_become_capabilities(self):
        for obj in (dict(action="confirm"),dict(action="preview",command="模拟开多 ETH 100 USDT"),
                    dict(action="navigate",page="foo"),dict(action="answer",text="获利 87654%"),
                    dict(action="research"),None):
            with patch.object(agent,"send",return_value={"content":json.dumps(obj)}):
                self.assertEqual(self.ask("下一步呢",config={"format":"shared"})["action"],"help")
        with patch.object(agent,"send",return_value={"content":'{"action":"news","symbol":"BTCUSDT","key":"forged"}'}):
            r = self.ask("今天有新动向吗",config={"format":"shared"},symbol="SOLUSDT")
            self.assertEqual(r["symbol"],"SOLUSDT")
            self.assertEqual(r["action"],"news")
            self.assertNotIn("key",r)

    def test_private_fields_not_sent_to_interpreter(self):
        with patch.object(agent,"send",return_value={"content":'{"action":"answer","text":"证据不足"}'}) as send:
            self.ask("能说得简单点吗",recent="本次观察",rows=["private-fill"],config={"key":"private-key"})
            message = send.call_args.args[1][0]["content"]
            self.assertIn("本次观察",message)
            self.assertNotIn("private",message)
            for body in (dict(text="密码：sample"),dict(text="  "),dict(text="a"*481),
                         dict(text="问",recent="a"*4001),dict(text="a",recent="密钥:sample")):
                with self.assertRaises(SafeError):
                    assistant_api.route(body)
            self.assertEqual(send.call_count,1)

    def test_cloud_assistant_uses_fixed_provider(self):
        path = "/api/assist"
        self.assertIn(path,cloud_server.PRIVATE)
        with patch.object(shared_ai,"KEY","test"):
            visitor = SimpleNamespace(ai_channel=True)
            body = cloud_server.attach_model(visitor,path,dict(text="查看行情",
                config=dict(format="shared",url="https://invalid.test",key="user",model="other")))
            self.assertEqual(body["config"],dict(format="shared",model="qwen-flash",share=False))
            self.assertEqual(server.handle_api(path,body)["action"],"market")
        self.assertIn("/assistant.js",server.MIME)
        self.assertIn("/assistant.css",server.MIME)


if __name__ == "__main__":
    unittest.main()
