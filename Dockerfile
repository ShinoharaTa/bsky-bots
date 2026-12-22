# syntax=docker/dockerfile:1

# 常駐スケジューラ（dist/scheduler/main.js）を動かすイメージ。
# GitHub Actions（.github/workflows/image.yml）が linux/amd64 でビルドし、GHCR に push する。
# 実行先は Proxmox VE の OCI イメージ由来の LXC（unprivileged）。手順は DEPLOYMENT.md。
# 設定はすべて環境変数。状態は /data にだけ書く。

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ビルドのたびに typecheck・lint・test を通す（落ちたらイメージを作らない）。
FROM deps AS build
COPY . .
RUN npm run typecheck && npm run lint && npm test && npm run build

FROM node:24-slim AS runtime
# tini: PID 1 でシグナルを転送し、ゾンビを回収する。
# DL3008: tini の版は固定しない。ベースイメージの Debian の版に任せる
# （固定すると、その版が apt のリポジトリから消えたときにビルドが落ちる）。
# hadolint ignore=DL3008
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
  TZ=Asia/Tokyo \
  STATE_DIR=/data \
  HOST=0.0.0.0 \
  PORT=8080 \
  RUN_UID=1000 \
  RUN_GID=1000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY docker/entrypoint.sh /usr/local/bin/bsky-bots-entrypoint
# どの uid で起動しても書けるようにする（1777）。
# VOLUME は書かない（マウントは Proxmox の mount point で行う）。
RUN chmod 0755 /usr/local/bin/bsky-bots-entrypoint && mkdir -p /data && chmod 1777 /data
EXPOSE 8080
# Proxmox は HEALTHCHECK を実行しない。外からは HTTP の /healthz で確かめる。
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/app/dist/scheduler/healthcheck.js"]
STOPSIGNAL SIGTERM
# USER は書かない。Proxmox の新しい mount point は CT 内の root 所有で作られるので、
# root で起動して /data の所有者を直し、RUN_UID（既定 1000）に落としてから node を実行する。
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/bsky-bots-entrypoint"]
CMD ["node", "dist/scheduler/main.js"]
