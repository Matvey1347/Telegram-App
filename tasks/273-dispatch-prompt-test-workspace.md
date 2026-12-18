---
id: 273
title: Диспетчер: проверки на проде только в workspace Test, не в Business
project: nexeloq
stage: 1
status: in_progress
order: 273
depends: []
links: hotfix; tools/agents/dispatch.mjs COMMON
origin: owner
estimate: 1
---

# Диспетчер: проверки на проде только в workspace Test

Hotfix. В общем тексте брифа диспетчера (`COMMON`) было правило «проверки на проде делай на главном business workspace владельца», из-за которого проверяющие писали тестовые записи в рабочий workspace. Правило заменено: тесты Nexeloq только в workspace `Test` под пользователем Test Agent из `.env.users`; Business тестовых записей не получает; Groshly только тестовым админом.

## Сценарий приёмки

1. Новый бриф диспетчера (build, verify, finish) не содержит «главном business workspace» и содержит правило про workspace Test.
2. Регрессия: `tools/agents/dispatch.test.mjs`, тест «prod checks run only in the Test workspace».
