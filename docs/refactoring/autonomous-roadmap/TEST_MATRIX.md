# Матрица проверок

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
