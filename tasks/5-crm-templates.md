---
id: 5
title: Шаблоны CRM
project: nexeloq
stage: 1
status: done
order: 50
depends: [0]
links: issue #20, PR #13
estimate: 3
---
Код на проде, ждёт приёмки владельцем. docs/ROADMAP.md, раздел 5.

## Приёмка — 2026-12-20

Локально: профильные тесты (web vitest 114/114, API jest 130/130 на ветке от main). Прод: версия деплоя содержит коммиты, дымовая проверка api/www/groshly health = 200, тестовых данных на проде не создавалось.

проверено: 2026-12-20 UTC, версия 9cddd5fc16885cb88495f2ecc705901e21231f0c, PR #13 входит в деплой; crm-message-template-picker/source.test и telegram-channel-message-templates API-тесты зелёные; health 200.
