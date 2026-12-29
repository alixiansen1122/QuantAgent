"""Build a clean source directory for CloudBase Run. No local state or config."""

import re
import shutil
import sys
import tempfile
from pathlib import Path

from market import SYMBOLS
from server import MIME

ROOT = Path(__file__).resolve().parent
MODULES = (
    "agent assistant_api analysis_tools arena cloud_feed cloud_server designer discovery engine market "
    "mcp_server paper research server team telemetry profiles desk workspace margin quantlab companion shared_ai"
).split()


def build(parent, history=None, wheels=None):
    parent.mkdir(parents=True, exist_ok=True)
    dest = Path(tempfile.mkdtemp(prefix="quantagent-", dir=parent))
    (dest / "web").mkdir()
    files = [f"{module}.py" for module in MODULES]
    files += ["web/" + (path.lstrip("/") or "index.html") for path in MIME]
    for name in files:
        source = ROOT / name
        if source.resolve() != source or not source.is_file():
            raise ValueError(name)
        if re.search(
            rb"-----BEGIN [^-\n]*PRIVATE KEY-----|(?:sk-|ghp_|AKID)[a-zA-Z0-9_-]{20,}|"
            rb"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b",
            source.read_bytes(), re.I
        ):
            raise ValueError(f"Review possible credential in {name}")
        shutil.copyfile(source, dest / name)
    (dest / "history").mkdir()
    if history:
        import gzip
        import json
        from market import PERIODS

        for symbol in SYMBOLS:
            path = history / (symbol + ".json.gz")
            obj = json.loads(gzip.decompress(path.read_bytes()))
            if set(obj) != {*PERIODS, "tick", "trades", "mark"} or obj["tick"]["symbol"] != symbol:
                raise ValueError(symbol)
            shutil.copyfile(path, dest / "history" / path.name)
    deps=""
    if wheels:
        import hashlib
        lock=ROOT/"requirements-ml-linux.txt"
        pending=set(re.findall(r"sha256:([0-9a-f]{64})",lock.read_text(encoding="ascii")))
        if len(pending)!=4:
            raise ValueError("Invalid dependency lock")
        (dest/"wheels").mkdir()
        for f in wheels.glob("*.whl"):
            if f.is_symlink() or not re.fullmatch(r"[A-Za-z0-9._-]+\.whl",f.name):
                raise ValueError("Unexpected wheel")
            checksum=hashlib.sha256(f.read_bytes()).hexdigest()
            if checksum in pending:
                shutil.copyfile(f,dest/"wheels"/f.name)
                pending.remove(checksum)
        if pending:
            raise ValueError("Missing or unverified Linux CPU wheels")
        shutil.copyfile(lock,dest/lock.name)
        # Use the OpenMP runtime bundled by the pinned xgboost-cpu wheel.
        deps = (
            "FROM python:3.12-slim AS ml\n"
            "COPY requirements-ml-linux.txt /ml.txt\nCOPY wheels/ /wheels/\n"
            "RUN pip install --no-cache-dir --require-hashes --no-deps --no-index --find-links=/wheels -r /ml.txt\n"
            "FROM python:3.12-slim\n"
            "COPY --from=ml /usr/local/lib/python3.12/site-packages/ /usr/local/lib/python3.12/site-packages/\n"
            "ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 LD_LIBRARY_PATH=/usr/local/lib\n"
            "RUN ln -s /usr/local/lib/python3.12/site-packages/xgboost_cpu.libs/libgomp-*.so.* /usr/local/lib/libgomp.so.1 "
            "&& python -c 'import lightgbm' && python -c 'import xgboost'\n"
        )
    (dest / "Dockerfile").write_text(
        (deps or "FROM python:3.12-slim\n")+
        "WORKDIR /opt/quantagent\n"
        "ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1\n"
        "COPY *.py ./\nCOPY web/ ./web/\nCOPY history/ ./history/\n"
        "USER 10001:10001\nEXPOSE 8780\n"
        'CMD ["python","cloud_server.py"]\n',
        encoding="utf-8", newline="\n",
    )
    return dest


if __name__ == "__main__":
    print(build(Path(sys.argv[1]).resolve(), Path(sys.argv[2]) if len(sys.argv) > 2 else None,
                Path(sys.argv[3]) if len(sys.argv)>3 else None))
