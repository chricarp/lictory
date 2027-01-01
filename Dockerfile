# syntax=docker/dockerfile:1.12
# check=skip=SecretsUsedInArgOrEnv
#
# Production images for the single-server Docker Compose deployment
# (docs/operations/deployment.md). Build every target together with
# deploy/docker-bake.hcl so the API document handler and the proxy share one
# SPA build:
#
#   docker buildx bake -f deploy/docker-bake.hcl --push
#
# JavaScript is built once on the build machine's platform; only the runtime
# stages run on the target platform (linux/amd64 and linux/arm64), where native
# packages (sharp, @firecrawl/anydoc) are installed for that architecture.
#
# Base images are written out in each FROM line as image:tag@sha256:digest (the
# multi-architecture index) so builds are reproducible and Dependabot can
# refresh them; it does not update images given through ARG.

# The proxy keeps the previous release's hashed assets so open tabs can still
# lazy-load their chunks during and after a deploy. Release automation passes
# the currently deployed proxy image; the default carries no assets.
ARG PREVIOUS_PROXY_IMAGE=no-previous-assets
# The engine whose page the API serves as a session's live workspace: the image
# that machines run (apps/machine/src/release.ts; a test holds both together).
ARG ENGINE_IMAGE=ghcr.io/chricarp/lictory-engine:0.1.17-5e5cc746798e@sha256:6fa7d49c770ffbeb2809431422d0f8a62adc4339b0797b5ed7e8b22f0da703f6

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS bun

# ---------------------------------------------------------------- build stages
# The workspace manifests and the lockfile, in /src: what installs depend on.
FROM bun AS manifests
COPY package.json /src/package.json
COPY apps/platform/package.json /src/apps/platform/package.json
COPY apps/machine/package.json /src/apps/machine/package.json
COPY packages/machine-protocol/package.json /src/packages/machine-protocol/package.json
COPY apps/api/package.json /src/apps/api/package.json
COPY apps/marketing/package.json /src/apps/marketing/package.json
COPY apps/worker/package.json /src/apps/worker/package.json
COPY apps/collaboration/package.json /src/apps/collaboration/package.json
COPY packages/ui/package.json /src/packages/ui/package.json
COPY packages/core/package.json /src/packages/core/package.json
COPY packages/zero/package.json /src/packages/zero/package.json
COPY bun.lock bunfig.toml /src/
# Dependency patches the lockfile applies (patches/README.md).
COPY patches /src/patches

FROM --platform=$BUILDPLATFORM node:24.24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS source
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
ENV NEXT_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 CI=1
WORKDIR /src
COPY --from=manifests /src/ ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile
COPY . .

# The SPA carries no installation settings: the API writes the public site
# URL and analytics settings into each document at runtime
# (packages/core/src/lib/public-config.ts), so one image serves any domain.
FROM source AS platform-build
ARG APP_VERSION
RUN test -n "$APP_VERSION"
ENV VITE_APP_VERSION=$APP_VERSION
RUN bun scripts/inject-release-version.ts "$APP_VERSION" \
 && bun run --filter @lictory/platform build \
 && test -f apps/platform/dist/index.html

FROM source AS machine-build
ARG APP_VERSION
RUN bun scripts/inject-release-version.ts "$APP_VERSION" \
 && bun run --cwd apps/machine build

FROM source AS server-build
RUN bun run --filter @lictory/api build \
 && bun run --filter @lictory/worker build \
 && bun run --filter @lictory/collaboration build \
 && test -f apps/api/dist/index.js && test -f apps/api/dist/admin.js \
 && test -f apps/worker/dist/index.js \
 && test -f apps/collaboration/dist/index.js

FROM source AS migrate-build
# One self-contained file: the locked, transactional runner and its safety
# rules, plus every reviewed backfill of this commit (scripts/backfills), and
# the database compatibility checks and role setup (database.mjs).
RUN bun build scripts/migrate.ts --target=node --format=esm \
      --outfile=/out/migrate.mjs \
 && bun build scripts/database.ts --target=node --format=esm \
      --outfile=/out/database.mjs \
 && mkdir -p /out/backfills \
 && for script in scripts/backfills/*.ts; do \
      [ -e "$script" ] || continue; \
      bun build "$script" --target=node --format=esm \
        --outfile="/out/backfills/$(basename "$script" .ts).mjs"; \
    done

# The public website (lictory.com) is static and prerendered, so its origin
# and analytics settings are build arguments. Self-hosted installations do not need
# this image.
FROM source AS marketing-build
ARG APP_VERSION
ARG SITE_URL
ARG NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN=""
ARG NEXT_PUBLIC_POSTHOG_HOST=""
RUN test -n "$SITE_URL"
ENV NEXT_PUBLIC_APP_VERSION=$APP_VERSION \
    SITE_URL=$SITE_URL \
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN=$NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN \
    NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST
RUN --mount=type=cache,target=/src/apps/marketing/.next/cache \
    bun scripts/inject-release-version.ts "$APP_VERSION" \
 && bun run --filter @lictory/marketing build \
 && mkdir -p /out \
 && cp -r apps/marketing/.next/standalone/. /out/ \
 && mkdir -p /out/apps/marketing/public \
 && cp -r apps/marketing/public/. /out/apps/marketing/public/ \
 && cp -r apps/marketing/.next/static /out/apps/marketing/.next/static \
 && if [ -d /out/node_modules/sharp ]; then \
      node -p "JSON.parse(require('fs').readFileSync('/out/node_modules/sharp/package.json','utf8')).version" > /out/.sharp-version; \
    else : > /out/.sharp-version; fi \
 && rm -rf /out/node_modules/sharp /out/node_modules/@img

# ------------------------------------------- target-platform native packages
FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS bun-target

# The server bundles carry every npm package except the ones with native
# binaries (deploy/docker/src/native-packages.mjs). This stage installs the
# lockfile's exact versions for the target platform, keeps only the native
# packages' files (traced like Next.js standalone output) and checks that
# they load (the api stage checks again in the runtime image). It reads no
# application code, so its layer is reused across releases until the
# lockfile changes.
FROM node:24.24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS server-dependencies
COPY --from=bun-target /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY --from=manifests /src/ ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts
COPY deploy/docker/trace-runtime.mjs ./deploy/docker/trace-runtime.mjs
COPY deploy/docker/src/native-packages.mjs deploy/docker/src/optional-dependencies.mjs ./deploy/docker/src/
RUN node deploy/docker/trace-runtime.mjs /deps

FROM node:24.24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS marketing-dependencies
WORKDIR /deps
COPY --from=marketing-build /out/.sharp-version /tmp/sharp-version
# Next.js traces sharp (image optimization) with the build machine's binary;
# reinstall it for the target platform when the standalone output uses it.
RUN --mount=type=cache,target=/root/.npm \
    mkdir -p node_modules && npm init -y >/dev/null \
 && if [ -s /tmp/sharp-version ]; then \
      npm install --omit=dev --ignore-scripts --no-audit --no-fund \
        "sharp@$(cat /tmp/sharp-version)"; \
    fi

FROM caddy:2.11-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS no-previous-assets
RUN mkdir -p /srv/platform/current/assets

FROM ${PREVIOUS_PROXY_IMAGE} AS previous-assets

FROM --platform=$BUILDPLATFORM ${ENGINE_IMAGE} AS engine
FROM bun AS workspace-client
COPY --from=engine /opt/engine/apps/server/dist/client /workspace
RUN test -s /workspace/workspace.json && test -s /workspace/index.html \
 || { echo "This engine image has no page for Lictory. Pin one that does." >&2; exit 1; }

# ------------------------------------------------------------ runtime images
# The servers' runtime: Debian and the node binary of the node image, without
# its npm, corepack, yarn and C headers (31 MB on disk that no server process
# runs). The api and migrate images share these layers.
FROM node:24.24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS node-target
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS runtime
COPY --from=node-target /usr/local/bin/node /usr/local/bin/node
RUN groupadd --gid 1000 node \
 && useradd --uid 1000 --gid node --shell /bin/bash --create-home node

# The laptop machine uses the daemon on the computer, never a nested daemon.
FROM docker:29-cli@sha256:cc8dfc3346c62e18fef4a763004e6a4a09edbe23c2796b5a531bc416fea27439 AS docker-client
FROM node-target AS machine
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git git-lfs openssh-client util-linux \
 && rm -rf /var/lib/apt/lists/*
COPY --from=docker-client /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-client /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /opt/lictory
RUN --mount=type=bind,from=machine-build,source=/src/apps/machine/dist,target=/bundle \
    tar -xzf /bundle/machine.tar.gz && node machine.mjs version
ENV HOME=/machine LICTORY_MACHINE_DIR=/machine LICTORY_MACHINE_UPDATES=false LICTORY_MACHINE_CONTAINER=1
ENTRYPOINT ["node", "/opt/lictory/machine.mjs"]
CMD ["start"]

# API, worker and collaboration service: node apps/api/dist/index.js |
# node apps/worker/dist/index.js | node apps/collaboration/dist/index.js
FROM runtime AS api
# Preserve the project and bundled-source notices in distributed images.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/lictory/
COPY LICENSES /usr/share/licenses/lictory/bundled/
ENV NODE_ENV=production PORT=3002 PLATFORM_DIST_DIR=/app/platform WORKSPACE_CLIENT_DIR=/app/workspace
WORKDIR /app
COPY --from=server-dependencies /deps/node_modules ./node_modules
# The servers load the native packages with their first use, so prove here,
# in the runtime they run in (this Debian and its libraries, not the build
# stage's node image), that each one loads.
RUN --mount=type=bind,source=deploy/docker/src/native-packages.mjs,target=/tmp/native-packages.mjs \
    node --input-type=module -e "import { createRequire } from 'node:module'; import { nativePackages } from '/tmp/native-packages.mjs'; const load = createRequire('/app/index.js'); for (const name of nativePackages) load(name); console.log('Native packages load in the runtime image.')"
COPY --from=machine-build /src/apps/machine/dist ./apps/machine/dist
COPY --from=server-build /src/apps/api/dist ./apps/api/dist
COPY --from=server-build /src/apps/worker/dist ./apps/worker/dist
COPY --from=server-build /src/apps/collaboration/dist ./apps/collaboration/dist
# The API renders the SPA's index.html as the document; the proxy serves every
# other file of the build (apps/api/src/routes/public.ts).
COPY --from=platform-build /src/apps/platform/dist/index.html ./platform/index.html
COPY --from=workspace-client /workspace ./workspace
# The health checks of the three services (bash, not a Node start).
COPY --chmod=0755 deploy/docker/healthcheck /usr/local/bin/lictory-healthcheck
USER node
EXPOSE 3002
HEALTHCHECK --start-interval=1s --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD lictory-healthcheck /readyz "${PORT:-3002}"
CMD ["node", "--enable-source-maps", "apps/api/dist/index.js"]

FROM node:24.24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS marketing
# Preserve the project and bundled-source notices in distributed images.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/lictory/
COPY LICENSES /usr/share/licenses/lictory/bundled/
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=marketing-build /out/ ./
COPY --from=marketing-dependencies /deps/node_modules/ ./node_modules/
USER node
EXPOSE 3000
HEALTHCHECK --start-interval=1s --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/robots.txt').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/marketing/server.js"]

# Runs pending migrations once and exits (deploy/compose.production.yaml `migrate`).
FROM runtime AS migrate
# Preserve the project and bundled-source notices in distributed images.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/lictory/
COPY LICENSES /usr/share/licenses/lictory/bundled/
ENV NODE_ENV=production
WORKDIR /app
COPY --from=migrate-build /out/migrate.mjs ./migrate.mjs
COPY --from=migrate-build /out/database.mjs ./database.mjs
COPY --from=migrate-build /out/backfills ./backfills
# The runner reads the journal and the SQL files; drizzle-kit's schema
# snapshots (drizzle/meta/*_snapshot.json, 32 MB) are for generating them.
COPY drizzle/*.sql ./drizzle/
COPY drizzle/meta/_journal.json ./drizzle/meta/_journal.json
USER node
CMD ["node", "migrate.mjs"]

# Caddy's binary without the file capability the official image gives it.
# Ports 80/443 are bound via the net.ipv4.ip_unprivileged_port_start sysctl
# (compose), so the binary needs no file capability; with all capabilities
# dropped, a capability-bearing binary could not even be executed. Removed in
# a stage of its own: removed in the proxy image, the change would store the
# 47 MB binary a second time on top of the base image's copy.
FROM caddy:2.11-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS caddy
RUN apk add --no-cache libcap-utils && setcap -r /usr/bin/caddy

# Reverse proxy with the SPA's static files (deploy/proxy/Caddyfile): Alpine
# with what the Caddy image adds and the proxy uses (CA certificates, MIME
# types) and the binary above, which is static, so the Alpine release need not
# match the Caddy image's.
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS proxy
# Preserve the project and bundled-source notices in distributed images.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/lictory/
COPY LICENSES /usr/share/licenses/lictory/bundled/
RUN apk add --no-cache ca-certificates mailcap \
 && addgroup -S -g 10001 caddy && adduser -S -D -u 10001 -G caddy caddy \
 && mkdir -p /data /config && chown caddy:caddy /data /config
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config
COPY deploy/proxy/Caddyfile /etc/caddy/Caddyfile
COPY --from=previous-assets /srv/platform/current/assets /srv/platform/previous/assets
COPY --from=platform-build /src/apps/platform/dist /srv/platform/current
# The API renders index.html (social previews); the proxy never serves it.
RUN rm -f /srv/platform/current/index.html
USER caddy
WORKDIR /srv
EXPOSE 80 443 443/udp
HEALTHCHECK --start-interval=1s --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:2019/config/"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]

# Backup, restore and monitoring tooling (deploy/backup, deploy/monitor), plus
# the release's deployment bundle that deploy.sh installs on the server.
FROM postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325 AS ops
# Preserve the project and bundled-source notices in distributed images.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/lictory/
COPY LICENSES /usr/share/licenses/lictory/bundled/
RUN apk add --no-cache age rclone curl bash coreutils jq \
 && mkdir -p /backups && chown postgres:postgres /backups \
 && touch /opt/rclone.conf
# Remotes come from RCLONE_CONFIG_BACKUP_* variables; the file stays empty.
ENV RCLONE_CONFIG=/opt/rclone.conf
COPY deploy/backup/*.sh deploy/monitor/*.sh /opt/lictory/
COPY deploy/monitor/*.sql /opt/lictory/sql/
COPY deploy/compose.production.yaml deploy/compose.external-database.yaml deploy/compose.host-models.yaml deploy/compose.restore-drill.yaml /opt/lictory/deploy/
COPY deploy/postgres /opt/lictory/deploy/postgres
COPY deploy/bin deploy/deploy.sh /opt/lictory/deploy/bin/
# Host installation (lictory CLI, deploy/get.sh): install.sh, timers, templates.
COPY deploy/provision /opt/lictory/deploy/provision
COPY deploy/env /opt/lictory/deploy/env
RUN chmod 0555 /opt/lictory/*.sh /opt/lictory/deploy/bin/* /opt/lictory/deploy/postgres/*.sh /opt/lictory/deploy/provision/*.sh
ENV PATH=/opt/lictory:$PATH
USER postgres
WORKDIR /tmp
ENTRYPOINT []
CMD ["sh", "-c", "echo 'Run: backup.sh | restore.sh | verify.sh | monitor.sh' >&2; exit 64"]
