# ── Stage 1: build the React frontend ─────────────────────────────────────────
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS frontend-build

WORKDIR /app

# Enable corepack so the pnpm version declared in package.json is used
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY frontend/package.json ./frontend/
RUN pnpm install --frozen-lockfile --filter vigabss-frontend

COPY frontend/ ./frontend/
COPY docs/openapi.json ./docs/openapi.json

# `build` here is gen:api + a whole-program `tsc --noEmit` over 376 files + Vite
# with sourcemaps — measured at ~1.43 GB peak RSS, and by default V8 will keep
# growing until the machine says no. Bounding old-space turns "the host starts
# swapping and stops responding" into "the build fails with a clean JavaScript
# heap OOM", which is a far better failure: it is loud, it is attributable, and
# it leaves the running stack untouched.
#
# CI builds on a 16 GB runner so this never binds there. It matters for anyone
# building locally via docker-compose.build.yml, which is where a small host is
# actually at risk.
ARG FRONTEND_BUILD_HEAP_MB=2048
RUN NODE_OPTIONS="--max-old-space-size=${FRONTEND_BUILD_HEAP_MB}" \
    pnpm --filter vigabss-frontend run build

# ── Test stage (docker-compose.test.yml only) ─────────────────────────────────
# Development dependencies plus a MySQL client for the SQL suites. Only the
# test compose builds this target; the default build is the last stage below.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS test

RUN apt-get update \
  && apt-get install -y --no-install-recommends default-mysql-client \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY frontend/package.json ./frontend/
RUN pnpm install --frozen-lockfile

COPY . .

# ── GenieACS (TR-069 for customer routers) ────────────────────────────────────
# The unmodified release from npm, checked against its published hash and run
# as a separate service (docker-compose.prod.yml → genieacs). Licence
# AGPL-3.0: LICENSE stays next to it; source https://github.com/genieacs/genieacs.
# Its libraries are installed one directory up from genieacs/package-lock.json,
# because the lock inside the release pins versions with published flaws.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS genieacs
WORKDIR /opt/genieacs
COPY genieacs/ ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
  && node fetch-release.js \
  && rm -rf fetch-release.js package-lock.json

# ── Stage 2: production API server ────────────────────────────────────────────
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# The backup and restore tools are Oracle's own mysqldump and mysql, copied
# below from the same MySQL image the database runs (keep the two pins equal).
# Debian's default-mysql-client is the MariaDB client, and mariadb-dump writes
# a value for every generated column; MySQL refuses those on load (error
# 3105), so every backup it took could not be restored. libssl3 and
# libncurses6 are what the two binaries link against. Without a dump client
# in the image, scheduled database_backup runs produced empty 20-byte
# "backups".
#
# OS_PATCH_DAY makes this step run again when the day changes. Without it the
# build cache keeps reusing the step from the day it was first built, so a
# security fix Debian published since then never reaches the image and the
# container scan fails on a package that `apt-get upgrade` would have patched.
# CI passes today's date; a build without it behaves as before.
ARG OS_PATCH_DAY=unset
RUN echo "OS packages as of ${OS_PATCH_DAY}" \
  && apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends wireguard-tools iproute2 nftables libssl3 libncurses6 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=mysql:8.4.13@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902 \
  /usr/bin/mysqldump /usr/bin/mysql /usr/local/bin/
# Fail the build, not the first backup, if the copied tools cannot run here.
RUN mysqldump --version && mysql --version

# A fixed uid/gid the Kubernetes manifests run as (runAsUser/runAsGroup/
# fsGroup 10001): `--system` alone took whatever id the base image left free,
# and 10001 matches no base-image user (node is 1000) and no human account on
# the host.
RUN groupadd --system --gid 10001 vigabss \
  && useradd --system --uid 10001 --gid vigabss --no-create-home vigabss

WORKDIR /app

# Enable corepack for pnpm, install production dependencies only, then remove
# package-manager tooling to keep the runtime image as lean as possible.
RUN corepack enable

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod \
  && pnpm store prune \
  && rm -rf /root/.cache/node/corepack \
  && corepack disable \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Code, node_modules and the SPA stay root-owned and read-only to the runtime
# user: a `chown -R /app` duplicated them into another layer and let code
# running as vigabss rewrite itself, which persists across restarts of the
# same container (OPS-25). Only /app/storage below is writable.
COPY . .

# Copy the compiled React SPA into the location the Express server expects
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

COPY --from=genieacs /opt/genieacs /opt/genieacs

# Uploads land in /app/storage, which production mounts as a named Docker volume.
# Docker initialises a named volume from the image's mountpoint, so the directory
# must exist and be owned by the runtime user or the container gets EACCES on write.
RUN mkdir -p /app/storage && chown -R vigabss:vigabss /app/storage

# Server WireGuard keys belong to the isolated helper service. The normal
# web/API process never mounts this directory and always retains USER vigabss.
RUN mkdir -p /etc/wireguard && chmod 700 /etc/wireguard

# Numeric, so Kubernetes' runAsNonRoot can verify the image's user itself.
USER 10001:10001

# The commit this image was built from. Nothing in the running app knew this
# before: package.json carries a release number, not the exact source revision.
# As a result, "what is actually deployed?" could only be answered by
# SSHing in and reading `git rev-parse HEAD` — which reports the SOURCE tree,
# not the image, and those two disagree precisely when it matters (a rollback
# pins an older image against a newer checkout).
#
# Declared LAST on purpose. GIT_SHA changes on every commit, so every layer at
# or below its first use is cache-busted; putting it here means that is only
# these two lines, not the apt install or the pnpm install above.
#
# Empty when built outside CI (docker-compose.build.yml passes nothing), and the
# app treats an empty value as "unknown" rather than guessing.
ARG GIT_SHA=""
ENV VIGABSS_GIT_SHA=$GIT_SHA

EXPOSE 3000
# Embedded RADIUS server (auth + accounting) — only used when RADIUS_SERVER_ENABLED=true
EXPOSE 1812/udp 1813/udp
# WireGuard hub listen ports — inert until the install operator enables the hub
# in Settings. A small isolated helper, not the web/API process, owns NET_ADMIN.
EXPOSE 51820/udp 51821/udp

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health/live',(r)=>{process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1))"

CMD ["node", "src/server.js"]
