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
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY packages/config packages/config
COPY packages/domain packages/domain
COPY packages/raw-storage packages/raw-storage
COPY packages/ingestion-engine packages/ingestion-engine
COPY packages/database packages/database
COPY packages/backup-engine packages/backup-engine
COPY apps/api apps/api
COPY apps/worker apps/worker
COPY infrastructure/postgres/migrations infrastructure/postgres/migrations
RUN pnpm --filter @universal-brain/api... build \
  && CI=true pnpm install --frozen-lockfile --prod --ignore-scripts

FROM node:22-bookworm-slim AS runtime

RUN if ! command -v setpriv >/dev/null 2>&1; then \
      apt-get update \
      && apt-get install -y --no-install-recommends util-linux \
      && rm -rf /var/lib/apt/lists/*; \
    fi

WORKDIR /app
COPY --from=build /src /app
COPY infrastructure/docker/entrypoint.sh /usr/local/bin/universal-brain-entrypoint
RUN chmod 755 /usr/local/bin/universal-brain-entrypoint \
  && mkdir -p /var/lib/universal-brain/objects

ENV NODE_ENV=production
ENV MIGRATIONS_DIR=/app/infrastructure/postgres/migrations

EXPOSE 4000
ENTRYPOINT ["universal-brain-entrypoint"]
CMD ["node", "apps/api/dist/main.js"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 \
  CMD node --input-type=module -e "const response = await fetch('http://127.0.0.1:4000/health/ready'); if (!response.ok) process.exit(1)"
