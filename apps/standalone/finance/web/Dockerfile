FROM node:20.19.0-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl fontconfig fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable

COPY . .

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && npm_config_nodedir=/usr/local pnpm install --frozen-lockfile \
    && apt-get purge -y --auto-remove python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# NEXT_PUBLIC_* values are inlined at build time; Railway passes service
# variables to ARGs declared here. The default keeps the same-origin /api proxy.
ARG NEXT_PUBLIC_FINANCE_API_URL=/api

RUN pnpm --filter @telegram-system/shared build \
    && NEXT_PUBLIC_FINANCE_API_URL="$NEXT_PUBLIC_FINANCE_API_URL" pnpm --filter @telegram-system/finance-web build \
    && test -f apps/standalone/finance/web/.next/BUILD_ID

WORKDIR /app/apps/standalone/finance/web

CMD ["sh", "-c", "exec pnpm exec next start --port ${PORT:-3000}"]
