---
id: 31
title: Роли: инвестор, владелец, продавец, контент-менеджер
project: nexeloq
stage: 1
status: in_progress
order: 88
depends: []
links: 
estimate: 6
---
Инвестор видит только экраны с цифрами и графиками, без кнопок изменения и удаления. Владелец может и инвестировать, и работать на бизнес. Продавец продаёт рекламу и ВП, может получать зарплату. Контент-менеджер (уже сделан правильно) отвечает только за контент и может получать зарплату. Права проверяются на API, не только в UI.

## Прогресс
- Срез 1 (PR #671, влит): пресеты ролей investor/seller/contentManager в `packages/shared`, `GET /workspace-roles/presets`.
- Ревью (Codex): блокеры уровня задачи, не дефекты среза: (1) пресеты не применяются в UI создания роли; (2) права на API не проверены.
- Срез 2 (следующий): аудит мутирующих эндпойнтов без проверки прав (эвристика: контроллеры с @Post/@Patch/@Delete без вызова workspace-authorization: finance accounts/transactions/transfers/categories, telegram-ad-sales catalog/crm, telegram-crm, channel-networks, templates); тесты «investor получает 403 на запись», «seller не пишет в finance».
- Срез 3: кнопка «Создать из пресета» в UI ролей, скрытие кнопок изменения для инвестора.
