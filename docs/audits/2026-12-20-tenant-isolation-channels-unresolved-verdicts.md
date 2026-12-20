# Tenant isolation, каналы: вердикты по 3 неразобранным вызовам (задача 9272)

Основание: `docs/audits/2026-12-20-tenant-isolation-tenant-channels.md`, раздел «Не разобрано». Проверка чтением кода + регрессионный тест.

## 1–2. `telegram-invite-campaign.service.ts:82` (`AdCampaign.findUnique`) и `:91` (`AdCampaign.update`)

Вердикт: **ограничено, с узким остатком, закрыт правкой**. campaignId клиентом не задаётся: HTTP-входы attach, detach и `POST channels/:id/sync/historical` берут workspace из пользователя, фоновые sync — из строки канала.

- Вызывающие: `attachInviteLinkCampaign` (campaign и link выбираются `findFirst` с `workspaceId`, затем равенство канала), `detachInviteLinkCampaign` (link по `workspaceId`; campaignId берётся из самой ссылки), `telegram-invite-sync.service.ts` (campaignId из ссылок, найденных синхронизацией своего канала). Ни один путь не принимает campaignId от клиента без проверки.
- Пути sync до источника: `finalizeInviteLinkSync` (telegram-invite-sync.service.ts:152, :499) ← `syncHistorical` (telegram-channel-historical-sync.service.ts:155, вызов :358) ← (а) контроллер `POST channels/:id/sync/historical` (telegram-channels.controller.ts:613; `workspaceId` из `user.sub` через канал пользователя), (б) доверенные фоновые источники: `telegram-channel-deep-sync.service.ts:42`, `telegram-channel-import-preparation.service.ts:143`, `telegram-channel-sync.orchestrator.ts:172`; там `workspaceId` берётся из строки самого канала, а не из ввода клиента. После правки пересчёт всё равно ограничен этим `workspaceId`.
- Записи `TelegramInviteLink.adCampaignId`: `replaceCampaignInviteLinks` (growth, links фильтруются по `workspaceId`, campaign своего workspace), attach выше. Прямая запись чужой кампании кодом не найдена.
- Остаток: схема (`schema.prisma:4177`) связывает ссылку и кампанию по одному id, workspace не равны на уровне БД, поэтому исторические ссылки с чужим workspace не исключены. Утечки данных нет (метод ничего не возвращает наружу, кроме обновления своей кампании), но метрики кампании A могли бы считаться по ссылкам workspace B.
- Правка: `recalculateCampaignMetricsById(campaignId, workspaceId)` читает кампанию только своего workspace (чужая → `null`, без записи) и считает только ссылки этого workspace; detach, attach и sync передают workspace вызывающего пути. Тест: `telegram-invite-campaign.service.spec.ts` (два workspace).

## 3. `telegram-managed-post-schedule-intent.service.ts:311` (`accountBusy`, `TelegramManagedPost.findFirst`)

Вердикт: **ограничено инвариантом, правка не нужна**.

- Путь PATCH cross-promotion-plans/:id/publications/:publicationId/times → timeMoves.move → moves.request → converge → accountBusy: текущий пост загружается с `workspaceId` (load:527).
- `sourceId` для `sourceType: 'MTPROTO'` — это `TelegramUserAccount.id` (`telegram-user-account-channel-import.ts:223`, `-dialog-sync.ts:183`, `-removal.service.ts:51`), а у аккаунта ровно один `workspaceId` (`schema.prisma:1725`). Пост другого workspace с тем же id аккаунта означает тот же физический аккаунт, то есть занятость реальна: это намеренная координация аккаунта, а не пересечение арендаторов.
- Результат функции — только boolean (`Boolean(sending)`), содержимое чужого поста не возвращается. Фильтр по workspace в публикационной линии не добавлялся намеренно (не трогать claim/расписание).
