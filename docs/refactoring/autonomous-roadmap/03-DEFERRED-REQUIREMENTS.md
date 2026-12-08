# Реестр отложенных требований №03

Исходные формулировки и статусы сохранены в [реестре требований](REQUIREMENTS_TRACEABILITY.md). Здесь указана ведущая причина переноса каждого открытого ID. При релизе конкретного среза применяются его собственные gates.

| ID | Категория | Подтверждённая или имеющаяся реализация | Причина переноса и недостающая часть | Зависимости |
| --- | --- | --- | --- | --- |
| R-03-001 | DEFERRED_HARDENING | Параметр исходного задания сопроводительный | Настройка мощности вне кода | Среда запуска |
| R-03-003 | DEFERRED_HARDENING | Архитектурная цель реализована по отдельным потокам | Итоговая проверка целого этапа | Все срезы №03 |
| R-03-004 | DEFERRED_FUNCTIONAL_COMPLETION | Durable CRM, импорты и scheduling работают независимо от вкладки | Покрыть оставшиеся операции | 046, 077 |
| R-03-006 | BLOCKS_PRODUCTION_RELEASE | Scheduler fencing и отделение доставки проверены локально | Доказать handoff старой версии и безопасную эксплуатацию REL-003/006 | 03L.3, 077 |
| R-03-007 | DEFERRED_FUNCTIONAL_COMPLETION | Checkout, VP, импорт и генерация имеют сохранённые команды в проверенных режимах | Довести оставшиеся входные сценарии | 050, 052, 058 |
| R-03-008 | DEFERRED_HARDENING | Поведение после потери браузера подтверждено на нескольких flows | Закрыть общую группу сценариев | 009–014 |
| R-03-009 | DEFERRED_HARDENING | Reload восстанавливает квитанцию импорта | Повторить для остальных критических форм | 064–065 |
| R-03-010 | DEFERRED_HARDENING | CRM/Ad Sales восстанавливаются после закрытия вкладки | Расширить browser-close матрицу | 077 |
| R-03-011 | DEFERRED_HARDENING | Веб-восстановление проверено в мобильном Chrome | Проверить реальное закрытие Mini App | 060, Telegram Mini App QA |
| R-03-012 | DEFERRED_HARDENING | Принятые команды живут в PostgreSQL независимо от браузера | Проверить lock/unlock на устройстве | Мобильный QA |
| R-03-013 | DEFERRED_HARDENING | Потеря HTTP 202 проверена на CRM и импорте | Проверить offline/reconnect отдельно | 066, 077 |
| R-03-014 | DEFERRED_HARDENING | Квитанции и история восстанавливают результат при повторном входе | Проверить отложенный возврат в пределах retention | 037, 071 |
| R-03-015 | DEFERRED_FUNCTIONAL_COMPLETION | CRM и импорт исполняют сохранённые команды в worker | Закрыть оставшиеся долгие HTTP flows | 039, 046 |
| R-03-016 | DEFERRED_FUNCTIONAL_COMPLETION | CRM и импорт показывают сохранённый результат | Довести прогресс в остальных формах | 063–073 |
| R-03-017 | DEFERRED_FUNCTIONAL_COMPLETION | Draft import и CRM имеют устойчивые идентификаторы | Довести identity в оставшихся командах | 046, 064 |
| R-03-018 | DEFERRED_FUNCTIONAL_COMPLETION | CRM/scheduling сохраняют входные параметры | Зафиксировать payload оставшихся смешанных команд | 050, 052 |
| R-03-019 | DEFERRED_FUNCTIONAL_COMPLETION | CRM сохраняет фазы и курсоры | Довести прогресс публикаций и AI | 057–058, 067 |
| R-03-020 | DEFERRED_FUNCTIONAL_COMPLETION | Scoped admission replay проверен на CRM и импорте | Покрыть все оставшиеся admissions | 046 |
| R-03-021 | DEFERRED_FUNCTIONAL_COMPLETION | LOCAL reschedule атомарно сохраняет расписание и квитанцию | Проверить mixed edits и replacement | 050, 054 |
| R-03-022 | BLOCKS_PRODUCTION_RELEASE | Worker claims и CRM runtime ownership проверены локально | Подтвердить владение при смене версий | 03L.3 |
| R-03-023 | BLOCKS_PRODUCTION_RELEASE | Claims и leases используют часы БД в проверенных lanes | Проверить expiry и передачу владения при rollout | 03L.3, 077 |
| R-03-024 | BLOCKS_PRODUCTION_RELEASE | Scheduler и per-post fencing доступны на ветке | Доказать остановку старых владельцев и поздние результаты | 03L.3, 077 |
| R-03-025 | DEFERRED_HARDENING | Scheduler обновляет claim активной задачи | Подтвердить idle стоимость и отсутствие лишних renewals | Runtime-cost QA |
| R-03-026 | DEFERRED_FUNCTIONAL_COMPLETION | CRM/Lead сохраняют курсоры страниц | Сохранить checkpoints оставшихся стадий | 057, 058, 061 |
| R-03-027 | BLOCKS_PRODUCTION_RELEASE | Изолированный restart сохраняет UNKNOWN и аварийный STARTED | Доказать реальный stop-before-start и совместимость версий | 03L.3 |
| R-03-028 | DEFERRED_HARDENING | Бюджеты retries существуют в отдельных workers | Проверить backoff и terminal handling по каждой незакрытой операции | 029, 072 |
| R-03-029 | DEFERRED_HARDENING | Journal и положительная сверка сохраняют UNKNOWN evidence | Ограничить legacy цикл, сохранить позднюю сверку | F-03L3, R-04-029, R-04-054 |
| R-03-030 | DEFERRED_FUNCTIONAL_COMPLETION | Квитанции CRM имеют terminal states | Привязать финальные состояния оставшихся mixed стадий к evidence | 050, 052, 076 |
| R-03-031 | DEFERRED_FUNCTIONAL_COMPLETION | CRM сохраняет успехи и ошибки по элементам | Довести partial result в смешанных и платных стадиях | 050, 058, 073 |
| R-03-032 | DEFERRED_HARDENING | Изоляция ошибок по CRM targets и публикационным lanes проверена выборочно | Доказать при отказе соседних workers и FloodWait | R-04-014/015, 077 |
| R-03-033 | DEFERRED_FUNCTIONAL_COMPLETION | Staged cancellation защищает начатые native effects | Довести контролируемую отмену остальных flows | 054, 058, 060 |
| R-03-034 | DEFERRED_HARDENING | Actor-scoped receipt и peer 404 проверены | Повторить для новых stages и отзыва роли | 046, 077 |
| R-03-035 | DEFERRED_HARDENING | Workspace-scoped CRM/Lead/импорт проверены | Проверить дополнительно старые записи и смену scope | 038, 077 |
| R-03-036 | DEFERRED_FUNCTIONAL_COMPLETION | CRM и native receipts сохраняют результат | Довести устойчивую проекцию остальных стадий | 050, 054, 075 |
| R-03-037 | DEFERRED_HARDENING | Ограниченный горизонт и очистка есть в отдельных workers | Подтвердить retention для всех evidence и квитанций | 038, R-04-053 |
| R-03-038 | BLOCKS_PRODUCTION_RELEASE | Имеются добавочные миграции и чтение legacy pointers | Доказать совместимость схем и контрактов при реальном переключении и rollback | 03L.3, final release gate |
| R-03-039 | DEFERRED_FUNCTIONAL_COMPLETION | CRM и draft import используют worker после durable admission | Убрать зависимость оставшихся flows от запроса | 015, 046 |
| R-03-040 | DEFERRED_FUNCTIONAL_COMPLETION | Проверенные команды отвечают после commit | Доказать атомарный admission оставшихся flows | 020–021, 050, 052 |
| R-03-041 | BLOCKS_PRODUCTION_RELEASE | Join и send journal сохраняют неопределённый исход после timeout | Расширить late-ACK/timeout gate на все затронутые публикационные пути | 029, 077 |
| R-03-042 | BLOCKS_PRODUCTION_RELEASE | Journal reconciliation избегает нового send RPC для известного UNKNOWN | Доказать отсутствие blind resend на destructive replacement и при rollback | 054, 077, 03L.3 |
| R-03-043 | BLOCKS_PRODUCTION_RELEASE | Send journals, per-post claims и fencing сохранены | Повторить интегрированный deadline gate перед выкладкой | 024, 077, R-04-009/012 |
| R-03-044 | DEFERRED_HARDENING | Срезы используют PostgreSQL claims/stages/receipts | Подтвердить стоимость и совместимость оставшихся путей | 037–038 |
| R-03-045 | DEFERRED_HARDENING | Накопленные workers используют текущую инфраструктуру PostgreSQL | Подтвердить эксплуатационный бюджет при итоговой нагрузке | Runtime-cost QA, 044 |
| R-03-046 | DEFERRED_FUNCTIONAL_COMPLETION | Инвентарь и проверенные Checkout/VP/CRM/импорты есть | Закрыть непокрытые режимы в реестре | 050, 052, 054, 057–061 |
| R-03-050 | DEFERRED_FUNCTIONAL_COMPLETION | Durable checkout, price/time, notes и native lineage | Полный mixed edit с финансами, креативом и Telegram stage | 021, 054, 062 |
| R-03-052 | DEFERRED_FUNCTIONAL_COMPLETION | Draft CREATE сохраняет manifest и receipt | Довести mixed UPDATE/replace и UI | 018, 054 |
| R-03-054 | DEFERRED_FUNCTIONAL_COMPLETION | LOCAL/NATIVE и mixed VP reschedule имеют scoped receipts и exact ACK | Destructive replacement со стадиями и историей | R-04-016–027 по исходному scope |
| R-03-057 | DEFERRED_FUNCTIONAL_COMPLETION | Broadcast stats используют atomic observation и stats receipt | Остальные долгие аналитические потоки и UI | 046, 063 |
| R-03-058 | DEFERRED_FUNCTIONAL_COMPLETION | Manual command UUID, receipt и guard платного UNKNOWN | Восстановление отдельных text/image стадий | 029, 072, №04.1 |
| R-03-060 | DEFERRED_FUNCTIONAL_COMPLETION | Groshly turn replay, partial preview и cancel | Исход вызова провайдера после restart, Web/PWA/Mini App QA | 029, 011, №13 |
| R-03-061 | DEFERRED_FUNCTIONAL_COMPLETION | Lead refresh и CRM schedule/full sync подтверждены локально | Оставшиеся многоэтапные workflows включая manual AI | 046, 058 |
| R-03-062 | DEFERRED_HARDENING | REL-011 подтверждает атомарный receipt в своём срезе | Проверить остальные короткие финансовые действия | 050, REL-011 |
| R-03-063 | DEFERRED_FUNCTIONAL_COMPLETION | Scoped command pointer, CRM history и peered receipt доступны | Довести согласованное отображение остальных flows | 064–074 |
| R-03-064 | DEFERRED_FUNCTIONAL_COMPLETION | CRM и импорты возвращают persistent ID | Подключить ID к оставшимся формам | 017, 063 |
| R-03-065 | DEFERRED_HARDENING | Reload восстановление проверено в импорте и CRM | Расширить сценарии восстановления | 009, 063 |
| R-03-066 | DEFERRED_HARDENING | Reload и потеря HTTP уже покрыты выборочно | Отдельная reconnect проверка и refetch актуального receipt | 013, 063 |
| R-03-067 | DEFERRED_FUNCTIONAL_COMPLETION | Фазы и курсоры CRM идут с backend | Подключить persisted progress оставшихся workflows | 019, 063 |
| R-03-068 | DEFERRED_FUNCTIONAL_COMPLETION | CRM history отображает состояния очереди | Отобразить ожидающие стадии в остальных UI | 030, 063 |
| R-03-069 | DEFERRED_FUNCTIONAL_COMPLETION | CRM и invite receipts перечисляют результаты по элементам | Расширить per-item UI смешанных операций | 031, 063 |
| R-03-070 | DEFERRED_FUNCTIONAL_COMPLETION | CRM/импорт показывают сохранённые сущности | Довести scoped ссылки на результаты остальных операций | 036, 075 |
| R-03-071 | DEFERRED_FUNCTIONAL_COMPLETION | CRM/Lead имеют scoped историю операций | Довести историю остальных критических форм | 037, 063 |
| R-03-072 | DEFERRED_FUNCTIONAL_COMPLETION | Invite допускает ограниченный pre-export retry | Разрешить безопасный повтор только подтверждённых допустимых стадий остальных flows | 028–029, 058 |
| R-03-073 | DEFERRED_FUNCTIONAL_COMPLETION | CRM сохраняет ошибки отдельно от успешных элементов | Довести отображение и повтор оставшихся partial results | 031, 069 |
| R-03-074 | DEFERRED_HARDENING | Курсоры и committed receipts сохраняются после replay | Проверить монотонность на reconnect и поздних ответах | 066–067, 077 |
| R-03-075 | DEFERRED_FUNCTIONAL_COMPLETION | Checkout/VP/LOCAL reschedule сохраняют реальные сущности | Доказать durable projection смешанных сценариев редактирования | 036, 050, 054 |
| R-03-076 | BLOCKS_PRODUCTION_RELEASE | Частичный ACK и поздние результаты покрыты целевыми регрессиями | Проверить строгий SUCCESS на итоговом публикационном наборе | 041–043, 077 |
| R-03-077 | BLOCKS_PRODUCTION_RELEASE | Есть локальные PG, browser-close, restart и late-ACK доказательства отдельных путей | Закрыть финальную интегрированную матрицу кандидата | 038, 03L.3, 078 |
| R-03-078 | DEFERRED_HARDENING | Изолированная PostgreSQL и Chrome покрыли ключевые срезы | Пополнить реальными UI/DB сценариями по незавершённым путям | 046, 077 |

BLOCKS_NEXT_PHASE — 0. Зависимость R-04-047 от №03.1 относится к оформлению отчёта, а не к открытым требованиям №03.
