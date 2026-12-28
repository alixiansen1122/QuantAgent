FROM python:3.12-slim
WORKDIR /opt/quantagent
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1
COPY *.py ./
COPY web/ ./web/
RUN mkdir -p .paper .market-cache && chown -R 10001:10001 .paper .market-cache
USER 10001:10001
EXPOSE 8780
HEALTHCHECK --interval=20s --timeout=5s --start-period=5s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8780/api/health', timeout=3)"]
CMD ["python","server.py","--container","--port","8780"]
