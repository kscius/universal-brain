FROM node:22-bookworm-slim AS build

RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /src

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages/config/package.json packages/config/
COPY packages/domain/package.json packages/domain/
COPY packages/raw-storage/package.json packages/raw-storage/
COPY packages/ingestion-engine/package.json packages/ingestion-engine/
COPY packages/database/package.json packages/database/
COPY packages/sdk/package.json packages/sdk/
COPY packages/backup-engine/package.json packages/backup-engine/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/mcp/package.json apps/mcp/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/dashboard/tsconfig.json apps/dashboard/
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY apps/dashboard/src apps/dashboard/src
RUN pnpm --filter @universal-brain/dashboard... build

FROM node:22-bookworm-slim AS runtime

RUN if ! command -v setpriv >/dev/null 2>&1; then \
      apt-get update \
      && apt-get install -y --no-install-recommends util-linux \
      && rm -rf /var/lib/apt/lists/*; \
    fi

WORKDIR /app
COPY --from=build /src/apps/dashboard/dist /app/apps/dashboard/dist
COPY infrastructure/docker/entrypoint.sh /usr/local/bin/universal-brain-entrypoint
RUN chmod 755 /usr/local/bin/universal-brain-entrypoint \
  && mkdir -p /var/lib/universal-brain/objects

ENV NODE_ENV=production
ENV DASHBOARD_PORT=4002
ENV API_ORIGIN=http://api:4000

EXPOSE 4002
ENTRYPOINT ["universal-brain-entrypoint"]
CMD ["node", "apps/dashboard/dist/main.js"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node --input-type=module -e "const response = await fetch('http://127.0.0.1:4002/health/live'); if (!response.ok) process.exit(1)"
