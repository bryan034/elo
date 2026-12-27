FROM python:3.12.16-slim-trixie@sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b AS base

FROM base AS build-tools
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=packages/elo-shared/pyproject.toml,target=/tmp/elo-shared.toml \
    --mount=type=bind,source=infrastructure/docker/install-python-dependencies.py,target=/tmp/install-python-dependencies.py \
    python /tmp/install-python-dependencies.py /tmp/elo-shared.toml --build-tools

FROM base
WORKDIR /service
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=packages/elo-shared/pyproject.toml,target=/tmp/elo-shared.toml \
    --mount=type=bind,source=infrastructure/docker/install-python-dependencies.py,target=/tmp/install-python-dependencies.py \
    python /tmp/install-python-dependencies.py /tmp/elo-shared.toml
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*
ENV TIKTOKEN_CACHE_DIR=/opt/tokenizer-cache
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
COPY services/career-service/pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=packages/elo-shared/pyproject.toml,target=/tmp/elo-shared.toml \
    --mount=type=bind,source=infrastructure/docker/install-python-dependencies.py,target=/tmp/install-python-dependencies.py \
    python /tmp/install-python-dependencies.py /tmp/elo-shared.toml pyproject.toml
RUN python -c "import tiktoken; tiktoken.get_encoding('o200k_harmony')" \
    && chmod -R a+rX /opt/tokenizer-cache \
    && python -m playwright install --with-deps chromium --only-shell \
    && chmod -R a+rX /opt/playwright \
    && rm -rf /var/lib/apt/lists/*
COPY packages/elo-shared /shared
COPY services/career-service/app ./app
RUN --network=none --mount=from=build-tools,source=/wheels,target=/wheels \
    chmod -R a+rX /shared ./app && pip install --no-index --find-links=/wheels --no-deps /shared . && pip check \
    && useradd --uid 10001 --create-home service \
    && install -d -m 0700 -o service -g service /var/lib/elo-model-budget
USER service
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
