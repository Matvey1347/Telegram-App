---
id: 9989
title: "Аватар Nexeloq Bot: спокойный зелёный, как у Dev"
project: nexeloq
stage: 2
status: accepting
order: 9989
depends: []
links: ""
origin: owner
estimate: 1
---
Слова владельца (25.12.2026): у обычного бота аватарка не должна быть такой яркой, надо как у Dev.

Причина: `telegram-system-green.png` и `telegram-system-dev-green.png` были салатовыми, а API при старте ставит
эту картинку боту сам. Обе заменены на фирменный зелёный; у основного бота нет плашки DEV.

Приёмка: после деплоя API аватар @nexeloq_bot на t.me того же оттенка, что у @nexeloq_dev_bot, и остаётся таким
после перезапуска. Тест: `system-bot-branding-startup.service.spec.ts` (доля неонового цвета меньше 1%).
