# Tenant isolation: tenant-finance (незавершённое ревью)

Всего: 82; ограничено ранее или до использования: 21; не из HTTP: 24; подтверждённых дыр: 0; не разобрано: 37. Отсутствие подтверждённых дыр не означает их отсутствия.

Проверка основана на исходном списке инвентаризации; остальные цепочки вызовов ещё не прослежены. Для связанных транзакций инвестиций необходимо отдельно подтвердить целостность связи.

| Вызов | Статус |
|---|---|
| `apps/api/src/domains/finance/finance-categories/finance-categories.service.ts:236` | Ограничено ранее: ID получены из выборки по workspaceId в finance-categories.service.ts:210. |
| `apps/api/src/domains/finance/finance-categories/finance-categories.service.ts:288` | Ограничено ранее: выборка по workspaceId в finance-categories.service.ts:118. |
| `apps/api/src/domains/finance/finance-categories/finance-categories.service.ts:322` | Ограничено ранее: выборка по workspaceId в finance-categories.service.ts:118. |
| `apps/api/src/domains/finance/investments/investments.service.ts:271` | Не разобрано: цепочка вызовов не прослежена. |
| `apps/api/src/domains/finance/investments/investments.service.ts:288` | Ограничено ранее: investment.findFirst по id и workspaceId и requireOwnOrAny в investments.service.ts:208. |
| `apps/api/src/domains/finance/investments/investments.service.ts:336` | Не разобрано: цепочка вызовов не прослежена. |
| `apps/api/src/domains/finance/investments/investments.service.ts:338` | Ограничено ранее: investment.findFirst по id и workspaceId и requireOwnOrAny в investments.service.ts:318. |
| `apps/api/src/domains/finance/transactions/transaction-investment-sync.service.ts:43` | Не разобрано: цепочка вызовов не прослежена. |
| `apps/api/src/domains/finance/transactions/transaction-investment-sync.service.ts:54` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ai/finance-ai-analytics.service.ts:174` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ai/finance-ai-analytics.service.ts:324` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ai/finance-ai-config.service.ts:148` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ai/finance-ai-config.service.ts:247` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ai/finance-ai-credential.service.ts:15` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ai/finance-ai.provider.ts:575` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/branding/finance-bot-branding.service.ts:43` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:204` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:225` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:315` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:451` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:464` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:484` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:497` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:524` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:539` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-chat-flow.service.ts:551` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:101` | Ограничено после чтения до использования: belongsToInput проверяет profileId и идентичность (finance-proposal.service.ts:104,289); POST entry/:token/confirm, finance-ultimate.controller.ts:156. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:123` | Ограничено после чтения до использования: belongsToInput проверяет profileId (finance-proposal.service.ts:126,289); POST entry/:token/confirm, finance-ultimate.controller.ts:156. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:140` | Ограничено ранее: proposal проверен belongsToInput по profileId (finance-proposal.service.ts:123–127,289); POST entry/:token/confirm, finance-ultimate.controller.ts:156. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:149` | Ограничено ранее: proposal проверен belongsToInput по profileId (finance-proposal.service.ts:123–127,289); POST entry/:token/confirm, finance-ultimate.controller.ts:156. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:189` | Ограничено ранее: proposal проверен belongsToInput по profileId (finance-proposal.service.ts:123–127,289); POST entry/:token/confirm, finance-ultimate.controller.ts:156. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:218` | Ограничено после чтения до использования: belongsToInput проверяет profileId (finance-proposal.service.ts:221,289); POST entry/:token/revise, finance-ultimate.controller.ts:173. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:280` | Ограничено ранее: candidate проверен belongsToInput по profileId (finance-proposal.service.ts:218–222,289); POST entry/:token/revise, finance-ultimate.controller.ts:173. |
| `products/finance/api/chat-flows/finance-proposal.service.ts:424` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/identity/finance-consumer-session.service.ts:150` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/identity/finance-consumer-transfer.service.ts:88` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/identity/finance-consumer-transfer.service.ts:111` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/identity/finance-context.service.ts:103` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/identity/finance-context.service.ts:144` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/identity/finance-context.service.ts:173` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/investments/finance-investment-current.ts:28` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ledger/finance-investment-transaction-mutation.ts:134` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ledger/finance-investment-transaction-mutation.ts:143` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ledger/finance-investment-transaction-mutation.ts:170` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ledger/finance-investment-transaction-mutation.ts:171` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ledger/finance-investment-transaction-mutation.ts:176` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/obligations/debts/finance-debt-growth-removal.ts:163` | Ограничено ранее: ID выбран с profileId в finance-debt-growth-removal.ts:139. |
| `products/finance/api/obligations/debts/finance-debt-settlement.ts:240` | Ограничено ранее: успешный updateMany по id и profileId в finance-debt-settlement.ts:227; POST settle в finance-debt.controller.ts:113. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:196` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:431` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:530` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:588` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:657` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:660` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:763` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:765` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:809` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:812` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:832` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:864` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:885` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:888` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:904` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:953` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:954` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:979` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:1004` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:1049` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:1053` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.postgres.integration.spec.ts:1240` | Не из HTTP: вызов в интеграционном тесте. |
| `products/finance/api/obligations/debts/finance-debt.service.ts:359` | Ограничено ранее: успешный updateMany по id и profileId в finance-debt.service.ts:353. |
| `products/finance/api/obligations/debts/finance-debt.service.ts:610` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/obligations/regular-payments/finance-regular-payment-confirmation.service.ts:265` | Ограничено ранее: occurrence выбран по id, recurringPaymentId и profileId в finance-regular-payment-confirmation.service.ts:234; контроллер finance-regular-payment.controller.ts:116. |
| `products/finance/api/obligations/regular-payments/finance-regular-payment-confirmation.service.ts:271` | Ограничено ранее: payment выбран и обновлён по id и profileId в finance-regular-payment-confirmation.service.ts:228,255; контроллер finance-regular-payment.controller.ts:116. |
| `products/finance/api/obligations/regular-payments/finance-regular-payment-confirmation.service.ts:324` | Ограничено ранее: recurringPayment выбран по id и profileId в finance-regular-payment-confirmation.service.ts:51,300; occurrence выбирается по его ID и дате. Контроллер finance-regular-payment.controller.ts:104. |
| `products/finance/api/obligations/regular-payments/finance-regular-payment-confirmation.service.ts:395` | Ограничено ранее: успешный updateMany по id и profileId в finance-regular-payment-confirmation.service.ts:379; контроллер finance-regular-payment.controller.ts:104. |
| `products/finance/api/obligations/regular-payments/finance-regular-payment.service.ts:321` | Ограничено ранее: успешный updateMany по id и profileId в finance-regular-payment.service.ts:315; вызывается update/status через finance-regular-payment.controller.ts. |
| `products/finance/api/planning/finance-reminder-delivery.service.ts:16` | Не из HTTP: вызывается обработчиком доставленной очереди, telegram-bot-delivery.service.ts:365,453. |
| `products/finance/api/planning/finance-reminder-delivery.service.ts:44` | Не из HTTP: вызывается обработчиком доставленной очереди, telegram-bot-delivery.service.ts:365,453. |
| `products/finance/api/portability/finance-import.service.ts:340` | Ограничено ранее: receipt выбран по id и profileId в той же транзакции (finance-import.service.ts:305); POST imports/:importId/rollback с profileId сессии, finance-import.controller.ts:132. |
| `products/finance/api/ultimate/finance-ultimate.service.ts:234` | Не разобрано: цепочка вызовов не прослежена. |
| `products/finance/api/ultimate/finance-ultimate.service.ts:316` | Не разобрано: цепочка вызовов не прослежена. |
