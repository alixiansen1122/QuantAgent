"""MCP stdio. Standalone clients get read-only public tools only."""

import json
import subprocess
import sys
from pathlib import Path

from analysis_tools import DESCRIPTIONS, FUNCS
from market import PERIODS, SYMBOLS, SafeError, load_market, validate

VERSION = "2025-06-18"


def definitions(context):
    schema = {"type": "object", "properties": {}, "additionalProperties": False}
    if context is None:
        schema["properties"] = {
            "symbol": {"type": "string", "enum": list(SYMBOLS)},
            "period": {"type": "string", "enum": list(PERIODS)},
        }
    return [
        {"name": k, "description": v, "inputSchema": schema}
        for k, v in DESCRIPTIONS.items()
        if (context is None and k in FUNCS)
        or (
            context is not None
            and (
                (k in FUNCS and context.get("market"))
                or (k == "account_review" and context.get("account") is not None)
            )
        )
    ]


def dispatch(req, context):
    if "id" not in req:
        return
    out = {"jsonrpc": "2.0", "id": req["id"]}
    method = req.get("method")
    params = req.get("params", {})
    if method == "initialize":
        result = {
            "protocolVersion": VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "quantagent", "version": "1.0.0"},
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": definitions(context)}
    elif method == "tools/call":
        try:
            name = params["name"]
            if name not in [t["name"] for t in definitions(context)]:
                raise ValueError()
            if context is None:
                args = params.get("arguments", {})
                sym = args.get("symbol", "BTCUSDT")
                per = args.get("period", "15m")
                validate(sym, per)
                market = load_market(sym, per)
            else:
                market = context["market"]
            facts = (
                context["account"] if name == "account_review" else FUNCS[name](market)
            )
            if name in FUNCS:
                facts.update(
                    合约=market["symbol"],
                    快照时间毫秒=market["ts"],
                    离线快照=market["stale"],
                )
            result = {
                "content": [
                    {"type": "text", "text": json.dumps(facts, ensure_ascii=False)}
                ],
                "isError": False,
            }
        except (
            SafeError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            ArithmeticError,
        ):
            result = {
                "isError": True,
                "content": [{"type": "text", "text": "工具不可用或数据不足。"}],
            }
    else:
        return dict(out, error={"code": -32601, "message": "Method not found"})
    return dict(out, result=result)


def run_tools(context, names):
    """Send initialization, discovery and calls over an isolated child's pipes."""
    from contextlib import ExitStack
    import telemetry
    with ExitStack() as stack:
        for name in set(names):
            if name in DESCRIPTIONS:
                stack.enter_context(telemetry.span(DESCRIPTIONS[name],"mcp/"+name))
        return _run_batch(context,names)


def _run_batch(context,names):
    messages = [
        (
            "initialize",
            {
                "protocolVersion": VERSION,
                "capabilities": {},
                "clientInfo": {"name": "quantagent-ui", "version": "1"},
            },
        ),
        ("notifications/initialized", {}),
        ("tools/list", {}),
    ] + [("tools/call", {"name": k, "arguments": {}}) for k in names]
    lines = [json.dumps(context)]
    for i, (m, p) in enumerate(messages):
        req = {"jsonrpc": "2.0", "method": m, "params": p}
        if i != 1:
            req["id"] = i
        lines.append(json.dumps(req))
    proc = subprocess.run(
        [sys.executable, "-X", "utf8", str(Path(__file__).resolve()), "--snapshot"],
        input=("\n".join(lines) + "\n").encode(),
        capture_output=True,
        timeout=10,
        check=True,
    )
    answers = [json.loads(s)["result"] for s in proc.stdout.splitlines()]
    assert answers[0]["protocolVersion"] == VERSION
    calls = []
    for name, reply in zip(names, answers[2:], strict=True):
        if reply.get("isError"):
            raise ValueError("缺少工具结果")
        calls.append({"name": name, "facts": json.loads(reply["content"][0]["text"])})
    return calls


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    snapshot = json.loads(sys.stdin.readline()) if "--snapshot" in sys.argv else None
    for line in sys.stdin:
        try:
            reply = dispatch(json.loads(line), snapshot)
        except (ValueError, KeyError, TypeError, AttributeError):
            reply = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": "Parse error"},
            }
        if reply is not None:
            print(json.dumps(reply, ensure_ascii=False), flush=True)
