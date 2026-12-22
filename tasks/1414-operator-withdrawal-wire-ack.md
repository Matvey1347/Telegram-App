---
id: 1414
title: Принять декодированный ACK отмены расписания Telegram
project: nexeloq
stage: 1
status: accepting
order: 1414
depends: [1381]
links: https://github.com/Matvey1347/Telegram-App/issues/1414
origin: agent
estimate: 1
---

Teleproto декодирует отсутствующее поле `sent_messages` как `null`. Валидатор операторской отмены отклоняет точный ответ Telegram и оставляет блокировку.

Локальная приёмка с PostgreSQL. Пропустить ответы `UpdateShort`, `Updates` и `UpdatesCombined` через реальную TL-сериализацию и декодирование. Точный ACK с отсутствующим полем подтверждает отмену. Любой переданный вектор и ранее неопределённый исход без квитанции сохраняют блокировку Bot API.

2026-12-22: фикс влит в #1415. На свежем `main` затронутые тесты с локальным PostgreSQL прошли (45/45). Ждёт прод-приёмки проверяющим.
