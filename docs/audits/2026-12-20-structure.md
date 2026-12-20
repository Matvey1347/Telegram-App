# Аудит структуры — 2026-12-20

База кода: `f74d002230900621072aa3199287bfe7aea17cec` (`origin/main` на момент обновления); граф: `graph.mjs refresh --force`, `seed`, canonical SHA тот же. Прод и секреты не использовались. R264–R267 из `docs/agents/REFACTOR_PROGRAM.md` не повторяются. Это очередь возможных рефакторингов, не разрешение на изменение поведения или доказательство ошибки. Планы для маленьких общих баррелей и файлов типов отложены до доказанной потребности: популярность сама по себе не дефект.

## Метод

Подсчитаны 2781 отслеживаемый TS/TSX файл в apps/api, apps/web, apps/standalone, products и packages/shared, исключая `.d.ts` и имена с маркерами spec/test. Строки — `splitlines`; **271 >400, 0 >800**. `pnpm architecture:check` на указанной базе прошёл; его 2795 файлов отличаются из-за области/правил подсчёта. Параметры таблицы: L — строки, C — число коммитов за 90 дней, D — число различных файлов-источников входящих рёбер `imports`/`imports_from` графа graphify, E — количество экспортных объявлений, I — количество import-объявлений; E/I оценены регулярными выражениями, а не AST и не количеством индивидуально экспортированных символов. Балл = L×C×D. Баррели получают высокую оценку, нулевой множитель скрывает кандидата, граф может пропустить dynamic/Nest DI и не разделяет надёжно type-only/runtime. Цифры не являются мерой риска или доказательством дублирования. Строки ниже указывают на исходные определения, а не на баг.

Воспроизведение: `git log --since=90.days --format= --name-only -- apps/api apps/web apps/standalone products packages/shared > /tmp/structure-history.txt`, затем следующий скрипт из корня (записывает CSV для каждого файла в `/tmp/structure-metrics.csv`). Сначала обновить и seed graphify на нужной базе.

```python
import json,subprocess,re,collections,pathlib,csv
paths=subprocess.check_output(['git','ls-files','apps/api','apps/web','apps/standalone','products','packages/shared'],text=True).splitlines()
paths=[p for p in paths if re.search(r'\.(ts|tsx)$',p) and not re.search(r'(^|[./_-])(spec|test)([./_-])|\.d\.ts$',p)]
hist=collections.Counter(open('/tmp/structure-history.txt').read().splitlines())
g=json.load(open('graphify-out/graph.json')); nodes={n['id']:n.get('source_file') for n in g['nodes']}; depend=collections.defaultdict(set)
for e in g['links']:
 if e.get('relation') in ('imports','imports_from'):
  a=nodes.get(e['source']); b=nodes.get(e['target'])
  if a and b and a!=b: depend[b].add(a)
rows=[]
for p in paths:
 try: s=pathlib.Path(p).read_text()
 except (UnicodeError,FileNotFoundError): continue
 lines=len(s.splitlines()); ex=len(re.findall(r'^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:class|function|const|let|var|interface|type|enum|\{)',s,re.M)); im=len(re.findall(r'^\s*import\s',s,re.M)); dep=len(depend[p]); changes=hist[p]
 rows.append((lines*changes*dep,lines,changes,dep,ex,im,p))
rows.sort(reverse=True)
with open('/tmp/structure-metrics.csv','w') as f:
 w=csv.writer(f);w.writerow(['score','lines','changes','dependents_graph','export_declarations','imports','path']);w.writerows(rows)
print('files',len(rows),'over400',sum(r[1]>400 for r in rows),'over800',sum(r[1]>800 for r in rows));print('\n'.join(map(str,rows[:35])))

```

## Рейтинг

| # | Файл | L | C | D | E | I | Балл |
|---|---|---:|---:|---:|---:|---:|---:|
| 1 | `apps/web/src/lib/query-keys.ts:1` | 454 | 49 | 185 | 27 | 1 | 4115510 |
| 2 | `packages/shared/src/index.ts:1` | 106 | 30 | 1143 | 8 | 0 | 3634740 |
| 3 | `apps/web/src/lib/api.ts:1` | 371 | 18 | 433 | 32 | 18 | 2891574 |
| 4 | `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts:1` | 728 | 28 | 66 | 4 | 22 | 1345344 |
| 5 | `packages/shared/src/types/telegram-ad-sales.ts:1` | 635 | 18 | 68 | 40 | 7 | 777240 |
| 6 | `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts:1` | 773 | 27 | 36 | 2 | 41 | 751356 |
| 7 | `packages/shared/src/types/telegram-crm.ts:1` | 469 | 17 | 77 | 54 | 7 | 613921 |
| 8 | `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:1` | 520 | 12 | 72 | 3 | 3 | 449280 |
| 9 | `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts:1` | 780 | 17 | 32 | 1 | 24 | 424320 |
| 10 | `apps/api/src/domains/telegram/telegram-channels/telegram-channel-access.service.ts:1` | 648 | 12 | 48 | 1 | 19 | 373248 |
| 11 | `apps/web/src/components/ui/modal.tsx:1` | 224 | 10 | 129 | 1 | 9 | 288960 |
| 12 | `apps/web/src/lib/api-types/growth/ad-campaigns.ts:1` | 332 | 17 | 48 | 26 | 7 | 270912 |
| 13 | `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts:1` | 748 | 32 | 11 | 1 | 18 | 263296 |
| 14 | `apps/api/src/domains/telegram/telegram-channels/dto.ts:1` | 571 | 13 | 35 | 41 | 5 | 259805 |
| 15 | `apps/api/src/telegram/shared/imports/telegram-source-access.service.ts:1` | 709 | 10 | 36 | 2 | 6 | 255240 |
| 16 | `apps/web/src/lib/api-types/telegram/telegram-channels.ts:1` | 287 | 9 | 95 | 15 | 3 | 245385 |
| 17 | `apps/web/src/lib/features/growth/telegram-crm-api.ts:1` | 427 | 13 | 42 | 10 | 3 | 233142 |
| 18 | `apps/web/src/i18n/locales/en/common.ts:1` | 646 | 32 | 9 | 0 | 1 | 186048 |
| 19 | `apps/web/src/components/layout/app-shell.tsx:1` | 389 | 19 | 25 | 1 | 30 | 184775 |
| 20 | `apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:1` | 632 | 10 | 27 | 1 | 18 | 170640 |
| 21 | `apps/web/src/lib/features/growth/telegram-crm-query.ts:1` | 377 | 7 | 62 | 11 | 4 | 163618 |
| 22 | `apps/web/src/components/icons/icon-picker.tsx:1` | 727 | 7 | 31 | 1 | 16 | 157759 |
| 23 | `apps/api/src/domains/telegram/telegram-channels/telegram-channels.module.ts:1` | 372 | 32 | 13 | 1 | 156 | 154752 |
| 24 | `packages/shared/src/types/telegram-managed-posts.ts:1` | 338 | 10 | 45 | 32 | 2 | 152100 |
| 25 | `packages/shared/src/types/dashboard-insights.ts:1` | 207 | 19 | 37 | 15 | 3 | 145521 |
| 26 | `apps/web/src/providers/toast-provider.tsx:1` | 570 | 3 | 85 | 5 | 6 | 145350 |
| 27 | `apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime-manager.service.ts:1` | 726 | 8 | 23 | 1 | 21 | 133584 |
| 28 | `packages/shared/src/types/cross-promotion-plans.ts:1` | 202 | 13 | 47 | 15 | 3 | 123422 |
| 29 | `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity.service.ts:1` | 412 | 18 | 16 | 4 | 15 | 118656 |
| 30 | `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-placement.store.ts:1` | 746 | 26 | 6 | 2 | 16 | 116376 |

## 30 кандидатов и планы

Все пункты — maintainability, предварительный приоритет medium; величина/популярность без прочих доказательств — условный кандидат, а не подтверждённое нарушение. Тесты в каждом пункте — характеристические тесты публичного поведения до и после переноса, не утверждение о наличии дефекта. Каждый этап — отдельный PR не более 300 handwritten строк, при превышении разрезать по независимым группам; изменения формул, поведения и схемы — отдельные задачи. Сценарий сопровождения: изменение одной из перечисленных обязанностей требует ориентироваться в общем файле и сверять остальные. Зависимости по умолчанию: сначала baseline тестов и совместимый фасад/реэкспорт, затем последовательные переносы; независимые пункты не блокируют друг друга.

### STRUCT-01 · medium · `apps/web/src/lib/query-keys.ts:3,93,336,417`

Несколько фабрик доменов правятся в одном файле.

**Разбиение и reuse:** `query-keys/workspace.ts`, `query-keys/telegram.ts`, `query-keys/growth.ts`: перенести существующие объекты по домену; прежний файл оставить реэкспортом; не дублировать CRM factory.

**Проверка до/после:** Тесты существующих массивов ключей и инвалидирования, включая workspace switch.

**Этапы, зависимости и риск:** По одной группе на PR; сначала баррель, затем миграция импортов. Риск: потеря cache invalidation; публикационные ключи не менять семантически.

### STRUCT-02 · medium · `packages/shared/src/index.ts:1,80,106`

Баррель агрегирует контракты многих доменов и имеет много зависимых; сам по себе это не дефект.

**Разбиение и reuse:** При наличии потребности в адресных импортах добавить subpath exports `types/telegram`, `types/finance`, `types/growth`, сохраняя корневой entrypoint и все типы.

**Проверка до/после:** До/после сборка пакета и typecheck API/web/standalone, проверка runtime exports.

**Этапы, зависимости и риск:** По одному subpath на PR; до миграции потребителей; риск поломки публичного API, низкий при сохранении корня. Без доказанной нужды отложить.

### STRUCT-03 · medium · `apps/web/src/lib/api.ts:173,253,279,346`

Композиционный файл собирает фабрики разных функций и переэкспортирует типы.

**Разбиение и reuse:** Вынести создание конкретных API в `features/telegram/api-instance.ts` и `features/growth/api-instance.ts`, использовать существующие `createTelegramChannelsApi` и общий клиент; старый файл — совместимые re-export.

**Проверка до/после:** Тесты запросов и обработки ошибок, typecheck и smoke операций.

**Этапы, зависимости и риск:** Один feature на PR после характеристики API; риск циклического импорта и второй HTTP-клиент, клиент не создавать.

### STRUCT-04 · medium · `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts:143,242,280,356,580`

Фасад собирает аккаунты, invite links и publication transport.

**Разбиение и reuse:** `telegram-mtproto-client-factories.ts` для композиции существующих `TelegramMtprotoAccounts`, `TelegramMtprotoInviteLinks`, `publicationTransport`; оставить публичный `TelegramMtprotoClient`.

**Проверка до/после:** Существующие adapter-тесты входа, каналов, публикации, ошибок и закрытия соединения до/после.

**Этапы, зависимости и риск:** Одна фабрика на PR; только wiring после фиксации жизненного цикла. Риск transport: **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-05 · medium · `packages/shared/src/types/telegram-ad-sales.ts:94,165,263,394,535`

Продукты, котировки, availability, оплаты и рекламодатели определены в одном контракте.

**Разбиение и reuse:** `telegram-ad-sales-pricing.ts` — pricing/quote; `telegram-ad-sales-availability.ts` — slots; `telegram-ad-sales-advertisers.ts` — контакты и задачи; старый файл реэкспортирует.

**Проверка до/после:** Typecheck API и web; contract fixtures и проверки сериализации платежей и денежных полей.

**Этапы, зависимости и риск:** Перенос одной группы на PR; не менять поля/значения; риск деньги и потребители типов, scheduling-поля — **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-06 · medium · `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts:435,477,501,555,604`

Фасад смешивает делегирование каталогов, аналитики, CRM, продаж и публикаций.

**Разбиение и reuse:** Выделить интерфейсные фасады `TelegramAdSalesCatalogFacade` и `TelegramAdSalesAnalyticsFacade`, использовать уже существующие операции из `createOperations`; не дублировать сервисы.

**Проверка до/после:** Контроллерные тесты доступа и ответов каталога/аналитики до/после; money regression.

**Этапы, зависимости и риск:** Только один некритический фасад на PR; публикационные методы не переносить в этом шаге. Если касание scheduling/claims/transport — **требует PUBLICATION_RELIABILITY gate**. Зависимость: контракт DI до миграции потребителей.

### STRUCT-07 · medium · `packages/shared/src/types/telegram-crm.ts:68,198,331,365,400`

Содержит контракты контактов, аналитики, диалогов и сообщений.

**Разбиение и reuse:** Выделить `telegram-crm-analytics.ts` для analytics types и `telegram-crm-messages.ts` для message types, реэкспортировать; не повторять R267 и не восстанавливать обратный type import.

**Проверка до/после:** Проверить публичные type imports, typecheck API/web и сериализованные fixtures.

**Этапы, зависимости и риск:** Analytics первым PR; messages вторым после проверки циклов. Риск зависимостей типов; бизнес-поля не менять.

### STRUCT-08 · medium · `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:32,71,141,246,359`

В клиенте соседствуют профиль, webhook, отправка и файлы.

**Разбиение и reuse:** Разбить методы на `telegram-bot-profile-api.ts` и `telegram-bot-webhook-api.ts`, передав существующий transport; фасад оставить прежним.

**Проверка до/после:** Контрактные тесты HTTP payload, ошибок, таймаута и обработки файлов до/после.

**Этапы, зависимости и риск:** Профиль и webhook отдельными PR; отправку не переносить вместе с ними. При касании transport или публикаций — **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-09 · medium · `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts:63,175,263,416,615`

В одном сервисе immediate publish, scheduling, отмена и возврат в draft.

**Разбиение и reuse:** Только после тестов выделить `ManagedPostCancellationService` для отмены и `ManagedPostScheduleService` для scheduling; сохранить фасад и существующую атомарность.

**Проверка до/после:** Весь `PUBLICATION_RELIABILITY.md`, включая per-post claim, неизвестный исход, retry и дедлайны до/после.

**Этапы, зависимости и риск:** Сначала тесты, потом по одному механическому переносу ≤300 строк; большие методы разбивать чистыми помощниками. Очень высокий риск, **требует PUBLICATION_RELIABILITY gate**; отложить до независимых работ.

### STRUCT-10 · medium · `apps/api/src/domains/telegram/telegram-channels/telegram-channel-access.service.ts:59,190,289,500`

Публикационные проверки, источники доступа и recovery в одном сервисе.

**Разбиение и reuse:** `ChannelInlineAccessChecker` для inline checks; переиспользовать существующие источники доступа и фасад сервиса.

**Проверка до/после:** Тесты доступен/недоступен bot, workspace isolation, отсутствие блокировки принятой публикации.

**Этапы, зависимости и риск:** Inline checker отдельным PR после baseline; перенос recovery только отдельной задачей. Высокий риск: **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-11 · medium · `apps/web/src/components/ui/modal.tsx:23,65,79,136`

Общая модалка объединяет portal, обработку закрытия и разметку; 224 строки сами по себе не нарушение.

**Разбиение и reuse:** Только при необходимости выделить `useModalDismissal` для keyboard/background и оставить `Modal` и `OverlayPortalContext` единственными точками входа.

**Проверка до/после:** Существующие modal-background-close, modal-loading, modal-height, focus/escape, вложенные порталы до/после.

**Этапы, зависимости и риск:** Один небольшой PR после проверки тестов; риск accessibility и вложенных модалок; без доказанной выгоды отложить.

### STRUCT-12 · medium · `apps/web/src/lib/api-types/growth/ad-campaigns.ts:12,83,146,226,300`

Рекламные кампании, admission analytics и сводки в одном контрактном файле.

**Разбиение и reuse:** `ad-campaign-analytics.ts` для input/summary/history, `ad-campaigns.ts` оставить реэкспортом; сверить уже имеющиеся contracts shared и не делать второй вариант.

**Проверка до/после:** Typecheck web/API, fixtures ответа и nullable поля до/после.

**Этапы, зависимости и риск:** Сначала analytics на отдельный PR; зависимости по типам и импорты сохранить; денежные показатели проверить на точность.

### STRUCT-13 · medium · `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts:72,111,204,428,667`

Сервис совмещает обновление ссылок, создание, список, историческое объединение и удаление.

**Разбиение и reuse:** `CrossPromotionPlanHistoryService` для mergeHistorical; сохранить делегирующий фасад, workspace и транзакционные границы.

**Проверка до/после:** Успех/ошибка объединения, разные workspace, конфликты версий и откат до/после.

**Этапы, зависимости и риск:** Сначала тесты, затем чистые преобразования и orchestration отдельными PR ≤300 строк. Риск публикации и claims: при касании **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-14 · medium · `apps/api/src/domains/telegram/telegram-channels/dto.ts:30,143,238,339,512`

DTO каналов, импорта, групп и публикации объявлены в одном файле.

**Разбиение и reuse:** `dto/channel.dto.ts`, `dto/post-group.dto.ts`, `dto/publication.dto.ts`; сохранить реэкспорт из dto.ts и декораторы.

**Проверка до/после:** ValidationPipe tests: обязательность, вложенные DTO, преобразование и отказ на неверных данных.

**Этапы, зависимости и риск:** По одной группе на PR; перемещать без семантических правок. DTO scheduling — **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-15 · medium · `apps/api/src/telegram/shared/imports/telegram-source-access.service.ts:48,76,123,330,520`

Нормализация разрешений, запись источника и выбор источников аналитики/публикации вместе.

**Разбиение и reuse:** `telegram-source-permissions.ts` для чистых normalizeMtprotoPermissions/normalizeBotPermissions; сервис использует его и существующие Prisma-запросы.

**Проверка до/после:** Матрица разрешений bot/MTProto, null, устаревшие поля и workspace isolation до/после.

**Этапы, зависимости и риск:** Сначала чистый helper, потом по отдельной задаче read-model analytics. Выбор публикационного источника — **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-16 · medium · `apps/web/src/lib/api-types/telegram/telegram-channels.ts:30,82,204,237,265`

Контракт канала, списка, синхронизации и импорта объединён.

**Разбиение и reuse:** `telegram-channel-sync-types.ts` и `telegram-channel-import-types.ts`, прежний модуль реэкспортирует; shared контракты переиспользовать без дубликата.

**Проверка до/после:** Typecheck и fixtures результата sync/import, backward-compatible imports.

**Этапы, зависимости и риск:** Один блок на PR; сначала синхронизация, затем импорт; риск разъезда nullable/union.

### STRUCT-17 · medium · `apps/web/src/lib/features/growth/telegram-crm-api.ts:40,102,364,393`

В одной единице типы CRM, REST методы и event-stream parsing.

**Разбиение и reuse:** `telegram-crm-event-stream.ts`: parseCrmEventStreamChunk и fetchCrmEventStream; остальной API и прежние экспорты оставить; обычный transport не дублировать.

**Проверка до/после:** Дробление SSE по границам чанков, ошибки и отмена потока, REST tests до/после.

**Этапы, зависимости и риск:** Один PR с сохранением exports; риск reconnect и потерянных сообщений; не добавлять polling.

### STRUCT-18 · medium · `apps/web/src/i18n/locales/en/common.ts:1`

Общий locale-файл содержит много разделов; сам размер не доказывает ошибку.

**Разбиение и reuse:** Разнести ключи по `common-navigation.ts`, `common-actions.ts`, `common-feedback.ts`, собирать прежний объект без изменений; сопоставить ключи ru и других языков.

**Проверка до/после:** Проверка равенства дерева ключей/значений и interpolation до/после, locale typecheck.

**Этапы, зависимости и риск:** По разделу на PR; риск коллизии spread и отсутствующего перевода. Не переносить продуктовые слова между продуктами.

### STRUCT-19 · medium · `apps/web/src/components/layout/app-shell.tsx:61,83,127,141,157,233`

Shell содержит переключение workspace, refresh и layout.

**Разбиение и reuse:** `useWorkspaceSwitch` — запросы, очистка и переключение; `useGlobalRefresh` — существующий refresh; визуальный shell сохраняет поведение.

**Проверка до/после:** Переключение workspace, сброс cache, отказ запроса и отсутствие утечек данных; refresh success/failure.

**Этапы, зависимости и риск:** Сначала hook workspace, затем refresh отдельным PR; риск workspace isolation, не менять порядок очистки.

### STRUCT-20 · medium · `apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:118,516,606`

Большой list read model сосуществует с деталями и источниками.

**Разбиение и reuse:** `telegram-channel-catalog-list.mapper.ts` для чистого преобразования списка, затем при необходимости `TelegramChannelCatalogListService`; повторно использовать существующие select и pagination.

**Проверка до/после:** Сравнить ответы list, фильтры, порядок, pagination и workspace isolation; зафиксировать число запросов.

**Этапы, зависимости и риск:** Сначала mapper по частям ≤300 строк, затем DI отдельным PR; риск N+1 и больших выборок.

### STRUCT-21 · medium · `apps/web/src/lib/features/growth/telegram-crm-query.ts:21,85,136,198,288`

В одном файле ключи и изменения cache контактов, inbox и сообщений.

**Разбиение и reuse:** `telegram-crm-contact-cache.ts`, `telegram-crm-message-cache.ts`; сохранить публичные экспорты и единую фабрику `telegramCrmKeys`.

**Проверка до/после:** Существующие cache tests: optimistic send, rollback, unread и pagination при нескольких кэшах.

**Этапы, зависимости и риск:** Сначала чистый message patch, затем contact patch; по PR на область; риск устаревшей cache.

### STRUCT-22 · medium · `apps/web/src/components/icons/icon-picker.tsx:124,144,244,257,377,503`

Picker объединяет запросы, загрузку, поиск, выбор и разметку.

**Разбиение и reuse:** `useIconPickerMutations` для текущих мутаций, `IconPickerResults` для секций результатов; переиспользовать существующий `useIconPickerPosition` и IconAvatar.

**Проверка до/после:** Тест выбора emoji/custom, загрузки с ошибкой, recent icons, keyboard и закрытия до/после.

**Этапы, зависимости и риск:** Сперва hook, затем results отдельным PR; риск optimistic state и accessibility.

### STRUCT-23 · medium · `apps/api/src/domains/telegram/telegram-channels/telegram-channels.module.ts:1,372`

Composition root имеет многочисленные зависимости; их количество не доказывает ошибку.

**Разбиение и reuse:** Только после проверки DI графа выделить `TelegramChannelCatalogModule` с каталогом и экспортами; оставить основной модуль композиционным, не копировать providers.

**Проверка до/после:** Nest module compilation, provider identity, циклы forwardRef и smoke каталога.

**Этапы, зависимости и риск:** Один модуль на PR после инвентаризации; риск DI и дубликатов singleton; без подтверждённой связности не исполнять.

### STRUCT-24 · medium · `packages/shared/src/types/telegram-managed-posts.ts:10,96,178,225,239,312`

Контракты lookup, identity, calendar и planner вместе.

**Разбиение и reuse:** `telegram-post-planner.ts` для planner format/preview/apply, `telegram-managed-posts.ts` — совместимый реэкспорт; избегать второго контракта.

**Проверка до/после:** Typecheck API/web, сериализованные planner payload/results и старые imports.

**Этапы, зависимости и риск:** Один блок на PR; риск несовместимых полей scheduling: **требует PUBLICATION_RELIABILITY gate** при касании runtime.

### STRUCT-25 · medium · `packages/shared/src/types/dashboard-insights.ts:5,96,166,199`

Отдельные модели денежных метрик, сравнений и воронки находятся вместе; 207 строк не нарушают предел.

**Разбиение и reuse:** При росте выделить `dashboard-comparison.ts` для comparison types и оставить реэкспорт; не выносить вычислительную политику в shared.

**Проверка до/после:** Сборка контракта, typecheck потребителей и fixtures comparison с валютами.

**Этапы, зависимости и риск:** Один PR, только при подтверждённом росте; риск деньги и несовместимость экспортов, пока низкий приоритет.

### STRUCT-26 · medium · `apps/web/src/providers/toast-provider.tsx:162,178,221,268,306,501`

Провайдер содержит lifecycle операций, дедупликацию toast и вычисление элементов.

**Разбиение и reuse:** `useOperationEntries` для transitions/timers и `mapOperationToastItems` для отображения; сохранить `ToastProvider`, `ToastStack` и публичные hooks.

**Проверка до/после:** Тесты дедупликации, dismiss timers, отмены операции, прогресса и unmount.

**Этапы, зависимости и риск:** Чистый mapper первым PR, hook вторым; риск потерянного прогресса или утечки timers.

### STRUCT-27 · medium · `apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime-manager.service.ts:82,155,291,441,518,569`

Менеджер совмещает lifecycle, lease, соединение, очередь и recovery.

**Разбиение и reuse:** `CrmRuntimeQueue` — enqueue/flush/overflow, внедрить в существующий manager, lifecycle и lease сохранить.

**Проверка до/после:** Тесты порядка сообщений, overflow, reconnect, shutdown и потери lease до/после.

**Этапы, зависимости и риск:** Сначала чистая очередь и тесты, затем wiring ≤300 строк; риск потери событий и конкуренции, не добавлять timers.

### STRUCT-28 · medium · `packages/shared/src/types/cross-promotion-plans.ts:13,36,75,155,163`

Контракты ввода, публикации, прогресса и отчёта сохранены вместе; файл 202 строки.

**Разбиение и reuse:** По мере роста вынести `cross-promotion-save-report.ts`, реэкспортировать из старого пути; не менять сериализацию или ownership.

**Проверка до/после:** Typecheck и fixtures save-report с пропусками, compatibility imports.

**Этапы, зависимости и риск:** Один PR при необходимости; риск контракта расписания, при runtime-изменениях **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-29 · medium · `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity.service.ts:74,150,300,308,367`

Нормализация, поиск ссылок и reconciliation размещены в одном сервисе.

**Разбиение и reuse:** `managed-post-identity-normalize.ts` для чистых функций normalizedPlainText/primaryMessageId; оставить разрешение и reconciliation в текущем фасаде.

**Проверка до/после:** Тесты album ids, пустого текста, ссылок, конкурентного updateIfUnchanged до/после.

**Этапы, зависимости и риск:** Сначала чистые функции ≤300 строк; orchestration не переносить до отдельных испытаний. Риск публикации: **требует PUBLICATION_RELIABILITY gate**.

### STRUCT-30 · medium · `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-placement.store.ts:53,183,303,334,494,539`

Store совмещает записи размещений, claims и замену публикационного расписания.

**Разбиение и reuse:** На первом шаге `cross-promotion-placement-mappers.ts` только для чистых преобразований после их идентификации; транзакции, claims и CAS оставить. При следующем отдельном шаге оценить `CrossPromotionPlacementReadStore`.

**Проверка до/после:** Тесты revision conflict, атомарного claim, retry и частичной ошибки до/после; регрессии из publication reliability.

**Этапы, зависимости и риск:** Mapper отдельным PR, read store только после него и проверки запросов; высокий риск — **требует PUBLICATION_RELIABILITY gate**.

## Потенциально общие UI-компоненты: гипотезы для проверки

Ниже — 10 конкретных пар для сравнения, а не утверждение, что одинаковая семантика уже доказана или компонентов точно не хватает. Перед реализацией сравнить клавиатуру, accessibility, ошибки, состояния и область владения; если существующий примитив подходит, расширять его вместо нового. `Modal`, `CustomSelect`, `DateInput`, `CurrencyAmountInput`, `ModalDraftPicker`, `Pagination`, `CardActionsMenu`, `QueryContentState` и `ConfirmDeleteModal` уже существуют. Consumer Finance владеет своим UI; перенос через границу продуктов запрещён.

| Кандидат | Места для сравнения | Что проверить/переиспользовать |
|---|---|---|
| `ScrollableDataTable` | `growth/ad-campaigns/campaigns-table.tsx:477`; `growth/ad-sales/ad-sales-sales-tab.tsx:179` | Общий контейнер таблицы и адаптивность; сортировку и колонки оставить у фич. |
| `SortableTableHeader` | `growth/ad-sales/crm/leads/lead-sources.tsx:106`; `growth/ad-campaigns/campaigns-table.tsx:477` | Сопоставить aria-sort и клавиатуру; существующий `sort-control.tsx`. |
| `PaginatedListFooter` | `growth/ad-sales/ad-sales-sales-tab.tsx:392`; `growth/ad-sales/ad-sales-clients-panel.tsx:303` | Контракт количества страниц; существующий `Pagination`, не переопределять cursor semantics. |
| `CursorPaginationAdapter` | `growth/ad-sales/crm/leads/lead-sources.tsx:107`; `growth/ad-sales/crm/leads/lead-candidates.tsx:95` | Проверить различия хранения cursor; повторно использовать `Pagination`. |
| `DraftModalScaffold` | `growth/ad-campaigns/hypothesis-form-modal.tsx:235`; `growth/ad-campaigns/promo-form-view.tsx:74` | Modal + picker; существующие `Modal`, `ModalDraftPicker`, `useWorkspaceModalDrafts`. |
| `DraftModalBackNavigation` | `growth/ad-sales/ad-sale-modal.tsx:215`; `growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-form-modal.tsx:311` | Сравнить условия показа назад; использовать `ModalBackButton`, не выносить политику черновиков. |
| `DatedLinkRuleEditor` | `growth/ad-campaigns/campaign-invite-links-select.tsx:128`; `growth/ad-campaigns/cross-promotion-placement-settings.tsx:365` | Совпадение модели дат и ссылок не доказано; использовать `CustomSelect`, `DateInput`. |
| `MoneyDateFields` | `growth/ad-campaigns/campaign-form-modal.tsx:457`; `growth/ad-sales/ad-sales-sale-detail-editors.tsx:515` | Сравнить валюту, nullable и округление; уже есть `CurrencyAmountInput`, `DateInput`. |
| `EntityCardActions` | `growth/ad-campaigns/promo-card.tsx:83`; `growth/ad-campaigns/cross-promotion-plan-card.tsx:126` | Сравнить доступные действия и labels; уже есть `CardActionsMenu`. |
| `PlacementDateField` | `growth/ad-sales/ad-sale-placement-card.tsx:214`; `growth/ad-campaigns/mutual-promotion/mutual-promotion-imported-post-card.tsx:88` | Проверить timezone и publish semantics; использовать `DateInput`, не смешивать scheduling policy. |

Пути в таблице относительно `apps/web/src/components/features/`. Для каждого подтверждённого совпадения: отдельный PR ≤300 строк с двумя реальными потребителями и тестом интеракции; money и публикация — соответствующие регрессии, для scheduling **требует PUBLICATION_RELIABILITY gate**.

## Приоритет по пользе и риску

1. STRUCT-17: выделить SSE parser; 2. STRUCT-21: cache patches; 3. STRUCT-22: picker; 4. STRUCT-01: ключи запросов; 5. STRUCT-26: toast mapper; 6. STRUCT-14: DTO по одной группе; 7. STRUCT-20: list mapper; 8. STRUCT-19: workspace switch; 9. STRUCT-13: историческое объединение; 10. STRUCT-15: permission normalization. Пункты с claims/transport отложены после некритичных; приоритет ориентировочный и зависит от подтверждения тестов и границ.

## Покрытие и пределы

`architecture:check` не сообщил нарушений проверяемых статических политик продуктовых границ; это не доказывает отсутствие иных нарушений. Дубликат query hooks, типов или логики сервисов без семантического сравнения не заявляется. Указанные 10 UI-направлений остаются гипотезами: сопоставление каждой пары и поиск существующих feature-компонентов требуется до принятия задачи. Никаких удалений по отсутствию ребра графа; динамические зависимости, DI, workspace isolation и тесты подтверждать при реализации.
