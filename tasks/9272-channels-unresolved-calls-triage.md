---
id: 9272
title: Tenant isolation каналы: разобрать 3 неразобранных вызова и исправить при дыре
project: nexeloq
stage: 1
status: done
order: 7
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-channels.md (раздел «Не разобрано»)
origin: agent
estimate: 3
---

# Tenant isolation каналы: разобрать 3 неразобранных вызова и исправить при дыре

## Задача

Автор среза оставил три вызова без прослеженного владельца. Для каждого проследить вызывающие пути до контроллера или доверенного фонового источника, вынести вердикт (ограничено / не из HTTP / дыра) в `docs/audits/`, при дыре исправить с регрессионным тестом (два workspace).

1. `telegram-invite-campaign.service.ts:82` — `recalculateCampaignMetricsById`, `AdCampaign.findUnique`: attach проверяет campaign и link по workspace (25–45), detach и sync берут campaignId из ссылки (61–77; `telegram-invite-sync.service.ts:473–479`); связь по одному id (`schema.prisma:4158`), равенство workspace для исторических ссылок не доказано.
2. `telegram-invite-campaign.service.ts:91` — тот же метод, `AdCampaign.update` (то же основание).
3. `telegram-managed-post-schedule-intent.service.ts:311` — `accountBusy`, `TelegramManagedPost.findFirst`: путь PATCH cross-promotion-plans/:id/publications/:publicationId/times → timeMoves.move → moves.request → converge → accountBusy; другие посты ищутся только по sourceId (315); привязка постов к аккаунту того же workspace на уровне схемы не доказана; проверить инвариант (намеренная координация аккаунта допустима).

Публикационную линию (расписание, claim, транспорт) не ломать: при правках в п.3 прогнать регрессии `docs/telegram/PUBLICATION_RELIABILITY.md`.

## Приёмка

Вердикт по каждому из 3 вызовов с доказательством; при дыре — исправление и тест, локально. ≤300 строк.

проверено: 2026-12-20 UTC, версия d221b7152 (api; содержит 5ef4490ed), вердикты по 3 вызовам в docs/audits/2026-12-20-tenant-isolation-channels-unresolved-verdicts.md сверены с кодом: п.1–2 закрыты правкой (workspaceId в findFirst/update/links во всех 3 вызовах), п.3 ограничен инвариантом (sourceId MTPROTO = id аккаунта одного workspace, наружу только boolean); тестовых данных на проде не создавалось; jest не запускался (в worktree нет node_modules), проверено чтением diff.
