# syntax=docker/dockerfile:1
# Deck image (ADR-0016). Base: node:22-bookworm-slim, pinned by digest; bump it with the tag comment.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS build
# Toolchain only for the build stage, in case a native module has no prebuilt binary.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# .npmrc sets ignore-scripts=true; only the three reviewed native packages build (ADR-0017).
RUN npm ci --no-audit --no-fund \
 && npm rebuild --ignore-scripts=false better-sqlite3 argon2 sharp
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web
RUN npm run build

# Runtime dependencies of the server only (the web app ships as static files).
FROM build AS prod-deps
RUN rm -rf node_modules \
 && npm ci --omit=dev --no-audit --no-fund --workspace=@deck/server --workspace=@deck/shared --include-workspace-root=false \
 && npm rebuild --ignore-scripts=false better-sqlite3 argon2 sharp

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    NODE_OPTIONS=--disable-proto=delete
WORKDIR /app
COPY --from=build --chown=0:0 /src/package.json ./
COPY --from=prod-deps --chown=0:0 /src/node_modules node_modules
COPY --from=build --chown=0:0 /src/packages/shared/package.json packages/shared/
COPY --from=build --chown=0:0 /src/packages/shared/dist packages/shared/dist
COPY --from=build --chown=0:0 /src/apps/server/package.json apps/server/
COPY --from=build --chown=0:0 /src/apps/server/dist apps/server/dist
COPY --from=build --chown=0:0 /src/apps/web/dist apps/web/dist
RUN mkdir -p /data && chown 1001:1001 /data && chmod 0700 /data \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
USER 1001:1001
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/server/dist/index.js"]
