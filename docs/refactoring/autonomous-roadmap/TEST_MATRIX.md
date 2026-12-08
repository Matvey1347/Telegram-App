# Матрица проверок

## Текущие проверки №03M

| Срез | Наблюдавшийся результат |
| --- | --- |
| CRM schedule b16af771 | 11 PostgreSQL operation tests, 95 CRM suites/812 PASS, 7 Web tests. Actual Chrome desktop/Pixel7 lost 202/reopen, one POST, 3 checked/2 scheduled/1 updated/1 failed, target receipt, peer404. |
| Browser-close command 38925491 | LOCAL Ad Sales real Chrome desktop/Pixel 7, lost 202, exact stored receipt and persisted 10:10, peer404; 89 Web tests PASS. |
| Lead refresh 600978d8 | 10 real PG operation tests. Lead matrix 47 suites/385 PASS across clean test/migrated and disposable claim DBs, 32 web; Chrome desktop and Pixel7 lost response/reopen, 1/1/1 result, peer404 and two persisted observations. |
| VP mixed admission/fencing bbf7a7df | 128 focused API/PG; 115 UI; Chrome desktop and Pixel 7, lost HTTP 202, one POST, exact 18:10→10:10 for LOCAL+NATIVE. 370 isolated migrations. Full deadline retry 69 suites / 662 PASS. |
| Scheduler и CRM из PR №12 | 8 целевых suites, 90 тестов. Исправления перенесены в отдельную ветку №03. |
| Invite, AI, Groshly и LOCAL reconciliation | 10 целевых suites, 116 тестов. Отдельно проверены отмена и повтор до `STARTED`, сохранение `UNKNOWN` и позднего ACK. |
| Три замечания Turing | 7 suites, 74 теста. Проверены точный неполный ACK, соседний MTProto borrower и поздний ответ на экспорт. |
| Изменённые публикационные, MTProto, scheduler и CRM suites | 76 suites, 648 тестов прошло, 31 пропущен. Число пройденных проверок включает повторный запуск некоторых целевых suites. Обязательная итоговая матрица открыта. |
| Batch username + title | PostgreSQL и unit, 38 тестов. Web, 4 теста. Два Chrome viewport с настоящими Nest controller, PostgreSQL и worker. После HTTP 202 браузер получает 503, открывает диалог заново и видит две сохранённые ссылки без повторного POST. Авторизация fixture, Telegram envelope контролируемый. |
| Другие UI проверки | Nexeloq 5 suites, 101 тест. Standalone Groshly 14 тестов. PWA и Mini App остаются отдельными проверками. |
| Схема | Upgrade изолированной PostgreSQL, 342 миграции. Итоговый clean replay и populated-baseline upgrade открыты. |
| LOCAL receipt и NATIVE evidence | 95 API/PG tests из 5 suites, 7 web receipt/cache tests. Старый дедлайн и поздняя транзакция, сохранённый точный ACK source и браузерный cache guard. Typecheck API/Web и architecture strict. |
| Mixed draft CREATE/UPDATE | 6 suites, 47 API/PG, 8 web. Сохранение новой ревизии и отказ stale UPDATE после restart worker; receipt UI. |
| Mixed manual sync public info + stats | 2 PostgreSQL suites, 30 tests. Scoped command admission, per-channel/per-section checkpoint, saved settings replay, bounded timeout; 13 web tests including workspace and single-channel forms. |
| Invite link full batch local acceptance | Chrome desktop and Pixel 7 emulation, real Nest 202 / browser 503, one POST, reopened saved SUCCESS and PARTIAL UNKNOWN, actor 404. PostgreSQL retention, late ACK and restored projection without repeat export; 4 API/PG and 7 web. |
| Статические проверки | API, Nexeloq Web и Groshly Web typecheck. Architecture strict, 2742 файлов. |

Детали и незакрытые области перечислены в [отчёте №03M](reports/03M-FUNCTIONAL-COMPLETION.md).

Исходные сценарии ведутся в [матрице пользовательских сценариев](../../qa/reliability-audit/USER_FLOW_TEST_MATRIX.md). Матрица текущего этапа входит в [спецификацию №02.2](prompts/PROMPT-02.2.md).

| Проверка №02.2 | Результат |
| --- | --- |
| Стандартная production-сборка Nexeloq Web | PASS, маршруты манифеста включены |
| Стандартная production-сборка Groshly Web | PASS, маршруты манифеста включены |
| Исторические миграции и upgrade | PASS. Replay 298 миграций и обновление с production baseline на изолированной БД |
| PostgreSQL roundtrip с историей | PASS. 12/12, включая потерю ответа, повтор REPLACE и восстановление receipt |
| Браузер и PWA | PASS. Мобильное погашение с реальным Nest и PostgreSQL. Установка в Chromium. Экран импорта и отката проверен с HTTP-фикстурой |
| Telegram Mini App | PASS для эмуляции Telegram initData в браузере. Живой клиент ожидает проверки |
| Независимый review | PASS после устранения замечаний по FX, повторному REPLACE и пригодности снимка |
| Hosted CI точного кандидата | 6/6 для `9340fb4c`, [run](https://github.com/Matvey1347/Telegram-App/actions/runs/47600794507) |

| Проверка №03 | Результат |
| --- | --- |
| №03A. Scheduler lease и публикационные регрессии | PASS. PostgreSQL 17, 227 тестов и независимый review. [Отчёт](reports/03A.md) |
| №03B. Устойчивый JSON-импорт черновиков | PASS. PostgreSQL 17, 43 теста, браузерный сценарий с контролируемой HTTP-границей, 4 831 API и 2 342 web теста. [Отчёт](reports/03B.md) |
| №03C. Канонический ID существующего importer | PASS. Два реальных PostgreSQL сценария конкурентности и разведения разных ID при повторном username. [Отчёт](reports/03C-IDENTITY.md) |
| №03C. Устойчивый публичный пакет | PASS локально. PostgreSQL 17, 300 миграций и 357 API регрессий, Chromium и смена пользователя, независимое ревью. [Отчёт](reports/03C.md) |
| №03D. Приватные приглашения | PASS локально. 428 PostgreSQL/API проверок, fresh и upgrade 300→302, production-сборка и Chromium с контролируемыми HTTP-ответами. [Отчёт](reports/03D.md) |
| №03E. Ad Sales checkout | Основа PASS локально. 584 PostgreSQL/API проверки, fresh и upgrade 302→303, независимое ревью. Фоновое принятие в работе. [Отчёт](reports/03E-CHECKOUT.md) |
| №03E. Фоновый Ad Sales checkout | PASS локально. 594 PostgreSQL/API проверки, fresh и upgrade 303→304, реальный Nest HTTP `202`, worker restart, Chromium на мобильном размере и независимое ревью. [Отчёт](reports/03E-CHECKOUT.md) |
| №03F. Атомарная привязка Direct VP | PASS локально. 620 PostgreSQL/API проверок, включая две сессии, отказ при устаревшей привязке до отправки и независимое ревью. Фоновая команда остаётся в работе. [Отчёт](reports/03F-DIRECT-VP.md) |
| №03F. Фоновая команда Direct VP | PostgreSQL, Nest HTTP и управляемый транспорт подтвердили повтор `202`, точные UTC-сроки, восстановление после падения, защиту рабочего пространства и частичный результат. Сверка использует точное сохранённое доказательство. Первая потерянная квитанция MTProto, rolling deploy и живой Telegram остаются открыты. [Отчёт](reports/03F-DIRECT-VP.md) |
| №03J-B. Atomic local placement edit receipt | PASS локально. 177 PG suites / 1430, 4959 API / 2433 web, HTTP 202/GET, loss/rollback/concurrency/role, repeated independent review. UI wiring and multi-step remote edit open. [Отчёт](reports/03J-B-PLACEMENT-LOCAL-RECEIPT.md) |
| №03J-C. Dedicated placement link/reconcile | PASS локально. 179 PG suites / 1442, 4960 API, 324 Prisma history with documented synthetic prerequisite; repeat independent review (album/ACK/native/auth/duplicate). Old writer drain and production QA open. [Отчёт](reports/03J-C-PLACEMENT-LINKS.md) |
| №03J-B-UI. Scoped receipt recovery | PASS локально. 480 web suites / 2449, мобильный Chrome lost 503/reload/exact UUID, stale actor 403, повторный review. [Отчёт](reports/03J-B-PLACEMENT-RECEIPT-UI.md) |
| №03J-E price batch + atomic local notes receipt — STOP CHECKPOINT | PASS в локальной границе. 186 publication suites / 1508 unique (SIGSEGV batch repeated), dedicated notes PG 10/10 и config+PG 22/22; full API 689 / 4984 (284 opt-in skip), web 482 / 2490 unique after three-file repeat; actual controlled mobile Chrome, 335 migrations with synthetic historic prerequisite; repeated independent review PASS. №03 остаётся IMPLEMENTING и NOT_READY, исполнение STOPPED_BY_USER. [Отчёт](reports/03-STOP-AUDIT.md) |

| №03M. Related draft import | PASS локально. 9 API suites / 68 tests including isolated PostgreSQL, another worker, exact replay, atomic group/hypothesis/post links and dependency disappearance rollback. 2 web suites / 15 tests, restored result links and full channel invalidation. Related UPDATE, replace, scheduling and browser E2E open. |
| №03M. LOCAL reschedule browser | PASS локально. Chromium desktop and mobile, real Nest and isolated PostgreSQL, actual form 18:10 → 10:10, lost HTTP response, one POST/receipt, canonical readback after reopen. Native/batch remains open. |

| №03M. Related UPDATE and ARCHIVE | PASS local. 9 API/PG suites / 72 tests, 3 web suites / 30 tests. Stale group, stale hypothesis, changed post revision and changed link set preserve newer edits; existing post assignments and archive metadata verified. Hypothesis assignment replacement, replace/delete, scheduling and browser E2E remain open. |

| №03M. Local draft deletion / replacement | PASS local. 9 API/PG suites / 73 tests and 3 Web suites / 31 tests. Both inline and root DELETE have persisted receipts; a draft scheduled after admission remains SCHEDULED and remote cancellation count is zero. Deadline subset 42 suites / 406 PASS, 10 skipped. Remote replace, related deletes, scheduling and browser E2E open. |

| №03M. Hypothesis assignment replacement | PASS local. 74 API/PG, 33 web tests. Exact membership snapshot and replacement in the same transaction, unchanged assignment review and newer link preservation. |

| №03M. Single public channel import | PASS local for admission/identity. 47 API/PG, 17 web, actual Chrome desktop/mobile with real Nest/PG, exact leading-plus title, browser lost HTTP 202, one POST, persisted ID, actor 404. Private invite routing preserved. Durable initial backfill and mixed private/public remain blocking. |

| №03M. Public single initial backfill | PASS local for staged state/replay; 343 migrations applied on isolated PG, 67 API/PG, 22 web; actor/channel/account checked, four stages, bounded retries, cancellation preserves imported channel, atomic broadcast stats receipt loss. Real Chrome desktop/mobile with controlled stage results confirms one POST and terminal receipt. Historical/metric mutation fencing and live stage data remain open. |

| №03M. Mixed channel import | PASS local for admission/approval and recovery. 344 migrations applied, 109 API/PG (including response-cache no-store), 24 web, targeted lint/i18n/strict architecture. Atomic encrypted private/public children, duplicate replay, rollback, cancel, retention and scoped parent. Real Chrome desktop/mobile with controlled Telegram approval, lost 202, one parent POST, actor 404, persisted links. Full historical/metrics fencing and private initial sync remain open. |
| №03M. Broad checkpoint before mixed slice | 485 Web suites / 2512 PASS; 718 API suites / 5212 PASS, 1 characterization failure due to missing transaction icon mock fixed in 555c2c2c and targeted 13 PASS. 115 opt-in skipped. Final rerun remains required. |

| №03M. Broad integrated checkpoint 39c1c421 | PASS local. API 719 suites / 5218 PASS, 33 suites and 115 tests skipped; Web 486 suites / 2514 PASS. Subsequent native slice requires final broad rerun. |

| №03M. Ordinary native reschedule | PASS local. 345 migrations on isolated PostgreSQL, seven dedicated PG tests across two clients, canonical publisher and per-send fence, pre-effect recovery, lost ACK and changed destination rejection. Deadline 38 suites / 401 PASS; final targeted 13 PASS; 11 Web regressions. Strict architecture/i18n/targeted lint/typecheck passed. Chrome desktop/mobile, real Nest/PG, controlled Telegram, lost 202, 18:10 → 10:10, one POST and receipt, new ID and actor 404. Batch/VP/Ad Sales and final integrated gate open. |

| №03M. Channel reschedule batch | PASS local. 347 migrations, 4 dedicated PG cases including replay/actor isolation, shared original queue, mixed LOCAL/native/unknown/stale, 101-item restart and pagination, exact late ACK with no repeat send, changed destination and safe cancellation. Publication regression 47 suites / 475 PASS after cleanup of a synthetic fixture left by the first test cleanup failure. Web 5 suites / 11 PASS. Actual Chrome desktop/mobile, real Nest/PG, lost 202, one parent and two item receipts, new NATIVE ID and preserved LOCAL time, actor 404. VP/Ad Sales rescheduling and final integrated gates open. |

| №03M. Manual post metrics | PASS local. 350 migrations on isolated PG; 124 API/PG tests across 7 suites including frozen mixed sections, 61-post limit, stale read after unchanged newer observation, cancellation, chunk restart, exact source/FloodWait and concurrent channel row access. 21 web tests across 3 suites, recovered mixed metric receipt. Strict architecture/i18n and web targeted lint PASS. API lint has existing unsafe-access errors; complete gate remains open. Actual browser and other sync sections remain open. |

| №03M. Historical post synchronization | PASS local. 352 migrations; 101 API/PG tests and 14 web tests. Historical daily aggregates share the DB observation watermark with post metrics; delayed history cannot overwrite the newer metrics projection. Frozen window, exact sender/no join fallback and chunk receipt verified. Unchanged counters skip writes. Mixed history + metrics receipt restored in component test. Initial HISTORY invite and claim fence, remaining sections and browser gate open. |

| №03M. Ordered manual sync and audience snapshots | PASS local. 354 migrations; 41 PostgreSQL tests and 14 UI tests. Concurrent worker cannot claim a dormant stage, terminal checkpoint unblocks next, expired final historical attempt preserves partial result and unblocks audience, cancellation leaves no claimable stage. Real audience projection uses transaction-consistent reads, persisted latest post counter, exactly one snapshot. No new idle polling. Invite/managed-post stages and browser gate open. |

| №03M. Invite synchronization | PASS local for scoped stage and projection. 358 migrations; 162 API/PG tests across nine suites, 14 UI, additional tracked campaign test (15 dedicated PG). Exact source/no join fallback, later-page FloodWait, frozen history/invite cutoffs, stale observation, cancellation, partial unknown requested count, unchanged snapshot suppression and same-transaction campaign aggregate. Legacy historical/registration writes use guarded observations. Initial import stage claim and managed-post sync remain open. |

| №03M. Complete public/private channel initial sync | PASS local. 359 migrations, 29 API/PG import tests, 21 UI tests. Both modes use five independently checkpointed stages with exact persisted source, frozen cutoffs, failure isolation and bounded quota. Private approval resumes same join evidence, erases ciphertext at channel admission, allows cancellation of initial read without removing channel, rejects changed source and changed command options. Real Chrome desktop/Pixel 7 in both modes with Nest, PostgreSQL and controlled Telegram transport; lost HTTP 202 and one POST, private approval, persisted invite counters, post views=90 and two broadcast points, actor 404. Exact synthetic browser fixtures removed, servers stopped. R-03-053 VERIFIED_LOCAL; final integrated review/live gates still open. |

| №03M. Managed-post projection foundations | PASS local. 360 migrations, 61 API/PG/transport across four suites. Exact revision and booked instant with unchanged timestamp/IDs, live claim/native lineage, cancelled projection rollback, superseding observations, exact sender and access-only channel. Full MANAGED_POSTS worker and mixed UI remain open. |

| №03M. All manual synchronization sections | PASS local. 362 migrations, 77 API/PG/transport, 24 UI and 47 deadline suites/475. 100 channels/800 targets with 100 due and 700 dormant; real service worker restart, guarded projection, cancellation, FloodWait, complete default selection. Actual Chrome desktop/Pixel 7 lost 202 and recovered 8/8, stored invite/post metrics, verification actor 404; one POST each. History query cancellation regression fixed. Browser fixtures removed, servers stopped. R-03-056 VERIFIED_LOCAL. |

| №03M Ad Sales LOCAL placement reschedule | PASS local slice. 363 migrations, 17 API/PG targeted and 37 UI/API client. Exact old/new instant 18:10→10:10, immutable receipt, retry after lost acknowledgement, claim blocking, atomic placement/post projection, stale baseline, UI receipt recovery. Native/VP and related Chrome QA open. |
