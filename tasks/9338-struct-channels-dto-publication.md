---
id: 9338
title: DTO каналов: publication.dto (scheduling) (STRUCT-14)
project: nexeloq
stage: 2
status: done
order: 12090
depends: [9291]
links: docs/audits/2026-12-20-structure.md STRUCT-14
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-14. Файлы: apps/api/src/domains/telegram/telegram-channels/dto.ts:512.

Шаг: `dto/publication.dto.ts` с DTO публикации/scheduling; перенос без правок, реэкспорт, декораторы.

Тесты до/после: ValidationPipe tests + PUBLICATION_RELIABILITY.md до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-23 UTC, версия 1465c0cefec05df1dc8bef7f28275b3df9a0820a (содержит 4771937de, #1816), workspace Test, Test Agent, канал Test 2, через API: 10 невалидных тел schedule, schedule-stream, publish, return-to-draft дали 400 с ожидаемыми сообщениями, пост остался DRAFT; валидное тело publish прошло ValidationPipe (404 на несуществующий пост); schedule с longTextMode дал SCHEDULED/TELEGRAM_NATIVE, return-to-draft вернул DRAFT; botOnly с expectedUpdatedAt прошёл DTO и отклонён правилом слота (часовой пояс Test Europe/Warsaw, точный слот требует совпадения с Europe/Kyiv). Фактическая отправка сообщения не проверялась: бот в Test 2 без права удаления, перенос касается только DTO. Тестовые посты и временное расписание ZZ-9338-2026-12-23 удалены, проверено (404, список расписаний пуст, назначения канала нет).
