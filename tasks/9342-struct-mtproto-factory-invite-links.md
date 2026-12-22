---
id: 9342
title: MTProto client: фабрика invite links (STRUCT-04)
project: nexeloq
stage: 2
status: done
order: 12130
depends: [9341]
links: docs/audits/2026-12-20-structure.md STRUCT-04
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-04. Файлы: …telegram-mtproto.client.ts:280.

Шаг: Композиция `TelegramMtprotoInviteLinks` в тот же файл фабрик.

Тесты до/после: То же.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 20:23 UTC, версия b8966faf27f6075e03e8f33a3260579d74423247 (health API, web и Groshly; содержит мерж PR #1730, 0f6fa9bdd), прод, workspace Test под Test Agent, preflight на 2 канала пройден. «Test 2» (владелец): `sync/historical` только по ссылкам прошёл, `ALL_ADMINS`, обновлены 3 существующие ссылки (ожидалось 6, получено 3); повторная регистрация существующей ссылки прочитала её живьём (`lastSyncedAt` обновился), число ссылок не изменилось. «Test Hi Bot» (админ): 500 `ChatAdminRequiredError` на `GetAdminsWithInvites` — известный баг из #9460, был до переноса. CI PR #1730 зелёный (7/7, включая api и architecture); диф меняет только проводку, публичные экспорты те же. Чтение событий вступления по ссылкам на проде отдельно не вызывалось. Тестовых сущностей не создавалось, чистить нечего.
