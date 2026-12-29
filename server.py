"""Local UI. Public snapshots can be cached. Private data stays in the active page."""

import argparse
import csv
import json
import subprocess
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import arena
import designer
import discovery
import market
import paper
import research
import team
import telemetry
from agent import ask, get_text, send, zhipu_key
from analysis_tools import flow, stats, trend
from market import CSV_COLS, SafeError, account, fill_row, import_csv, load_market

WEB = Path(__file__).resolve().parent / "web"
MIME = {
    **{"/"+name: ("text/css" if name.endswith(".css") else "text/javascript")
       for name in ("workbench.css","board.js","frame.js","assistant.js","assistant.css","learn.css","learn.js","workspace.js","workspace.css","workflow.js","radar.js","radar.css","terminal.js","terminal.css",
                    "margin.js","margin.css","quantlab.js","quantlab.css")},
    "/case.json":"application/json",
    "/desk.js": "text/javascript",
    "/desk.css": "text/css",
    "/cloud.js": "text/javascript",
    "/research.js": "text/javascript",
    "/research.css": "text/css",
    "/stream.js": "text/javascript",
    "/studio.js": "text/javascript",
    "/studio.css": "text/css",
    "/lab.js": "text/javascript",
    "/lab.css": "text/css",
    "/": "text/html",
    "/style.css": "text/css",
    "/app.js": "text/javascript",
    "/report.js": "text/javascript",
    "/paper.js": "text/javascript",
    "/paper.css": "text/css",
    "/logo.svg": "image/svg+xml",
}
SNAP = {}
LOCK = threading.Lock()


class LocalServer(ThreadingHTTPServer):
    # Windows SO_REUSEADDR can split requests across processes, risking ledger races.
    allow_reuse_address = sys.platform != "win32"


def market_view(symbol, period, fresh):
    m = load_market(symbol, period, fresh)
    sid = f"{symbol}-{period}-{m['received']}"
    with LOCK:
        SNAP[sid] = m
        if len(SNAP) > 180:
            SNAP.pop(next(iter(SNAP)))
    return dict(m, id=sid, trend=trend(m), flow=flow(m))


def handle_api(path, b):
    routes = {
        "/api/assist": "全局助手",
        "/api/team": "多 Agent 协作",
        "/api/draft": "策略生成",
        "/api/ask": "复盘助手",
        "/api/validate": "策略回测",
        "/api/backtest": "策略回测",
        "/api/optimize": "参数寻优",
        "/api/race": "策略对照",
    }
    if path in routes:
        with (
            telemetry.group(version="B" if path == "/api/draft" else ""),
            telemetry.span(routes[path], path[5:]) as ev,
        ):
            result = _handle(path, b)
            if (
                path == "/api/draft"
                and b.get("config")
                and result["mode"] == "本地规则"
            ):
                ev["state"] = "降级"
            return result
    return _handle(path, b)


def _handle(path, b):
    if path == "/api/assist":
        import assistant_api
        return assistant_api.route(b)
    if path == "/api/quantlab":
        import quantlab
        return quantlab.handle(b)
    if path == "/api/margin":
        import margin
        return margin.handle(b)
    if path in ("/api/workspace","/api/calendar","/api/stocks","/api/benchmark","/api/mcp"):
        import workspace
        return workspace.handle(path,b)
    if path in ("/api/desk", "/api/risk", "/api/debate", "/api/memory", "/api/automate"):
        import desk
        return desk.handle(path, b)
    if path == "/api/plan":
        return discovery.plan(b)
    if path == "/api/study":
        return discovery.start(b)
    if path == "/api/task":
        return discovery.get(b)
    if path == "/api/monitor":
        return {
            "runs": telemetry.history(),
            "events": telemetry.journal(),
            "cases": len(discovery.CASES),
            "time": telemetry.ms(),
        }

    if path == "/api/depth":
        sym = b["symbol"]
        market.validate(sym, "1m")
        d = research.memo(
            ("depth", sym), 1.5, lambda: market.public("depth", symbol=sym, limit=5)
        )
        return {"b": d["bids"], "a": d["asks"], "s": sym, "E": d["E"]}
    if path == "/api/draft":
        return designer.draft(b)
    if path == "/api/validate":
        return arena.validate(b["spec"])
    if path == "/api/optimize":
        return arena.validate(b["spec"], True)
    if path == "/api/race":
        return arena.race(b["spec"])
    if path == "/api/arena":
        return arena.snapshot()
    if path == "/api/deploy":
        return arena.create(b)
    if path == "/api/control":
        return arena.control(b)
    if path == "/api/backtest":
        return research.backtest(b)
    if path == "/api/news":
        return research.news(b["symbol"], b.get("before"))
    if path == "/api/team":
        return team.collaborate(b)
    if path == "/api/command":
        return team.command(b)
    if path == "/api/confirm":
        return team.confirm(b.get("token"))
    if path == "/api/paper":
        return paper.handle(b)
    if path == "/api/config":
        return {"zhipu": bool(zhipu_key())}
    if path == "/api/market":
        return market_view(
            b.get("symbol", "BTCUSDT"), b.get("period", "15m"), bool(b.get("refresh"))
        )
    if path == "/api/connect":
        a = account(b.get("symbol"), b.get("key"), b.get("secret"))
        return dict(a, stats=stats(a["rows"]))
    if path == "/api/import":
        a = import_csv(b.get("csv"))
        return dict(a, stats=stats(a["rows"]))
    if path == "/api/model":
        messages = [{"role": "user", "content": "仅测试连通性，请回复 OK。"}]
        if not get_text(send(b, messages)):
            raise SafeError("模型没有返回可读内容。")
        return {"ok": True}
    if path == "/api/ask":
        question = str(b.get("question", "")).strip()
        if not 0 < len(question) <= 600:
            raise SafeError("请输入 1 至 600 字的问题。")
        m = SNAP.get(b.get("id"))
        review = None
        if b.get("paper"):
            review = paper.summary(b.get("version"), b.get("symbol"))
        elif b.get("personal"):
            raw = b.get("rows", [])
            if not isinstance(raw, list) or len(raw) > 5000:
                raise SafeError("成交记录数量无效。")
            if not raw:
                raise SafeError("没有可复盘的个人成交，请先连接账户或导入真实成交。")
            rows = sorted(
                [fill_row(r, i + 1) for i, r in enumerate(raw)], key=lambda x: x["time"]
            )
            review = stats(rows)
            review.pop("curve")
            review["范围"] = (
                "所载入的成交，未含资金费及非 USDT 费用折算，不是完整账户净值"
            )
            review["可能截断"] = bool(b.get("truncated"))
        elif not m:
            raise SafeError("请先刷新行情，获取可核对的快照。")
        return ask(question, m, review, b.get("config"))
    raise SafeError("未知操作。")


class Handler(BaseHTTPRequestHandler):
    def dispatch(self, path, body):
        if path == "/api/profile" or self.headers.get("X-Quant-Account") == "1":
            import cloud_server
            return cloud_server.route(path,body,self.headers.get("X-Quant-Session",""),local=True,
                                      signed=self.headers.get("X-Quant-Account")=="1")
        return handle_api(path,body)

    def stream_request(self, body):
        self.send_response(200)
        self.send_header("Content-Type","application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control","no-store, no-transform")
        self.send_header("X-Accel-Buffering","no")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Connection","close")
        self.end_headers()
        self.close_connection = True
        guard = threading.Lock()
        def send_event(event):
            with guard:
                self.wfile.write((json.dumps(event,ensure_ascii=False,allow_nan=False)+"\n").encode())
                self.wfile.flush()
        token = telemetry.OUTPUT.set(send_event)
        try:
            telemetry.emit("step","核对请求与行情窗口")
            result = self.dispatch(self.path,body)
            send_event({"type":"result","result":result})
        except SafeError as e:
            send_event({"type":"error","text":str(e)})
        except Exception:
            send_event({"type":"error","text":"分析中断，请核对行情和模型设置后重试。"})
        finally:
            telemetry.OUTPUT.reset(token)
    body_limit = 3_000_000
    extra_connections = ""

    def log_message(self, *args):
        pass

    def write(self, data, code=200, mime="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; connect-src 'self' wss://fstream.binance.com https://fapi.binance.com "
            "https://api.alternative.me https://web.ifzq.gtimg.cn https://api.blockcypher.com "
            "https://blockchain.info https://hn.algolia.com https://dev.to "
            f"{self.extra_connections}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(data)

    def valid(self):
        host = self.headers.get("Host", "")
        allowed = {
            f"{name}:{self.server.server_port}" for name in ("127.0.0.1", "localhost")
        }
        return (
            host in allowed
            and self.headers.get("Origin", "http://" + host) == "http://" + host
        )

    def do_GET(self):
        if not self.valid():
            return self.write({}, 403)
        path = urlsplit(self.path).path
        if path == "/api/health":
            return self.write({"app": "QuantAgent", "ok": True})
        if path == "/template.csv":
            return self.write(
                ("\ufeff" + ",".join(CSV_COLS) + "\r\n").encode(), mime="text/csv"
            )
        if path in MIME:
            return self.write(
                (WEB / ("index.html" if path == "/" else path[1:])).read_bytes(),
                mime=MIME[path],
            )
        self.write({}, 404)

    def do_POST(self):
        if not self.valid() or self.headers.get_content_type() != "application/json":
            return self.write({}, 403)
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= self.body_limit:
                raise SafeError("内容过大或为空。")
            body = json.loads(self.rfile.read(n))
            if not isinstance(body, dict):
                raise TypeError()
            if self.headers.get("X-Quant-Stream")=="1" and self.path in ("/api/ask","/api/team","/api/debate","/api/risk","/api/benchmark"):
                return self.stream_request(body)
            self.write(self.dispatch(self.path, body))
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass
        except SafeError as e:
            self.write({"error": str(e)}, 400)
        except (ValueError, KeyError, TypeError, OverflowError, csv.Error):
            self.write({"error": "数据格式有误，检查时间、金额和字段是否齐全。"}, 400)
        except (
            OSError,
            subprocess.SubprocessError,
            ArithmeticError,
            AttributeError,
            IndexError,
        ):
            self.write({"error": "服务暂时不可用，请稍后重试。"}, 502)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true")
    parser.add_argument(
        "--ask-zhipu", action="store_true", help="Read a session-only key without echo"
    )
    parser.add_argument(
        "--container",
        action="store_true",
        help="Only for the container with a loopback-only published port",
    )
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    try:
        httpd = LocalServer(
            ("0.0.0.0" if args.container else "127.0.0.1", args.port), Handler
        )
    except OSError:
        import urllib.request

        if (
            args.open
            and json.load(urllib.request.urlopen(url + "api/health", timeout=2)).get(
                "app"
            )
            == "QuantAgent"
        ):
            webbrowser.open(url)
            sys.exit()
        raise
    if args.ask_zhipu:
        from agent import configure_session

        configure_session()
    threading.Thread(
        target=paper.run_matcher, daemon=True, name="paper-watcher"
    ).start()
    telemetry.init()
    arena.startup()
    import margin
    margin.startup()
    import companion
    companion.startup()
    import cloud_server
    threading.Thread(target=cloud_server.expire, daemon=True, name="profile-expiry").start()
    print("QuantAgent  " + url + "   Ctrl+C to stop", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
