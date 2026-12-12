---
id: 83
title: web typecheck падает в telegram-channel-message-templates-modal.test.tsx
project: nexeloq
stage: 1
status: queued
order: 6
depends: []
links: замечено в PR #80 (R27), #82 (R1), было в main до них
estimate: 1
---
pnpm --filter web typecheck падает на apps/web/src/components/features/telegram/**/telegram-channel-message-templates-modal.test.tsx (строка ~302) уже на main. Починить тип в тесте (без ослабления проверок), убедиться, что typecheck зелёный, добавить это в CI-проверку, если web-checks его не запускает. Мелкая задача, не смешивать с другим.
