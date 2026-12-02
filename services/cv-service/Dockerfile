FROM python:3.12.16-slim-trixie@sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b
WORKDIR /service
COPY services/cv-service/pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=packages/elo-shared/pyproject.toml,target=/tmp/elo-shared.toml \
    --mount=type=bind,source=infrastructure/docker/install-python-dependencies.py,target=/tmp/install-python-dependencies.py \
    python /tmp/install-python-dependencies.py /tmp/elo-shared.toml pyproject.toml
COPY packages/elo-shared /shared
COPY services/cv-service/app ./app
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-deps /shared . && pip check && useradd --uid 10001 --create-home service && mkdir -p /app/uploads && chown service:service /app/uploads && chmod 700 /app/uploads && install -d -m 0700 -o service -g service /var/lib/elo-model-budget
USER service
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
