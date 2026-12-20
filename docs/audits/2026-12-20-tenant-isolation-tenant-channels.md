# Аудит изоляции tenant: Telegram channels — промежуточный отчёт

База: `origin/main` `c4054cb892bfeed0859e3275a04ccb01c8ac01fb`. Срез — строки раздела «Не разобрано» исходного аудита для четырёх указанных каталогов. Всего: 191; ограничено ранее: 28; не из HTTP (только тестовый код): 52; подтверждённых дыр: 0; не разобрано: 111. Ноль подтверждённых дыр не означает отсутствие дыр в непроверенном остатке.

Инвентаризация запущена: `node tools/audit/tenant-prisma-inventory.cjs`; исходный список зафиксирован в `docs/audits/2026-12-20-tenant-isolation.md`. Ниже классификация по каждому исходному вызову. Проверка основана на чтении кода, не на выполнении тестов. Предварительные проверки и последующие операции по ID могут требовать отдельной оценки конкурентного изменения владельца; здесь такая неизменность не доказана.

## Дыры

Подтверждённых в разобранной части нет.

## Ограничено ранее

| Вызов | Контроллер и подтверждение |
| --- | --- |
| `apps/api/src/domains/telegram/telegram-channel-networks/telegram-channel-networks.service.ts:635` — TelegramChannelNetwork.update | PATCH `telegram-channel-networks/:id`, controller:82; `update` проверяет `id, workspaceId` на строке 608 до записи. |
| `apps/api/src/domains/telegram/telegram-channel-networks/telegram-channel-networks.service.ts:673` — TelegramChannelNetwork.delete | DELETE `telegram-channel-networks/:id`, controller:92; `remove` проверяет `id, workspaceId` на строке 666 до удаления. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-insights.service.ts:162` — TelegramChannelAdAnalysis.update | PATCH `telegram-channels/:id/ad-analyses/:analysisId`, telegram-channels.controller.ts:453 → telegram-channels.service.ts:228; поиск анализа по `id, workspaceId, telegramChannelId` на строке 138. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-insights.service.ts:202` — TelegramChannelAdAnalysis.delete | DELETE `telegram-channels/:id/ad-analyses/:analysisId`, telegram-channels.controller.ts:463 → telegram-channels.service.ts:229; поиск анализа по `id, workspaceId, telegramChannelId` на строке 196. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-insights.service.ts:284` — TelegramPost.update | PATCH `telegram-channels/:channelId/posts/:postId/manual-metrics`, telegram-channels.controller.ts:741 → telegram-channels.service.ts:237; поиск поста по `id, workspaceId, telegramChannelId` на строке 280. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-lifecycle.service.ts:355` — TelegramChannel.delete | DELETE telegram-channels/:id, telegram-channels.controller.ts:587 → remove; workspace определён и канал проверен через catalog.findOne на строках 318–320. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-content-hypotheses.service.ts:312` — TelegramContentHypothesis.update | PATCH content-hypotheses/:hypothesisId, telegram-content-hypotheses.controller.ts:51 → update; проверка `id, workspaceId, telegramChannelId` на строке 301. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-command.service.ts:111` — PostGroup.update | POST sidebar reorder, telegram-channels.controller.ts:231 → reorderManagedPostSidebar; группы и посты загружены по workspace и каналу на строках 84–93, затем полный порядок проверен на строках 99–103. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-command.service.ts:115` — TelegramManagedPost.update | POST sidebar reorder, telegram-channels.controller.ts:231 → reorderManagedPostSidebar; группы и посты загружены по workspace и каналу на строках 84–93, затем полный порядок проверен на строках 99–103. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-command.service.ts:228` — TelegramPostBatchPost.update | PATCH telegram-post-batches/:id, telegram-post-batches.controller.ts:89 → update; партия отобрана по workspace на строках 176–184, ID постов проверены по её списку на строках 188–198; транзакция повторно проверяет workspace/version на строке 210. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-command.service.ts:297` — TelegramPostBatch.update | POST telegram-post-batches/:id/posts, telegram-post-batches.controller.ts:105 → addPost; партия выбрана по id и workspace на строке 256, обновляется найденный ID. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-calendar-planner.service.ts:146` — TelegramPostPlannerFormat.update | PATCH `telegram-channels/:id/managed-posts/calendar-planner/formats/:formatId`, telegram-post-calendar-planner.controller.ts:56; `channelContext` строки 69–77 и `requireFormat` строки 628–641 проверяют канал и формат в workspace. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-calendar-planner.service.ts:169` — TelegramPostPlannerFormat.delete | DELETE `telegram-channels/:id/managed-posts/calendar-planner/formats/:formatId`, telegram-post-calendar-planner.controller.ts:66; `channelContext` строки 69–77 и `requireFormat` строки 628–641 проверяют канал и формат в workspace. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-calendar-planner.service.ts:249` — TelegramPostPlannerSlot.update | PATCH `telegram-channels/:id/managed-posts/calendar-planner/slots/:slotId`, telegram-post-calendar-planner.controller.ts:89; канал проверяется в `channelContext` на строке 69, слот — по workspace и каналу на строке 227. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-calendar-planner.service.ts:274` — TelegramPostPlannerSlot.delete | DELETE `telegram-channels/:id/managed-posts/calendar-planner/slots/:slotId`, telegram-post-calendar-planner.controller.ts:99; канал проверяется в `channelContext` на строке 69, слот — по workspace и каналу на строке 266. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-groups.service.ts:371` — TelegramManagedPost.update | telegram-channel-post-groups.controller.ts:58 → createPostGroup; канал проверен по workspace на строке 297, все postIds по workspace и каналу на строках 341–355. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-groups.service.ts:467` — PostGroup.update | telegram-channel-post-groups.controller.ts:84 → updatePostGroup; `postGroupForWorkspace` на строке 451 проверяет `id, workspaceId` в telegram-post-group.store.ts:435. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-groups.service.ts:509` — PostGroup.delete | telegram-channel-post-groups.controller.ts:93 → deletePostGroup; `postGroupForWorkspace` на строке 494 проверяет `id, workspaceId` в telegram-post-group.store.ts:435. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-groups.service.ts:549` — TelegramManagedPost.update | telegram-channel-post-groups.controller.ts:101 → addPostsToGroup; группа проверяется по workspace на строке 517, посты по workspace и каналу на строках 528–540. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-groups.service.ts:591` — TelegramManagedPost.update | telegram-channel-post-groups.controller.ts:110 → removePostFromGroup; поиск поста по `id, groupId, workspaceId` на строке 585. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-groups.service.ts:630` — TelegramManagedPost.update | telegram-channel-post-groups.controller.ts:119 → reorderPostGroup; посты и группа выбираются по workspace на строках 614–623, полный порядок проверяется на строке 624. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-publication-schedules.service.ts:196` — TelegramPublicationSchedule.update | PATCH `telegram-publication-schedules/:id`, telegram-publication-schedules.controller.ts:57; расписание найдено по `id, workspaceId` на строке 176. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-publication-schedules.service.ts:227` — TelegramPublicationSchedule.findUniqueOrThrow | PATCH `telegram-publication-schedules/:id`, telegram-publication-schedules.controller.ts:57; расписание найдено по `id, workspaceId` на строке 176. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-publication-schedules.service.ts:297` — TelegramChannelPublicationScheduleAssignment.upsert | PUT `telegram-channels/:channelId/publication-schedule`, telegram-publication-schedules.controller.ts:93; `channel` проверяет channelId по workspace на строке 243, расписание по workspace на строке 279. |
| `apps/api/src/domains/telegram/telegram-custom-emoji/telegram-custom-emoji.service.ts:237` — TelegramCustomEmojiPack.update | POST `telegram-custom-emoji-packs/import`, telegram-custom-emoji.controller.ts:34; поиск existing по составному `workspaceId_shortName` на строке 229; обновляется найденный ID. Иные вызывающие пути importPack требуют отдельной проверки. |
| `apps/api/src/domains/telegram/telegram-sync/daily-analytics-sync.service.ts:158` — AdCampaign.update | POST `telegram-sync/daily-analytics/run`, telegram-sync.controller.ts:69, передаёт workspace текущего пользователя; campaigns выбираются по workspace на строках 141–153. Планировщик вызывает тот же метод в доверенном фоновом контексте scheduled-task-executor.service.ts:303. |
| `apps/api/src/domains/telegram/telegram-sync/daily-analytics-sync.service.ts:179` — DailyAnalyticsSyncRun.update | POST `telegram-sync/daily-analytics/run`, telegram-sync.controller.ts:69, передаёт workspace текущего пользователя; обновляется запись run, только что созданная на строке 38. Также вызывается планировщиком scheduled-task-executor.service.ts:303. |
| `apps/api/src/domains/telegram/telegram-sync/daily-analytics-sync.service.ts:204` — DailyAnalyticsSyncRun.update | POST `telegram-sync/daily-analytics/run`, telegram-sync.controller.ts:69, передаёт workspace текущего пользователя; обновляется запись run, только что созданная на строке 38. Также вызывается планировщиком scheduled-task-executor.service.ts:303. |

## Не из HTTP: тестовый код

Следующие обращения находятся непосредственно в `*.spec.ts`, выполняются тестовым раннером и не являются HTTP-маршрутами приложения. Это не классифицирует тестируемые сервисы.

| Вызов | Операция |
| --- | --- |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-structure.postgres.spec.ts:372` | TelegramAiPostingRubric.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-deletion.postgres.integration.spec.ts:125` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:63` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:140` | TelegramManagedPostNativeRecovery.deleteMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:181` | TelegramManagedPostNativeRecovery.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:191` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:215` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:222` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:252` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:280` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:315` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:424` | TelegramManagedPost.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:463` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:476` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:490` | TelegramManagedPost.deleteMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:553` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:559` | TelegramManagedPost.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:568` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:579` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:584` | TelegramManagedPost.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:596` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:601` | TelegramManagedPost.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.postgres.integration.spec.ts:656` | TelegramManagedPost.deleteMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:124` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:128` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:143` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:153` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:198` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:209` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:242` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:267` | TelegramManagedPost.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:324` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:369` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:402` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:434` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:472` | TelegramManagedPostSendOperation.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:521` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:529` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:533` | TelegramManagedPostSendOperation.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:571` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:619` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:636` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:685` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:695` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:706` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:734` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:742` | PostGroup.delete |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:748` | TelegramChannel.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:752` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:817` | TelegramManagedPost.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:943` | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.postgres.integration.spec.ts:1037` | TelegramInviteLink.findUniqueOrThrow |

## Не разобрано

Для каждого вызова ниже не прослежены все вызывающие пути до контроллера или доверенного фонового источника; ограничение владельца не установлено.

| Вызов | Метод | Операция |
| --- | --- | --- |
| `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts:52` | ChannelAvatarEmojiProcessorService.enqueueInitial | TelegramChannel.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts:73` | ChannelAvatarEmojiProcessorService.enqueue | TelegramChannel.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts:79` | ChannelAvatarEmojiProcessorService.enqueue | TelegramChannel.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts:108` | ChannelAvatarEmojiProcessorService.process | TelegramChannel.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts:123` | ChannelAvatarEmojiProcessorService.process | TelegramChannel.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts:241` | ChannelAvatarEmojiProcessorService.process | TelegramChannel.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot-channel.service.ts:171` | TelegramAiPostingAutopilotChannelService.run | TelegramManagedPost.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot-channel.service.ts:380` | TelegramAiPostingAutopilotChannelService.stage | TelegramAiPostingAutopilotRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:127` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingSettings.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:164` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingSettings.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:193` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingSettings.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:197` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingAutopilotRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:208` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingSettings.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:240` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingSettings.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:244` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingAutopilotRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:257` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingAutopilotRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:275` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingAutopilotRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot.service.ts:296` | TelegramAiPostingAutopilotService.processDueBatch | TelegramAiPostingSettings.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-content-model.service.ts:110` | TelegramAiPostingContentModelService.replace | TelegramAiPostingIdea.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-generation-store.ts:71` | createTelegramAiPostingGenerationRun | TelegramAiPostingTestRun.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-generator.service.ts:157` | TelegramAiPostingGeneratorService.generate | TelegramAiPostingTestRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-generator.service.ts:188` | TelegramAiPostingGeneratorService.generate | TelegramAiPostingTestRun.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-performance.service.ts:110` | TelegramAiPostingPerformanceService.classifyPosts | TelegramPost.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-progress.ts:117` | recoverInterruptedAiPostingRun | TelegramAiPostingTestRun.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-progress.ts:129` | readTelegramAiPostingRunProgress | TelegramAiPostingTestRun.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting.service.ts:446` | TelegramAiPostingService.save | TelegramAiPostingSettings.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-broadcast-stats.service.ts:97` | TelegramBroadcastStatsService.syncBroadcastStatsForWorkspace | TelegramChannelStatsSnapshot.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-broadcast-stats.service.ts:132` | TelegramBroadcastStatsService.syncBroadcastStatsForWorkspace | TelegramChannelStatsPoint.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-access.service.ts:620` | TelegramChannelAccessService.refreshMtprotoAccountCapabilities | TelegramUserAccountIntegration.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-analytics.service.ts:35` | TelegramChannelAnalyticsService.findChannelById | TelegramChannel.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:59` | TelegramChannelCatalogService.postSyncLimitForChannel | TelegramChannel.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-import-preparation.service.ts:222` | TelegramChannelImportPreparationService.markInvalidSession | TelegramUserAccountIntegration.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-import.service.ts:282` | TelegramChannelImportService.importChannel | TelegramChannel.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-sync.orchestrator.ts:67` | TelegramChannelSyncOrchestrator.syncNow | TelegramChannel.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-invite-attribution.service.ts:55` | TelegramInviteAttributionService.reattributeWorkspaceInviteLinks | TelegramInviteLink.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-invite-campaign.service.ts:82` | TelegramInviteCampaignService.recalculateCampaignMetricsById | AdCampaign.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-invite-campaign.service.ts:91` | TelegramInviteCampaignService.recalculateCampaignMetricsById | AdCampaign.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-invite-link-maintenance.service.ts:201` | TelegramInviteLinkMaintenanceService.refreshInactive | TelegramChannel.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-invite-link-maintenance.service.ts:246` | TelegramInviteLinkMaintenanceService.remapTemplateOverrides | TelegramChannelMessageTemplate.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:225` | TelegramInvitePersistenceService.persistInviteLinkWithoutRequestedCountRaw | TelegramInviteLink.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-delivery-dispatcher.service.ts:333` | TelegramManagedPostDeliveryDispatcherService.run | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-history.service.ts:233` | TelegramManagedPostHistoryService.restoreManagedPostRevision | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity-reconcile.service.ts:97` | TelegramManagedPostIdentityReconcileService.reconcile | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity-reconcile.service.ts:383` | TelegramManagedPostIdentityReconcileService.reconcile | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity-reconcile.service.ts:392` | TelegramManagedPostIdentityReconcileService.reconcile | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-links.service.ts:121` | TelegramManagedPostLinksService.setManagedPostTelegramUrl | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-links.service.ts:152` | TelegramManagedPostLinksService.setManagedPostTelegramUrl | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-links.service.ts:203` | TelegramManagedPostLinksService.setManagedPostTelegramUrl | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-links.service.ts:232` | TelegramManagedPostLinksService.setManagedPostTelegramUrl | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-move.service.ts:166` | TelegramManagedPostMoveService.moveManagedPostInternal | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-move.service.ts:189` | TelegramManagedPostMoveService.moveManagedPostInternal | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-move.service.ts:401` | TelegramManagedPostMoveService.movePostGroup | PostGroup.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-native-recovery.store.ts:75` | TelegramManagedPostNativeRecoveryStore.prepare | TelegramManagedPostNativeRecovery.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-native-recovery.store.ts:134` | TelegramManagedPostNativeRecoveryStore.prepare | TelegramManagedPostNativeRecovery.findUniqueOrThrow |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts:751` | TelegramManagedPostPublicationService.returnManagedPostToDraft | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publisher.service.ts:266` | TelegramManagedPostPublisherService.publishManagedPost | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publisher.service.ts:550` | TelegramManagedPostPublisherService.publishManagedPost | TelegramManagedPost.findUnique |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-reconciliation.service.ts:134` | TelegramManagedPostReconciliationService.deleteDueManagedPosts | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-remote-deletion.service.ts:446` | TelegramManagedPostRemoteDeletionService.resolveNativeScheduledPosts | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-remote-sync.service.ts:251` | TelegramManagedPostRemoteSyncService.syncManagedPosts | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-remote-sync.service.ts:313` | TelegramManagedPostRemoteSyncService.syncManagedPosts | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-rescheduler.service.ts:270` | TelegramManagedPostReschedulerService.rescheduleChannelScheduledPosts | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-admission.ts:143` | releaseManagedPostSchedule | TelegramManagedPostScheduleAdmission.deleteMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-admission.ts:157` | persistLocalManagedPostSchedule | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts:120` | TelegramManagedPostScheduleIntentService.convergeDue | TelegramManagedPost.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts:279` | TelegramManagedPostScheduleIntentService.later | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts:311` | TelegramManagedPostScheduleIntentService.accountBusy | TelegramManagedPost.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts:411` | TelegramManagedPostScheduleIntentService.pass | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts:427` | TelegramManagedPostScheduleIntentService.pass | TelegramManagedPostNativeRecovery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-scheduled-reset.service.ts:80` | TelegramManagedPostScheduledResetService.resetChannelScheduledPosts | TelegramManagedPost.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-scheduled-reset.service.ts:129` | TelegramManagedPostScheduledResetService.resetChannelScheduledPosts | TelegramManagedPost.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:228` | TelegramManagedPostSendJournalService.begin | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:253` | TelegramManagedPostSendJournalService.confirmed | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:266` | TelegramManagedPostSendJournalService.confirmed | TelegramManagedPostSendOperation.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:284` | TelegramManagedPostSendJournalService.rejected | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:301` | TelegramManagedPostSendJournalService.unknown | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:458` | TelegramManagedPostSendJournalService.runOperation | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-operator-send.service.ts:115` | TelegramOperatorSendService.send | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-operator-send.service.ts:124` | TelegramOperatorSendService.send | TelegramManagedPostSendOperation.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-overdue-post-alert.service.ts:171` | TelegramOverduePostAlertService.processOverdue | TelegramManagedPostOverdueAlert.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-overdue-post-alert.service.ts:183` | TelegramOverduePostAlertService.processOverdue | TelegramManagedPostOverdueAlert.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-overdue-post-alert.service.ts:280` | TelegramOverduePostAlertService.reserve | TelegramManagedPostOverdueAlert.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-claim-lease.service.ts:47` | TelegramPostBatchClaimLeaseService.renew | TelegramPostBatchDelivery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-dispatch.service.ts:244` | TelegramPostBatchDispatchService.dispatch | TelegramPostBatch.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-import.service.ts:260` | TelegramPostBatchImportService.importPost | TelegramPostBatchPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-lifecycle.service.ts:103` | TelegramPostBatchLifecycleService.claimPublish | TelegramPostBatchDelivery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-lifecycle.service.ts:185` | TelegramPostBatchLifecycleService.claimDeletion | TelegramPostBatchDelivery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-lifecycle.service.ts:247` | TelegramPostBatchLifecycleService.claimedRows | TelegramPostBatchDelivery.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-lifecycle.service.ts:301` | TelegramPostBatchLifecycleService.markPublished | TelegramPostBatchDelivery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-lifecycle.service.ts:351` | TelegramPostBatchLifecycleService.markFailure | TelegramPostBatchDelivery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-lifecycle.service.ts:368` | TelegramPostBatchLifecycleService.transitionTerminal | TelegramPostBatchDelivery.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-status.service.ts:53` | TelegramPostBatchStatusService.refreshMany | TelegramPostBatch.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-batch-status.service.ts:113` | TelegramPostBatchStatusService.updateStatus | TelegramPostBatch.updateMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:122` | TelegramPostGroupStore.ensureAdvertiseSystemGroup | PostGroup.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:154` | TelegramPostGroupStore.ensureAdvertiseSystemGroup | PostGroup.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:203` | TelegramPostGroupStore.ensureSystemBotPostsGroup | PostGroup.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:219` | TelegramPostGroupStore.ensureSystemBotPostsGroup | PostGroup.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:264` | TelegramPostGroupStore.ensureMutualPromotionSystemGroup | PostGroup.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:284` | TelegramPostGroupStore.ensureMutualPromotionSystemGroup | PostGroup.upsert |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:402` | TelegramPostGroupStore.ensureTelegramImportedSystemGroup | PostGroup.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-group.store.ts:412` | TelegramPostGroupStore.ensureTelegramImportedSystemGroup | PostGroup.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-media-backfill.service.ts:108` | TelegramPostMediaBackfillService.migrateManagedPostDataUrls | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-media-backfill.service.ts:228` | TelegramPostMediaBackfillService.backfillSynchronizedPosts | TelegramPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-metrics.service.ts:395` | TelegramPostMetricsService.persistPostMetrics | TelegramPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-metrics.service.ts:448` | TelegramPostMetricsService.persistPostMetrics | TelegramPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-post-performance-recompute.ts:69` | recomputeTelegramPostPerformanceBatch | TelegramPost.findMany |
| `apps/api/src/domains/telegram/telegram-channels/telegram-production-recovery-transport.service.ts:370` | TelegramProductionRecoveryTransportService.claimedPost | TelegramManagedPost.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-publisher-rights-precheck.service.ts:202` | TelegramPublisherRightsPrecheckService.checkChannel | TelegramChannel.findFirst |
| `apps/api/src/domains/telegram/telegram-channels/telegram-remote-scheduled-post-import.service.ts:207` | TelegramRemoteScheduledPostImportService.syncRemoteScheduledManagedPosts | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-remote-scheduled-post-import.service.ts:256` | TelegramRemoteScheduledPostImportService.syncRemoteScheduledManagedPosts | TelegramManagedPost.update |
| `apps/api/src/domains/telegram/telegram-channels/telegram-unified-import.service.ts:412` | TelegramUnifiedImportService.apply | TelegramContentHypothesis.findUniqueOrThrow |
