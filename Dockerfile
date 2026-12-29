FROM node:20.19.0-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl fontconfig fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable

# Codex CLI runs a workspace's own ChatGPT subscription (apps/api/src/domains/operations/ai/codex-cli.ts).
RUN npm install -g @openai/codex@0.179.0 && npm cache clean --force

COPY . .

# Public web build inputs. Railway passes service variables to ARGs that are
# declared here; the defaults keep the combined API image on its same-origin
# proxy, while the standalone Nexeloq Web service sets them to call the API
# directly (NEXT_PUBLIC_* values are inlined at build time).
ARG NEXT_PUBLIC_API_URL=/api
ARG RAILWAY_API_PROXY=true
ARG RAILWAY_GIT_COMMIT_SHA

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && npm_config_nodedir=/usr/local pnpm install --frozen-lockfile \
    && apt-get purge -y --auto-remove python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# Railway currently builds every service from this shared root image (a root
# railway.json overrides per-service Dockerfile settings). BUILD_TARGET selects
# the build: "all" (default) builds API, web and Finance API; "finance-web"
# builds only the standalone Groshly web app; "progress" skips all builds (private
# progress host, started with `node tools/agents/progress-host.mjs`).
ARG BUILD_TARGET=all
ARG NEXT_PUBLIC_FINANCE_API_URL=/api
# Next bakes the /api rewrite target at build time.
ARG FINANCE_API_PROXY_URL=

RUN if [ "$BUILD_TARGET" = "progress" ]; then \
      echo "progress host: no application build"; \
    elif [ "$BUILD_TARGET" = "finance-web" ]; then \
      pnpm --filter @telegram-system/shared build \
      && NEXT_PUBLIC_FINANCE_API_URL="$NEXT_PUBLIC_FINANCE_API_URL" FINANCE_API_PROXY_URL="$FINANCE_API_PROXY_URL" pnpm --filter @telegram-system/finance-web build \
      && test -f apps/standalone/finance/web/.next/BUILD_ID; \
    else \
      DATABASE_URL='postgresql://build:build@localhost:5432/build' \
      pnpm --filter api exec prisma generate \
      && pnpm --filter @telegram-system/shared build \
      && pnpm --filter api build \
      && NEXT_PUBLIC_API_URL="$NEXT_PUBLIC_API_URL" RAILWAY_API_PROXY="$RAILWAY_API_PROXY" pnpm --filter web build \
      && pnpm --filter finance-api prisma:generate \
      && pnpm --filter finance-api build \
      && test -f apps/standalone/finance/api/dist/main.js; \
    fi

CMD ["node", "scripts/deployment/start-railway.mjs"]
