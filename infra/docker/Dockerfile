# syntax=docker/dockerfile:1
# Image produksi API HUB (SDD §8.4): satu Dockerfile multi-stage, satu target per deployable.
#   docker build -f infra/docker/Dockerfile --target data-service .
# Target: data-service, management-api, worker, mock-source, migrate.
#
# Dependensi dipasang dengan --frozen-lockfile dari pnpm-lock.yaml. Image runtime hanya memuat
# dependensi produksi aplikasi itu (pnpm install --prod --filter <app>...), berjalan sebagai
# user non-root `node`, tanpa toolchain build.

ARG NODE_IMAGE=node:24.23.0-trixie-slim
ARG PNPM_VERSION=10.34.9

# ---------------------------------------------------------------- toolchain
FROM ${NODE_IMAGE} AS toolchain
ARG PNPM_VERSION
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_STORE_DIR=/pnpm/store \
    CI=true
RUN corepack enable pnpm && corepack prepare "pnpm@${PNPM_VERSION}" --activate
WORKDIR /repo

# Paket dari registry diambil hanya berdasarkan lockfile agar lapisan ini ter-cache.
FROM toolchain AS fetched
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    pnpm fetch --store-dir /pnpm/store

FROM fetched AS workspace
COPY . .
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm/store

# --------------------------------------------------------- build per aplikasi
# Membangun aplikasi beserta paket workspace yang dibutuhkannya, lalu memasang ulang hanya
# dependensi produksi untuk graf itu.
FROM workspace AS build-data-service
RUN pnpm --filter "@apihub/data-service..." run build
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    find . -name node_modules -type d -prune -exec rm -rf {} + \
    && pnpm install --frozen-lockfile --offline --prod --store-dir /pnpm/store --filter "@apihub/data-service..."

FROM workspace AS build-management-api
RUN pnpm --filter "@apihub/management-api..." run build
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    find . -name node_modules -type d -prune -exec rm -rf {} + \
    && pnpm install --frozen-lockfile --offline --prod --store-dir /pnpm/store --filter "@apihub/management-api..."

FROM workspace AS build-worker
RUN pnpm --filter "@apihub/worker..." run build
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    find . -name node_modules -type d -prune -exec rm -rf {} + \
    && pnpm install --frozen-lockfile --offline --prod --store-dir /pnpm/store --filter "@apihub/worker..."

FROM workspace AS build-mock-source
RUN pnpm --filter "@apihub/mock-source..." run build
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    find . -name node_modules -type d -prune -exec rm -rf {} + \
    && pnpm install --frozen-lockfile --offline --prod --store-dir /pnpm/store --filter "@apihub/mock-source..."

# Job migrasi memerlukan Prisma CLI (devDependency @apihub/db), jadi dependensi dev paket db ikut.
FROM workspace AS build-migrate
RUN pnpm --filter "@apihub/db..." run build
RUN --mount=type=cache,id=apihub-pnpm-store,target=/pnpm/store \
    find . -name node_modules -type d -prune -exec rm -rf {} + \
    && pnpm install --frozen-lockfile --offline --store-dir /pnpm/store --filter "@apihub/db..."

# ------------------------------------------------------------------ runtime
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps \
    HOME=/tmp
WORKDIR /app
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"]

FROM runtime AS data-service
COPY --from=build-data-service /repo/node_modules /app/node_modules
COPY --from=build-data-service /repo/packages /app/packages
COPY --from=build-data-service /repo/apps/data-service /app/apps/data-service
WORKDIR /app/apps/data-service
USER node
CMD ["node", "dist/main.js"]

FROM runtime AS management-api
COPY --from=build-management-api /repo/node_modules /app/node_modules
COPY --from=build-management-api /repo/packages /app/packages
COPY --from=build-management-api /repo/apps/management-api /app/apps/management-api
WORKDIR /app/apps/management-api
USER node
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build-worker /repo/node_modules /app/node_modules
COPY --from=build-worker /repo/packages /app/packages
COPY --from=build-worker /repo/apps/worker /app/apps/worker
WORKDIR /app/apps/worker
USER node
CMD ["node", "dist/main.js"]

FROM runtime AS mock-source
COPY --from=build-mock-source /repo/node_modules /app/node_modules
COPY --from=build-mock-source /repo/packages /app/packages
COPY --from=build-mock-source /repo/apps/mock-source /app/apps/mock-source
WORKDIR /app/apps/mock-source
USER node
CMD ["node", "dist/main.js"]

# Job sekali jalan (SDD §10.3, §13.1): migrasi, seed esensial, lalu seed demo hanya bila
# SEED_DEMO=true. Skrip paket dijalankan dengan npm (ikut image Node) agar runtime tidak butuh pnpm.
FROM runtime AS migrate
ENV npm_config_cache=/tmp/npm-cache \
    npm_config_update_notifier=false \
    npm_config_logs_max=0 \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1
COPY --from=build-migrate /repo/node_modules /app/node_modules
COPY --from=build-migrate /repo/packages /app/packages
COPY infra/docker/migrate.sh /usr/local/bin/apihub-migrate
# Checkout Windows tanpa .gitattributes bisa menghasilkan CRLF yang membuat `sh` gagal.
RUN sed -i 's/\r$//' /usr/local/bin/apihub-migrate
WORKDIR /app/packages/db
USER node
HEALTHCHECK NONE
CMD ["sh", "/usr/local/bin/apihub-migrate"]
