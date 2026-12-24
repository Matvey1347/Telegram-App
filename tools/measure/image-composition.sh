#!/bin/sh
# Task 381: composition of the deployment image after `pnpm install` (Dockerfile
# BUILD_TARGET=progress skips the app builds; the install step is identical).
# Usage: tools/measure/image-composition.sh <image>
set -eu
img="${1:?image}"
docker run --rm --entrypoint sh "$img" -c '
echo "image-dir-total: $(du -sk /app | cut -f1) KiB"
echo "pnpm-store-packages: $(ls /app/node_modules/.pnpm | grep -vc "^node_modules$")"
echo "node_modules-total: $(du -sk /app/node_modules | cut -f1) KiB"
for p in vitest vite tinypool handlebars jest typescript eslint playwright-core; do
  n=$(ls /app/node_modules/.pnpm | grep -c "^$p@" || true); echo "present $p: $n"
done
echo "tasks+docs: $(du -sk /app/tasks /app/docs | awk "{s+=\$1} END {print s}") KiB"
echo ".env files: $(find /app -maxdepth 3 -name ".env*" -not -name ".env.example" -not -path "*/node_modules/*" | wc -l)"
'
