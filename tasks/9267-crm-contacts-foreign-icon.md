---
id: 9267
title: Tenant isolation CRM P2: GET /telegram-crm/contacts читает чужую иконку
project: nexeloq
stage: 1
status: done
order: 2
depends: []
links: PR #1157; аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-crm.md (ДЫРА P2); высокий приоритет
origin: agent
estimate: 3
---

# Tenant isolation CRM P2: GET /telegram-crm/contacts читает чужую иконку

## Находка (P2)

`GET /telegram-crm/contacts` (`telegram-crm.controller.ts:63`) берёт iconId из JSON локального взаимопиара и читает `Icon` только по id (`telegram-crm-contact-read.service.ts:135–145,187–195`), возвращая name/emoji/imageUrl в `iconPresentation` (`telegram-crm-contact-read-model.ts:249–256`). Черновик с `draft.post.iconId` чужой иконки (`cross-promotion-plans.controller.ts:130–136`, `cross-promotion-plan-draft.service.ts:38–56`) привязывается к контакту через PATCH `:id/details` без повторной проверки (`cross-promotion-plans.service.ts:332–363`).

## Что исправить

- Ограничить выборку иконок текущим `workspaceId` или общими (`null`).
- Валидировать iconId при сохранении черновика взаимопиара.

## Тесты

Регрессия: иконка второго workspace, iconId внедрён в локальный план → CRM не возвращает её поля; локальные и общие иконки остаются доступны.

## Приёмка

Локально: чужая иконка не раскрывается, своя и общая показываются. ≤300 строк.

проверено: 2026-12-22 (UTC), версия a3dade27b83d7db4b565617cb7eaedb8233ea1e1 (API; web 8cdd58e34), прод, workspace Test под Test Agent: черновик ВП с несуществующим и нестроковым iconId, PATCH черновика и details с несуществующим iconId → 400 «Promotion icon is unavailable»; своя иконка сохраняется и видна в GET /telegram-crm/contacts; черновик и иконка удалены, маркера ZZ-9267-20261222 нет, у контакта снова 0 ВП. Чужую иконку в плане и общую иконку на проде не воспроизводили (нет доступа): их покрывают регрессионные тесты сервисов (локально прошли).
