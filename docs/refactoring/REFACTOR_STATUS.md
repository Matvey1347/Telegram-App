# Статус рефакторинга

Последующие исправления и результаты повторной проверки описаны в
[независимом аудите](POST_REFACTOR_AUDIT.md).

## 29 ноября 2026. Рабочий срез до независимого аудита

Baseline снят с `1883663e` с учётом уже существовавших локальных изменений.
Срез выполнялся локально. Схема и миграция CRM, видимые в общем рабочем
diff, входят в исходный baseline. Новых миграций в этом срезе нет.

| Метрика с одинаковым охватом до и после | До | После |
| --- | ---: | ---: |
| Рукописные runtime-файлы TypeScript и TSX | 2 479 | 2 500 |
| Свыше 400 строк | 258 | 255 |
| Свыше 500 строк | 141 | 139 |
| Свыше 800 строк | 1 | 0 |
| Контроллеры свыше 250 строк | 6 | 6 |
| Сервисы свыше 500 строк | 66 | 65 |
| Hooks свыше 400 строк | 6 | 6 |
| App Router страницы свыше 300 строк | 0 | 0 |

Оба standalone-хоста Finance входят в обязательную проверку. Список
переходных исключений по размерам пуст. Из девяти исключений для правил
импорта и анализа кода остались два ограниченных polling-сценария. Ожидание
подтверждения входа Finance привязано к инициированному пользователем запросу.
Проверка восстановления AI Posting работает только для открытого активного
запуска без доступного исходного потока.

| Изменённая зона | Что вынесено или объединено |
| --- | --- |
| CRM API | Команды тегов, аналитика, суммы сделок и чтение запусков диагностики Telegram Sync. Сервисы записи и чтения контактов сократились с 504 до 350 и с 662 до 462 строк. |
| CRM web | Отправка и сверка квитанции, создание клиента, формат дат CRM, ссылки источников пересылки. Главный компонент рабочей области сократился с 407 до 171 строки. Удалён неиспользуемый `use-crm-inbox-folders.ts`. API и инвалидация папок остаются доступны. |
| Shared Chat UI | `ChatThread`, `MessageBubble`, меню действий и редактор принимают данные от CRM-адаптера. Создание клиента и подтверждение VP используют общие `Modal` и `Button`, а фильтр тегов использует `CustomSelect`. |
| App Router | Настройки, подключение System Bot и детали сети Telegram оставляют обработку маршрута в entry point. UI и запросы перенесены в модули функций. |
| Finance | `GroshlyFinanceApp` сократился с 1 160 до 235 строк. HTTP, emoji и Telegram Web App принадлежат продукту. Общий тарифный каталог лежит в `products/finance/assets`. Standalone API отслеживает его для сборки. |
| Telegram AI Posting | Хранилище изображений и чтение использованных изображений вынесены из сервиса поиска и генерации. История, формат ответа и обработка недоступного хранилища сохранены. |
| Growth | Таблица кампаний, гипотезы и детали используют один форматтер заголовков. Для трёх экранов сохранены их прежние правила определения даты. Подтверждение VP вынесено из основной формы, проверка условий больше не строит неиспользуемые строки. |

### Карта активных границ

```text
apps/api/src/domains/telegram/{telegram-crm,telegram-sync,telegram-channels}
apps/api/src/telegram/shared/mtproto
apps/web/src/app/(internal)                       route composition
apps/web/src/components/chat                     neutral chat UI
apps/web/src/components/features/growth/ad-sales/crm
apps/standalone/finance/{api,web}                 composition hosts
products/finance/{api,bot,web,assets}             owning product
packages/shared/src                              contracts
scripts/{quality,deployment}                     local gates
```

Проверка Knuth оценила эффект двух изменений. Неизменившаяся история
сохраняет кеш и курсор. Тесты покрывают 1, 10 и 20 кешированных страниц и
проверяют отсутствие повторных чтений. Сопоставление сохранённых сообщений
с входными ключами теперь линейное. Синтетический CPU-прогон на 1 500 строках
и 1 000 ключах через 100 диалогов показал 13,3 → 0,75 мс для двух проходов
сопоставления. См. [ограничения измерения](../runtime-cost-efficiency.md).

### Браузерная проверка CRM

И dev-версия, и финальная сборка прошли в Chrome девять сценариев на каждой
ширине 320, 390, 768, 1024 и 1440 px. Использованы 135 синтетических диалогов, локальный API fixture и
Chromium route interception с блокированием внешних запросов. Проверены
переключение диалогов и возврат, прокрутка и история, детали, клавиатура,
пикер реакций, пересланное медиа, кнопки публикации, фильтры и отправка
с одной тестовой квитанцией.

QA воспроизвела состояние, при котором завершившийся запрос сверки оставлял
загрузку старых сообщений заблокированной в React Strict Mode. Состояние
сверки и переменные повтора теперь читаются из одной записи mutation cache
по workspace и диалогу. Две регрессии проверены до и после исправления.
Браузерный прогон проверил снятие блокировки. Сохранение курсора повтора
после повторного открытия отдельно проверено компонентным тестом. Реальные
сессии Telegram и физические мобильные устройства в этой проверке не
использовались.

В отдельном loopback PostgreSQL 17 выполнены 11 интеграционных тестов
журнала публикации и проверки workspace scope очереди CRM. Использовалась
синтетическая база, созданная из текущей схемы. Временные PostgreSQL и
Next.js серверы остановлены.

### Независимое ревью

Turing Review выявил два P2. После исправления сохранены три правила даты
кампаний, добавлен точный watch Railway для общего каталога Finance. Обе
проверки дополнены регрессиями. Turing также проверил сохранение курсора
повтора и отсутствие новых HTTP-запросов при неизменившейся истории.
Унаследованное ограничение старых пересылок остаётся открытым. Пакет
аватаров ограничен шестью источниками, и прежний `telegramForwardVersion`
может скрывать необходимость повторной загрузки после исчерпания лимита.

Аудит импортов также обнаружил три компонента сильной связности в NestJS.
Прямой цикл между Ad Campaigns и Telegram Channels уже использует
`forwardRef`. Более широкие циклы проходят через планирование публикаций,
Scheduled Tasks и System Bot. Их разбор требует отдельной проверки Nest DI,
вызовов из реестра и сроков публикации.

### Проверки

| Команда | Результат |
| --- | --- |
| `pnpm db:generate` | Сгенерировала Prisma Client основного API. Клиент Finance сгенерирован при typecheck и сборке. |
| `pnpm architecture:check` и `ARCHITECTURE_STRICT=1 pnpm architecture:check` | Прошли, по 18 тестов правил и 2 500 файлов. |
| `pnpm i18n:check` | Прошла, 2 061 канонический ключ. Проверка сообщает о 857 ключах без прямого вызова `t()`. |
| `pnpm lint` | Останавливается в web на 50 ошибках и 112 предупреждениях. До правок было 73 и 113. Отдельный API lint сообщил 14 455 ошибок и 495 предупреждений. |
| `pnpm typecheck` | Прошла. |
| `pnpm test` | 7 341 тест прошёл. В общей конфигурации пропущены 37 опциональных API-тестов. |
| `pnpm build` | Все четыре хоста собраны. |
| `pnpm test:deployment` | 76 тестов прошли, пути сборки Railway проверены локально. |
| `pnpm test:tooling` | 44 Node-теста и один Python-тест прошли. |
| `pnpm check` | Остановилась на lint после генерации Prisma, Architecture и i18n. Последующие команды проверены отдельно. |
| `git diff --check` | Прошла. |

Focused deadline/Telegram прогон дал 456 успешных тестов. Дополнительный
изолированный PostgreSQL прогон дал 11. Graphify обновил JSON, отчёт и HTML
с SQL-экстрактором. Итоговый снимок содержит 24 659 узлов и 80 074 связи.
Текущая версия экстрактора не извлекла символы из одного существующего
CRM Copilot TSX-файла. TypeScript и сборка этот файл проверили.

Для ручного воспроизведения откройте тестовый Inbox, переключите два диалога
с клавиатуры, прокрутите один к старым сообщениям и откройте детали.
Повторите возврат в список, откройте меню сообщения и пикер реакций,
отправьте одну строку через mock API и проверьте сверку с квитанцией.
Сценарий проверен на пяти ширинах из браузерной матрицы.

### Следующие срезы

1. Сгруппировать оставшиеся ошибки lint по правилам и модулям. Начать с явных
   `any` в Growth и с нарушений React hooks в Internal Finance и Telegram
   analytics. В API отдельно разобрать unsafe-правила и форматирование
   без повышения порогов архитектуры. Проверять изменения небольшими
   тематическими пачками.
2. Сократить оставшиеся крупные файлы по ответственности. Начать с
   `products/finance/api/http/finance.controller.ts` (800 строк) и
   `telegram-ai-posting-test-run.service.ts` (799). Для контроллера сохранить
   маршруты, порядок и авторизацию. Для AI-run изолировать построение
   read model от оркестрации попыток и квитанций. Для publisher, планировщика
   и System Bot выделить отдельные срезы после deadline-регрессий.
   Полный список предупреждений печатает `pnpm architecture:check`.
3. Разделить «аватар получен», «аватара нет» и «лимит/временная ошибка»
   в ремонте старой истории. Проверить повтор через один и тот же курсор
   со сбоем и семью разными источниками, включая старые сохранённые строки.
   Сохранить ограничения на Telegram-загрузки и отсутствие idle-проверок.
4. Завершить перевод CRM-навигации и доступных имён кнопок через существующий
   каталог локализации. Проверить подписи фильтров, деталей, реакций и клавиатуру
   во всех поддерживаемых локалях.

## Исторический baseline до правок 20 ноября

Рабочее дерево 20 ноября 2026, HEAD `92fcf5eb`. Baseline включает незакоммиченные изменения предыдущих задач.
`node scripts/check-architecture.mjs` → **FAIL**, exit 1, 24 нарушения.

| Приоритетный файл | Строк по checker | Нарушение длины |
| --- | ---: | --- |
| `apps/web/src/app/(internal)/(telegram)/telegram-posts/page.tsx` | 8094 | Превышен текущий потолок |
| `apps/web/src/app/(internal)/(telegram)/telegram/channels/[id]/page.tsx` | 3633 | Действует переходный потолок |
| `apps/web/src/app/(internal)/(telegram)/telegram-channels/page.tsx` | 2447 | Превышен текущий потолок |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts` | 5776 | Превышен текущий потолок |
| `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts` | 3646 | Действует переходный потолок |
| `apps/api/src/domains/growth/ad-campaigns/ad-campaigns.service.ts` | 2147 | Превышен текущий потолок |

| № | Реальное нарушение до правок |
| ---: | --- |
| 1 | apps/api/src/domains/growth/ad-campaigns/ad-campaigns.service.ts has grown from legacy allowance 1782 to 2147 lines. |
| 2 | apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-scheduling.service.ts is 984 lines, above hard policy 800. |
| 3 | apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts is 1198 lines, above hard policy 800. |
| 4 | apps/api/src/domains/telegram/bot-billing/bot-billing.service.ts is 1888 lines, above hard policy 800. |
| 5 | apps/api/src/domains/telegram/telegram-ad-sales/dto.ts is 863 lines, above hard policy 800. |
| 6 | apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.controller.ts is 831 lines, above hard policy 800. |
| 7 | apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts has grown from legacy allowance 5453 to 5776 lines. |
| 8 | apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime.service.ts has grown from legacy allowance 888 to 909 lines. |
| 9 | apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-generator.service.ts is 853 lines, above hard policy 800. |
| 10 | apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-test-run.service.ts is 830 lines, above hard policy 800. |
| 11 | apps/api/src/domains/telegram/telegram-channels/telegram-channels.controller.ts is 823 lines, above hard policy 800. |
| 12 | apps/api/src/domains/telegram/telegram-channels/telegram-publication-schedules.service.ts is 955 lines, above hard policy 800. |
| 13 | apps/api/src/maintenance/configure-finance-production-runtime.ts reads process.env outside an approved configuration boundary (1 occurrence). |
| 14 | apps/web/src/app/(internal)/(growth)/ad-campaigns/page.tsx has grown from legacy allowance 2382 to 2460 lines. |
| 15 | apps/web/src/app/(internal)/(telegram)/telegram-channels/page.tsx has grown from legacy allowance 2413 to 2447 lines. |
| 16 | apps/web/src/app/(internal)/(telegram)/telegram-posts/page.tsx has grown from legacy allowance 6191 to 8094 lines. |
| 17 | apps/web/src/app/(internal)/(telegram)/telegram-posts/page.tsx imports domain API/helper implementation directly: grew from legacy allowance 6 to 8. |
| 18 | apps/web/src/components/features/growth/ad-campaigns/cross-promotion-plan-view.tsx is 904 lines, above hard policy 800. |
| 19 | apps/web/src/components/features/growth/ad-sales/ad-sales-page.tsx has grown from legacy allowance 948 to 959 lines. |
| 20 | apps/web/src/components/features/growth/ad-sales/ad-sales-sale-details-modal.tsx is 919 lines, above hard policy 800. |
| 21 | apps/web/src/components/features/telegram/telegram/telegram-post-preview.tsx has grown from legacy allowance 948 to 1223 lines. |
| 22 | apps/web/src/components/icons/icon-picker.tsx has grown from legacy allowance 1070 to 1109 lines. |
| 23 | apps/web/src/lib/features/growth/telegram-ad-sales-api.ts is 812 lines, above hard policy 800. |
| 24 | products/finance/web/lib/finance-brand-icon.ts reads process.env outside an approved configuration boundary (1 occurrence). |

## Порядок работ

- [x] CRM AI QA benchmarks. Два CLI и их тесты перенесены в `scripts/qa/crm-ai/`.
- [ ] Следующий slice — offline lead-review corpus (sample, review и evaluate). Отделить DB exporters и UI smoke.
- [ ] Скрипты AI expenses, локальной разработки, защиты deployment и миграций по отдельным связанным группам.
- [ ] Telegram Posts, Channel Details и Channels List. Отдельный slice на ответственность внутри каждого экрана.
- [ ] Ad Sales, MTProto и Ad Campaigns. Отдельный slice на транзакционную или transport-границу.
- [ ] Остальные нарушения из baseline. Для каждого сравнить архитектурный diff.

## CRM AI QA benchmarks

- [Инвентаризация исходных скриптов](SCRIPTS_INVENTORY.md) содержит 67 файлов из HEAD и семь локальных дополнений.
- Новые пути используются в актуальных инструкциях. Старые верхнеуровневые команды запуска перенаправлены тонкими обёртками, поскольку фигурировали в инструкциях операторов. Исторические манифесты изменений сохранены.
- Удалений CLI и тестов нет. Тестовые файлы перемещены вместе с реализацией. Ссылок из npm scripts, CI, hooks, Docker, Railway или Vercel на файлы этой группы не найдено.
- Офлайн-вывод обоих CLI совпадает с baseline при запуске по старым и новым путям из корня репозитория и из `/tmp`. Проверены 60 lead scenarios и 48 copilot scenarios. Незавершённая конфигурация `--live` отклоняется. HTTP-тест использует локальный mock.
- Прошли 8 Node-тестов, typecheck и сборка API и web, а также `git diff --check`.
- `pnpm architecture:check` прошёл 16 тестов правил. Структурная часть завершилась с теми же 24 нарушениями. Новых и снятых нарушений нет. Переходные потолки в этом коммите не менялись.
