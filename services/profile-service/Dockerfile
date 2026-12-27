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
COPY services/profile-service/pyproject.toml ./
RUN --mount=type=cache,target=/root/.cache/pip \
    --mount=type=bind,source=packages/elo-shared/pyproject.toml,target=/tmp/elo-shared.toml \
    --mount=type=bind,source=infrastructure/docker/install-python-dependencies.py,target=/tmp/install-python-dependencies.py \
    python /tmp/install-python-dependencies.py /tmp/elo-shared.toml pyproject.toml
COPY packages/elo-shared /shared
COPY services/profile-service/app ./app
COPY services/profile-service/admin_portal ./admin_portal
COPY apps/frontend/public/brand/elo-logo.svg ./admin_portal/static/elo-logo.svg
COPY apps/frontend/public/fonts ./admin_portal/static/fonts
RUN --network=none --mount=from=build-tools,source=/wheels,target=/wheels \
    chmod -R a+rX /shared ./app ./admin_portal && pip install --no-index --find-links=/wheels --no-deps /shared . && pip check && useradd --uid 10001 --create-home service
USER service
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
