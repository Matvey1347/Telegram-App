FROM node:22-alpine
WORKDIR /app
COPY tools/agents/progress-host.mjs tools/agents/progress-host.mjs
COPY tools/agents/progress-site tools/agents/progress-site
COPY apps/web/public/brand/nexeloq-pwa-192.png apps/web/public/brand/nexeloq-pwa-192.png
COPY apps/web/public/brand/groshly-icon.png apps/web/public/brand/groshly-icon.png
USER node
CMD ["node", "tools/agents/progress-host.mjs"]
