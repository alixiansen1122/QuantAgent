"""Capture only public exchange data for dated, read-only demo fallback."""

import concurrent.futures
import gzip
import json
import sys
import time
from pathlib import Path

import market
import research


def collect(symbol, folder):
    def read(name, **args):
        return market.public(name, symbol=symbol, **args)

    def retry(call):
        for i in range(3):
            try:
                return call()
            except (market.SafeError, OSError):
                if i == 2:
                    raise
                time.sleep(1 + i)

    out = {}
    for period in market.PERIODS:
        n = 2300 if period == "1h" else 1000
        out[period] = retry(lambda: research.bars(symbol, period, n))
    out["tick"] = retry(lambda: read("ticker/24hr"))
    out["mark"] = retry(lambda: read("premiumIndex"))
    out["trades"] = retry(lambda: read("trades", limit=100))
    data = gzip.compress(json.dumps(out, separators=(",", ":")).encode())
    (folder / (symbol + ".json.gz")).write_bytes(data)
    print(symbol, "public archive:", len(data), "bytes", flush=True)


if __name__ == "__main__":
    dest = Path(sys.argv[1]).resolve()
    dest.mkdir(parents=True, exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda sym: collect(sym, dest), market.SYMBOLS))
