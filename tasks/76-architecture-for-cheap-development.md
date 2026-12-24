---
id: 76
title: Перестройка структуры кода ради дешёвой разработки (по частоте правок)
project: nexeloq
stage: 3
origin: coordinator
status: done
order: 160
depends: [72, 73]
links: 
estimate: 8
---
Владелец разрешает любую архитектуру, лишь бы дальше было дешевле и без багов от неудачной структуры. 142 файла выше 500 строк (baseline `scripts/quality/check-architecture.mjs`), хабы графа: PrismaService, CurrentUser, JwtUser. Шаг 1 (разведка, без правок кода): ранжировать файлы по «частота правок за 90 дней × размер × число зависимых в графе» и по токенам, которые агенты тратили на их чтение; выдать список из ~15 кандидатов с предлагаемым разрезом. Шаг 2: серия маленьких PR (по одному файлу, ≤300 строк, чистое перемещение без смены поведения), каждый уменьшает baseline. Запускать только когда очередь фич свободна от затрагиваемых файлов (иначе конфликты).

## Прогресс
- Шаг 1 готов: рейтинг и ~15 кандидатов с разрезом в `docs/agents/ARCHITECTURE_SPLIT_CANDIDATES.md`, скрипт `tools/agents/rank-split-candidates.mjs`.
- Шаг 2: серия PR по одному файлу, начиная с кандидатов 2 и 7 (re-export), порядок в документе.

## Ход выполнения
- Шаг 1 влит (PR #484): `docs/agents/ARCHITECTURE_SPLIT_CANDIDATES.md`.
- Шаг 2, срез 1: перечисления рекламодателя из `telegram-ad-sales.ts` вынесены в `telegram-ad-sales-advertiser-enums.ts` (реэкспорт, 699 → 611 строк).
- Шаг 2, срез 2 (PR #523 влит): DTO планировщика постов из `telegram-channels/dto.ts` вынесены в `telegram-post-planner.dto.ts` (реэкспорт, 668 → 570 строк).
- Шаг 2, срез 3: типы, класс ошибки и разбор профиля Bot API из `telegram-bot-api.client.ts` вынесены в `telegram-bot-api.types.ts` (реэкспорт, 574 → 520 строк).
- Шаг 2, срез 4: чистые хелперы значений и ошибок (`toFiniteNumber`, `toTelegramDate`, `errorSummary`, `toJsonSafe`, коды ошибок) из `telegram-mtproto.client.ts` вынесены в `telegram-mtproto-values.ts` (786 → ~725 строк, методы клиента делегируют).
- Шаг 2, срез 5: чистые хелперы (`channelRef`, `mtprotoChannelReference`, `fallbackAccessMode`, `appendFollowupTextMessageForImagesThenText`, `sourceDisplayName`) из `telegram-channel-access.service.ts` вынесены в `telegram-channel-access.helpers.ts` (696 → 646 строк, методы делегируют, + spec).
- Шаг 2, срез 6: чистые хелперы и константы недавних иконок из `icon-picker.tsx` вынесены в `icon-picker-utils.ts` (780 → 727 строк, + тест). Кандидат #3 уже фасад, #11 частично; остаются #5, #8–#10, #12–#14 (см. документ).
- Шаг 2, срез 7: типы, константы и чистые хелперы системного бота из `telegram-source-access.service.ts` вынесены в `telegram-source-access.types.ts` (реэкспорт, 748 → 707 строк, кандидат #9; spec без правок).
- Шаг 2, срез 8: тип `AiExecutionRequest` и `operationFingerprint` из `ai-admission.service.ts` вынесены в `ai-admission-request.ts` (реэкспорт, 523 → 448 строк, кандидат #13; ai-core и ai-ledger spec зелёные).
- Срез 9 влит (PR #1469). Кандидаты #8, #10, #12 ведут задачи STRUCT (9292, 9296, 9314, 9315), #5 и #15 (публикация) не трогаем рядом со слотами; серия по списку исчерпана, status: accepting.

## Дожим приёмки 2026-12-22

проверено: рефакторинг без смены поведения; мержи #484, #523, #1469 входят в версию прода 0f97a7b44bc6d6a4fe7dc15e352a30bcb6337c78, `check-architecture.mjs` на `main` проходит, www.nexeloq.com отвечает 200, нативное планирование, отмена и отправка ботом в workspace `Test` на этой версии прошли.

проверено: 2026-12-22 UTC, версия ec2438c87897052ac5605fea86ed882b329846ff (срезы 1–9 входят в деплой). Workspace Test, Test Agent: формат планировщика ZZ-76-20261222 создан, изменён и удалён (cmxz6vagd002h0cnrhdezeway), неверное имя даёт 400; неверный статус рекламодателя даёт 400 со списком значений, запись не создана; проверка аккаунта @tgManage770 — connected; проверки доступа системного бота и inline-кнопок отвечают по состоянию каналов (Test 2 подключён, Test Hi Bot нет); sync-now отработал со статусом partial, sync-stats на Test Hi Bot вернул no_admin_rights по статистике вещания; AI test-run cmxz38f8p002g0cpf1pd95edc (2026-12-22 19:19, запущен не этой проверкой) — COMPLETED; выбор эмодзи для аватара в профиле открывается без ошибок страницы. Регенерация отдельного текста (срез 9) на проде не запускалась: покрыта только spec. Созданных этой проверкой записей-фикстур не осталось.
