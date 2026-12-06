# Constellate scoring service: /score (CV draft scoring) + A2A remote for the Forge agent.
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PORT=8080 \
    DATA_DIR=/tmp/constellate-data

# libglib2.0-0 is the one shared lib opencv-python-headless still expects on slim images.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
COPY rubric.json ./rubric.json
COPY synth/__init__.py synth/generate.py ./synth/

RUN useradd --create-home --uid 10001 constellate \
    && mkdir -p "$DATA_DIR" && chown constellate "$DATA_DIR"
USER constellate

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8080\")}/healthz', timeout=4)" || exit 1

# Single worker: scoring is CPU-bound and the A2A task store is in-process.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --proxy-headers --forwarded-allow-ips='*'"]
