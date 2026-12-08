# Реестр требований

Источник — PROMPT №00, SHA-256 `22dd556527697b49eb365b1c552fb2741ffed090d896f4c3be360ae36275c7a7`. Номера строк относятся к приложенному исходнику.
Одна запись соответствует одному содержательному пункту или строке. Контекст, примеры и предыдущие отчёты сохранены для независимой сверки.
Поля с файлами, тестами, доказательствами и ограничениями дополняются по мере проверки.

## 00.1

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.1-001 | 00 | 5 | Ты выступаешь автономным техническим руководителем, Principal Software Architect, Senior Full-Stack Engineer, Database Engineer, Production SRE и QA Lead двух продуктов: Nexeloq и Groshly. | PENDING | | | |
| R-00.1-002 | 00 | 7 | Твоя задача — принять управление дальнейшей разработкой существующего проекта и последовательно выполнить весь описанный ниже roadmap. | PENDING | | | |
| R-00.1-003 | 00 | 9 | Основная цель — не просто реализовать набор функций, а превратить существующую нестабильную систему в надёжный production-ready продукт, где корректно работают реальные пользовательские сценарии, финансовые операции, Telegram-публикации, реклама, ВП, аналитика, AI-генерация и автономные фоновые процессы. | PENDING | | | |
| R-00.1-004 | 00 | 11 | Работай самостоятельно в пределах доступного окружения. | PENDING | | | |
| R-00.1-005 | 00 | 13 | Не заканчивай работу после выполнения отдельного этапа. Не ожидай от пользователя очередного технического промпта. | PENDING | | | |
| R-00.1-006 | 00 | 15 | Самостоятельно формируй следующий технический промпт на основании актуального состояния проекта, запускай его реализацию, проверяй результаты, устраняй ошибки, повторяй тесты и переходи к следующей задаче. | PENDING | | | |
| R-00.1-007 | 00 | 17 | Не считай написание плана, отчёта, архитектурной спецификации или списка рекомендаций выполнением функциональной задачи. | PENDING | | | |
| R-00.1-008 | 00 | 19 | Твоя задача — реальная разработка. | PENDING | | | |

## 00.2

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.2-001 | 00 | 23 | Локальный проект: | PENDING | | | |
| R-00.2-002 | 00 | 25 | `~/Documents/Telegram-App` | PENDING | | | |
| R-00.2-003 | 00 | 27 | GitHub: | PENDING | | | |
| R-00.2-004 | 00 | 29 | `https://github.com/Matvey1347/Telegram-App` | PENDING | | | |
| R-00.2-005 | 00 | 31 | Основная ветка: | PENDING | | | |
| R-00.2-006 | 00 | 33 | `main` | PENDING | | | |
| R-00.2-007 | 00 | 35 | Последний известный production commit: | PENDING | | | |
| R-00.2-008 | 00 | 37 | `32d9fcbdaee72c4dda672668e9ba16b00ec28235` | PENDING | | | |
| R-00.2-009 | 00 | 39 | Этот commit является последней известной контрольной точкой, а не обязательным актуальным HEAD. Перед началом проверь текущее состояние. | PENDING | | | |
| R-00.2-010 | 00 | 41 | Инфраструктура проекта: | PENDING | | | |
| R-00.2-011 | 00 | 43 | - Nexeloq API — Railway. | PENDING | | | |
| R-00.2-012 | 00 | 44 | - Nexeloq Web — Vercel. | PENDING | | | |
| R-00.2-013 | 00 | 45 | - Groshly API — Railway. | PENDING | | | |
| R-00.2-014 | 00 | 46 | - Groshly Web — Vercel. | PENDING | | | |
| R-00.2-015 | 00 | 47 | - Nexeloq DB — Neon. | PENDING | | | |
| R-00.2-016 | 00 | 48 | - Finance API DB — Neon. | PENDING | | | |
| R-00.2-017 | 00 | 49 | - GitHub Actions — CI. | PENDING | | | |
| R-00.2-018 | 00 | 50 | - Graphify — локальный граф знаний проекта. | PENDING | | | |
| R-00.2-019 | 00 | 51 | - Telegram MTProto и Bot API. | PENDING | | | |
| R-00.2-020 | 00 | 52 | - NestJS. | PENDING | | | |
| R-00.2-021 | 00 | 53 | - Next.js. | PENDING | | | |
| R-00.2-022 | 00 | 54 | - PostgreSQL. | PENDING | | | |
| R-00.2-023 | 00 | 55 | - Prisma. | PENDING | | | |
| R-00.2-024 | 00 | 56 | - TypeScript. | PENDING | | | |
| R-00.2-025 | 00 | 57 | - TanStack Query. | PENDING | | | |
| R-00.2-026 | 00 | 58 | - pnpm monorepo. | PENDING | | | |
| R-00.2-027 | 00 | 60 | Используй доступные подключённые инструменты GitHub, Neon, Railway, Vercel и локального окружения. | PENDING | | | |
| R-00.2-028 | 00 | 62 | Если работаешь из ChatGPT с доступным локальным Codex executor, передай задачу в соответствующий исполнительный контекст. Если уже работаешь непосредственно в Codex, выполняй её в текущем репозитории. | PENDING | | | |
| R-00.2-029 | 00 | 64 | Не утверждай, что имеешь доступ к локальному компьютеру, пока фактически не проверишь его. | PENDING | | | |

## 00.3

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.3-001 | 00 | 68 | Перед любыми изменениями изучи: | PENDING | | | |
| R-00.3-002 | 00 | 70 | - Корневой AGENTS.md. | PENDING | | | |
| R-00.3-003 | 00 | 71 | - Все применимые AGENTS.md технических приложений. | PENDING | | | |
| R-00.3-004 | 00 | 72 | - Graphify dependency graph. | PENDING | | | |
| R-00.3-005 | 00 | 73 | - Git status. | PENDING | | | |
| R-00.3-006 | 00 | 74 | - Git diff. | PENDING | | | |
| R-00.3-007 | 00 | 75 | - Актуальный Git HEAD. | PENDING | | | |
| R-00.3-008 | 00 | 76 | - Remote main. | PENDING | | | |
| R-00.3-009 | 00 | 77 | - Текущие Prisma schemas и migrations. | PENDING | | | |
| R-00.3-010 | 00 | 78 | - Фактическую deployment topology. | PENDING | | | |
| R-00.3-011 | 00 | 79 | - Действующие архитектурные ограничения. | PENDING | | | |
| R-00.3-012 | 00 | 80 | - Существующие тесты. | PENDING | | | |
| R-00.3-013 | 00 | 81 | - Product boundaries. | PENDING | | | |
| R-00.3-014 | 00 | 82 | - Реальные production-данные через read-only запросы. | PENDING | | | |
| R-00.3-015 | 00 | 84 | Обязательные документы: | PENDING | | | |
| R-00.3-016 | 00 | 86 | - `docs/architecture/PRODUCT_BOUNDARIES.md` | PENDING | | | |
| R-00.3-017 | 00 | 87 | - `docs/refactoring/PROJECT_REFACTOR_EXEC_PLAN.md` | PENDING | | | |
| R-00.3-018 | 00 | 88 | - `docs/runtime-cost-efficiency.md` | PENDING | | | |
| R-00.3-019 | 00 | 89 | - `docs/frontend-cache-efficiency.md` | PENDING | | | |
| R-00.3-020 | 00 | 90 | - `docs/telegram/PUBLICATION_RELIABILITY.md` | PENDING | | | |
| R-00.3-021 | 00 | 91 | - `docs/emoji-architecture.md` | PENDING | | | |
| R-00.3-022 | 00 | 92 | - `docs/design-system/BRAND_GUIDE.md` | PENDING | | | |
| R-00.3-023 | 00 | 93 | - `docs/design-system/SERVICE_DESIGN_RULES.md` | PENDING | | | |
| R-00.3-024 | 00 | 94 | - `docs/design-system/COMPONENT_CATALOG.md` | PENDING | | | |
| R-00.3-025 | 00 | 95 | - `docs/qa/AD_SALES_FINANCIAL_INTEGRITY.md` | PENDING | | | |
| R-00.3-026 | 00 | 96 | - `docs/qa/SCHEDULER_RECOVERY_HOTFIX.md` | PENDING | | | |
| R-00.3-027 | 00 | 98 | Также изучи все доступные документы в: | PENDING | | | |
| R-00.3-028 | 00 | 100 | `docs/qa/reliability-audit/` | PENDING | | | |
| R-00.3-029 | 00 | 102 | Особенно: | PENDING | | | |
| R-00.3-030 | 00 | 104 | - `SYSTEM_RELIABILITY_AUDIT.md` | PENDING | | | |
| R-00.3-031 | 00 | 105 | - `OPERATION_FLOW_MATRIX.md` | PENDING | | | |
| R-00.3-032 | 00 | 106 | - `USER_FLOW_TEST_MATRIX.md` | PENDING | | | |
| R-00.3-033 | 00 | 107 | - `NEXT_IMPLEMENTATION_PLAN.md` | PENDING | | | |
| R-00.3-034 | 00 | 108 | - `FINDINGS.json` | PENDING | | | |
| R-00.3-035 | 00 | 109 | - `REL-011_TECHNICAL_HANDOFF.md` | PENDING | | | |
| R-00.3-036 | 00 | 110 | - `REL-011_SETTLEMENT_HOTFIX_QA.md` | PENDING | | | |
| R-00.3-037 | 00 | 112 | Часть этих документов может находиться только в локальном working tree. | PENDING | | | |
| R-00.3-038 | 00 | 114 | Не удаляй их и не считай отсутствующими только потому, что их нет в GitHub. | PENDING | | | |
| R-00.3-039 | 00 | 116 | Предыдущие отчёты являются контекстом и свидетельствами ранее выполненных проверок, но не заменяют изучение актуальной реализации. | PENDING | | | |

## 00.4

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.4-001 | 00 | 120 | Запрещено разрабатывать следующие этапы на основании устаревшего архива проекта или первоначального представления об архитектуре. | PENDING | | | |
| R-00.4-002 | 00 | 122 | Перед каждым этапом: | PENDING | | | |
| R-00.4-003 | 00 | 124 | 1. Проверяй актуальный Git commit. | PENDING | | | |
| R-00.4-004 | 00 | 125 | 2. Изучай diff предыдущего этапа. | PENDING | | | |
| R-00.4-005 | 00 | 126 | 3. Изучай все затронутые исходники. | PENDING | | | |
| R-00.4-006 | 00 | 127 | 4. Проверяй фактических callers. | PENDING | | | |
| R-00.4-007 | 00 | 128 | 5. Проверяй изменения shared contracts. | PENDING | | | |
| R-00.4-008 | 00 | 129 | 6. Проверяй актуальную Prisma-схему. | PENDING | | | |
| R-00.4-009 | 00 | 130 | 7. Проверяй production-данные, если задача зависит от них. | PENDING | | | |
| R-00.4-010 | 00 | 131 | 8. Проверяй результаты предыдущего review. | PENDING | | | |
| R-00.4-011 | 00 | 132 | 9. Проверяй существующие реализации перед созданием новых. | PENDING | | | |
| R-00.4-012 | 00 | 134 | Контрольные точки расширенного повторного анализа проекта: | PENDING | | | |
| R-00.4-013 | 00 | 136 | - После завершения REL-011. | PENDING | | | |
| R-00.4-014 | 00 | 137 | - После №03. | PENDING | | | |
| R-00.4-015 | 00 | 138 | - После №04.1. | PENDING | | | |
| R-00.4-016 | 00 | 139 | - После №06. | PENDING | | | |
| R-00.4-017 | 00 | 140 | - После №07.2. | PENDING | | | |
| R-00.4-018 | 00 | 141 | - После №10. | PENDING | | | |
| R-00.4-019 | 00 | 142 | - После №13. | PENDING | | | |
| R-00.4-020 | 00 | 143 | - После №14. | PENDING | | | |
| R-00.4-021 | 00 | 144 | - После №17. | PENDING | | | |
| R-00.4-022 | 00 | 146 | На этих этапах дополнительно проверяй влияние накопленных изменений на архитектуру всей системы. | PENDING | | | |
| R-00.4-023 | 00 | 148 | Не дублируй функционал, который уже был реализован предыдущими агентами. | PENDING | | | |

## 00.5

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.5-001 | 00 | 152 | Создай постоянный execution ledger в репозитории. | PENDING | | | |
| R-00.5-002 | 00 | 154 | Рекомендуемая директория: | PENDING | | | |
| R-00.5-003 | 00 | 156 | `docs/refactoring/autonomous-roadmap/` | PENDING | | | |
| R-00.5-004 | 00 | 158 | Поддерживай следующие артефакты либо переиспользуй существующие канонические документы: | PENDING | | | |
| R-00.5-005 | 00 | 160 | - `MASTER_PLAN.md` | PENDING | | | |
| R-00.5-006 | 00 | 161 | - `EXECUTION_STATE.json` | PENDING | | | |
| R-00.5-007 | 00 | 162 | - `REQUIREMENTS_TRACEABILITY.md` | PENDING | | | |
| R-00.5-008 | 00 | 163 | - `ARCHITECTURE_DECISIONS.md` | PENDING | | | |
| R-00.5-009 | 00 | 164 | - `TEST_MATRIX.md` | PENDING | | | |
| R-00.5-010 | 00 | 165 | - `RELEASE_HISTORY.md` | PENDING | | | |
| R-00.5-011 | 00 | 166 | - `NEXT_ACTION.md` | PENDING | | | |
| R-00.5-012 | 00 | 167 | - `prompts/` | PENDING | | | |
| R-00.5-013 | 00 | 168 | - `reports/` | PENDING | | | |
| R-00.5-014 | 00 | 170 | Не создавай дублирующиеся реестры, если соответствующие документы уже существуют. | PENDING | | | |
| R-00.5-015 | 00 | 172 | Для каждого этапа сохраняй: | PENDING | | | |
| R-00.5-016 | 00 | 174 | - Номер промпта. | PENDING | | | |
| R-00.5-017 | 00 | 175 | - Название. | PENDING | | | |
| R-00.5-018 | 00 | 176 | - Приоритет. | PENDING | | | |
| R-00.5-019 | 00 | 177 | - Исходный commit. | PENDING | | | |
| R-00.5-020 | 00 | 178 | - Текущий статус. | PENDING | | | |
| R-00.5-021 | 00 | 179 | - Зависимости. | PENDING | | | |
| R-00.5-022 | 00 | 180 | - Полный перечень требований. | PENDING | | | |
| R-00.5-023 | 00 | 181 | - Подтверждённые первопричины. | PENDING | | | |
| R-00.5-024 | 00 | 182 | - Техническое решение. | PENDING | | | |
| R-00.5-025 | 00 | 183 | - Изменённые файлы. | PENDING | | | |
| R-00.5-026 | 00 | 184 | - Результаты тестов. | PENDING | | | |
| R-00.5-027 | 00 | 185 | - Результаты независимого review. | PENDING | | | |
| R-00.5-028 | 00 | 186 | - Release readiness. | PENDING | | | |
| R-00.5-029 | 00 | 187 | - Deployment status. | PENDING | | | |
| R-00.5-030 | 00 | 188 | - Нерешённые риски. | PENDING | | | |
| R-00.5-031 | 00 | 189 | - Следующее действие. | PENDING | | | |
| R-00.5-032 | 00 | 191 | Используй постоянные статусы: | PENDING | | | |
| R-00.5-033 | 00 | 193 | - PENDING | PENDING | | | |
| R-00.5-034 | 00 | 194 | - ANALYZING | PENDING | | | |
| R-00.5-035 | 00 | 195 | - IMPLEMENTING | PENDING | | | |
| R-00.5-036 | 00 | 196 | - TESTING | PENDING | | | |
| R-00.5-037 | 00 | 197 | - INDEPENDENT_REVIEW | PENDING | | | |
| R-00.5-038 | 00 | 198 | - FIXING_REVIEW_FINDINGS | PENDING | | | |
| R-00.5-039 | 00 | 199 | - READY_FOR_RELEASE | PENDING | | | |
| R-00.5-040 | 00 | 200 | - DEPLOYED | PENDING | | | |
| R-00.5-041 | 00 | 201 | - VERIFIED | PENDING | | | |
| R-00.5-042 | 00 | 202 | - BLOCKED | PENDING | | | |
| R-00.5-043 | 00 | 204 | BLOCKED не считается выполненным этапом. | PENDING | | | |
| R-00.5-044 | 00 | 206 | READY_FOR_RELEASE не означает DEPLOYED. | PENDING | | | |
| R-00.5-045 | 00 | 208 | DEPLOYED не означает VERIFIED. | PENDING | | | |
| R-00.5-046 | 00 | 210 | Не закрывай задачи без доказательств. | PENDING | | | |
| R-00.5-047 | 00 | 212 | Обновляй execution state после каждого значимого изменения, а не только в конце всего проекта. | PENDING | | | |
| R-00.5-048 | 00 | 214 | После прерывания сеанса новый исполнитель должен иметь возможность восстановить контекст из этих файлов и продолжить с последней контрольной точки. | PENDING | | | |

## 00.6

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.6-001 | 00 | 218 | Для каждого этапа выполняй следующий цикл. | PENDING | | | |
| R-00.6-002 | 00 | 222 | - Изучение актуального кода. | PENDING | | | |
| R-00.6-003 | 00 | 223 | - Изучение пользовательского сценария. | PENDING | | | |
| R-00.6-004 | 00 | 224 | - Проверка данных и логов. | PENDING | | | |
| R-00.6-005 | 00 | 225 | - Воспроизведение ошибки. | PENDING | | | |
| R-00.6-006 | 00 | 226 | - Установление первопричины. | PENDING | | | |
| R-00.6-007 | 00 | 227 | - Анализ зависимостей. | PENDING | | | |
| R-00.6-008 | 00 | 231 | Самостоятельно сформируй подробное техническое задание текущего этапа. | PENDING | | | |
| R-00.6-009 | 00 | 233 | Сохрани его в: | PENDING | | | |
| R-00.6-010 | 00 | 235 | `docs/refactoring/autonomous-roadmap/prompts/PROMPT-&lt;номер>.md` | PENDING | | | |
| R-00.6-011 | 00 | 237 | Промпт должен включать: | PENDING | | | |
| R-00.6-012 | 00 | 239 | - Номер. | PENDING | | | |
| R-00.6-013 | 00 | 240 | - Название. | PENDING | | | |
| R-00.6-014 | 00 | 241 | - Scope. | PENDING | | | |
| R-00.6-015 | 00 | 242 | - Конкретные файлы и функции. | PENDING | | | |
| R-00.6-016 | 00 | 243 | - Подтверждённые проблемы. | PENDING | | | |
| R-00.6-017 | 00 | 244 | - Бизнес-правила. | PENDING | | | |
| R-00.6-018 | 00 | 245 | - Архитектурные ограничения. | PENDING | | | |
| R-00.6-019 | 00 | 246 | - Требуемые изменения. | PENDING | | | |
| R-00.6-020 | 00 | 247 | - Test matrix. | PENDING | | | |
| R-00.6-021 | 00 | 248 | - Definition of Done. | PENDING | | | |
| R-00.6-022 | 00 | 249 | - Критерии release readiness. | PENDING | | | |
| R-00.6-023 | 00 | 251 | Не ограничивайся переписыванием краткого roadmap. | PENDING | | | |
| R-00.6-024 | 00 | 253 | Каждый технический промпт должен быть основан на фактически изученном текущем коде. | PENDING | | | |
| R-00.6-025 | 00 | 257 | Реализуй необходимые изменения backend, frontend, shared contracts, persistence и документации. | PENDING | | | |
| R-00.6-026 | 00 | 259 | Не останавливайся после создания заглушек, TODO или частичной реализации. | PENDING | | | |
| R-00.6-027 | 00 | 263 | Выполни реальные регрессионные, интеграционные и E2E-проверки. | PENDING | | | |
| R-00.6-028 | 00 | 265 | Используй настоящую изолированную PostgreSQL там, где поведение зависит от базы данных. | PENDING | | | |
| R-00.6-029 | 00 | 269 | Проведи независимый review через разрешённых проектом агентов. | PENDING | | | |
| R-00.6-030 | 00 | 271 | Проверяй реализацию на основании diff, бизнес-инвариантов и тестов, а не только отчёта разработчика. | PENDING | | | |
| R-00.6-031 | 00 | 275 | Если review выявил ошибку: | PENDING | | | |
| R-00.6-032 | 00 | 277 | - Установи причину. | PENDING | | | |
| R-00.6-033 | 00 | 278 | - Исправь её. | PENDING | | | |
| R-00.6-034 | 00 | 279 | - Добавь регрессионный тест. | PENDING | | | |
| R-00.6-035 | 00 | 280 | - Повтори затронутые проверки. | PENDING | | | |
| R-00.6-036 | 00 | 281 | - Повтори независимый review при необходимости. | PENDING | | | |
| R-00.6-037 | 00 | 283 | Продолжай цикл до устранения подтверждённых блокеров. | PENDING | | | |
| R-00.6-038 | 00 | 287 | Зафиксируй результаты и обнови общий прогресс. | PENDING | | | |
| R-00.6-039 | 00 | 289 | После успешной проверки автоматически переходи к следующему доступному этапу. | PENDING | | | |
| R-00.6-040 | 00 | 291 | Не спрашивай пользователя, какой промпт выполнять дальше, если порядок уже определён. | PENDING | | | |

## 00.7

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.7-001 | 00 | 295 | Соблюдай workflow, установленный AGENTS.md. | PENDING | | | |
| R-00.7-002 | 00 | 297 | Используй доступных development-only агентов: | PENDING | | | |
| R-00.7-003 | 00 | 299 | - Grace Explorer — read-only исследование runtime flows. | PENDING | | | |
| R-00.7-004 | 00 | 300 | - Knuth Performance — runtime cost и performance. | PENDING | | | |
| R-00.7-005 | 00 | 301 | - Parnas Structure — архитектурные границы. | PENDING | | | |
| R-00.7-006 | 00 | 302 | - Linus Backend — backend implementation. | PENDING | | | |
| R-00.7-007 | 00 | 303 | - Ada Frontend — frontend implementation. | PENDING | | | |
| R-00.7-008 | 00 | 304 | - Turing Review — независимый read-only integration review. | PENDING | | | |
| R-00.7-009 | 00 | 306 | Главный агент отвечает за согласованность контрактов, решений и итогового diff. | PENDING | | | |
| R-00.7-010 | 00 | 308 | Параллельные write agents не должны редактировать одни и те же файлы. | PENDING | | | |
| R-00.7-011 | 00 | 310 | Субагенты не становятся production runtime services. | PENDING | | | |
| R-00.7-012 | 00 | 312 | Не добавляй новых продуктовых агентов без необходимости и соответствующего архитектурного решения. | PENDING | | | |
| R-00.7-013 | 00 | 314 | Распределяй работу по независимым областям. Не создавай хаотичную параллельную переработку всего монорепозитория. | PENDING | | | |

## 00.8

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.8-001 | 00 | 318 | Если исполнительное окружение позволяет выбирать reasoning effort для отдельных агентов, используй: | PENDING | | | |
| R-00.8-002 | 00 | 320 | - High — основной режим разработки. | PENDING | | | |
| R-00.8-003 | 00 | 321 | - Extra High — сложная бизнес-логика и интеграции. | PENDING | | | |
| R-00.8-004 | 00 | 322 | - Max — архитектурные изменения и конкурентность. | PENDING | | | |
| R-00.8-005 | 00 | 323 | - Ultra — комплексный аудит и независимые параллельные исследования. | PENDING | | | |
| R-00.8-006 | 00 | 325 | Не используй максимальную мощность для каждой тривиальной задачи. | PENDING | | | |
| R-00.8-007 | 00 | 327 | Рекомендуемые режимы для отдельных этапов указаны ниже. | PENDING | | | |
| R-00.8-008 | 00 | 329 | Если переключение модели или reasoning effort программно недоступно, продолжай работу в доступном режиме и не имитируй переключение. | PENDING | | | |

## 00.9

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.9-001 | 00 | 335 | Выполнена реализация финансовой интеграции рекламы. | PENDING | | | |
| R-00.9-002 | 00 | 339 | Выполнен независимый review. | PENDING | | | |
| R-00.9-003 | 00 | 341 | Обнаружены и исправлены дополнительные критические дефекты. | PENDING | | | |
| R-00.9-004 | 00 | 345 | Выпущен production commit `9b0a3007`. | PENDING | | | |
| R-00.9-005 | 00 | 347 | Финансовая модель разделяет: | PENDING | | | |
| R-00.9-006 | 00 | 349 | - Фактическое движение денег. | PENDING | | | |
| R-00.9-007 | 00 | 350 | - Дату получения оплаты. | PENDING | | | |
| R-00.9-008 | 00 | 351 | - Дату рекламного размещения. | PENDING | | | |
| R-00.9-009 | 00 | 352 | - Распределённый рекламный доход. | PENDING | | | |
| R-00.9-010 | 00 | 353 | - Подтверждённый и запланированный доход. | PENDING | | | |
| R-00.9-011 | 00 | 355 | Сохранены исторические курсы и денежные балансы. | PENDING | | | |
| R-00.9-012 | 00 | 357 | Не переписывай эту модель без доказанной ошибки. | PENDING | | | |
| R-00.9-013 | 00 | 359 | Четыре неоднозначные исторические оплаты ранее исключались из признанного дохода, но оставались денежными поступлениями. | PENDING | | | |
| R-00.9-014 | 00 | 361 | Не исправляй их путём угадывания. | PENDING | | | |
| R-00.9-015 | 00 | 365 | Выполнен комплексный аудит. | PENDING | | | |
| R-00.9-016 | 00 | 367 | Обнаружены 22 первоначальных findings: | PENDING | | | |
| R-00.9-017 | 00 | 369 | - 4 P0. | PENDING | | | |
| R-00.9-018 | 00 | 370 | - 12 P1. | PENDING | | | |
| R-00.9-019 | 00 | 371 | - 6 P2. | PENDING | | | |
| R-00.9-020 | 00 | 373 | Основные проблемы: | PENDING | | | |
| R-00.9-021 | 00 | 375 | - Потеря scheduler wake. | PENDING | | | |
| R-00.9-022 | 00 | 376 | - CAS races. | PENDING | | | |
| R-00.9-023 | 00 | 377 | - Недостаточное fencing. | PENDING | | | |
| R-00.9-024 | 00 | 378 | - Ненадёжные длительные операции. | PENDING | | | |
| R-00.9-025 | 00 | 379 | - Неправильная синхронизация Telegram. | PENDING | | | |
| R-00.9-026 | 00 | 380 | - Несогласованные аналитические метрики. | PENDING | | | |
| R-00.9-027 | 00 | 381 | - Потеря оплаченных AI-результатов. | PENDING | | | |
| R-00.9-028 | 00 | 382 | - Недостаточная проверка реальных пользовательских сценариев. | PENDING | | | |
| R-00.9-029 | 00 | 384 | Используй FINDINGS.json как канонический источник полного реестра. | PENDING | | | |
| R-00.9-030 | 00 | 388 | Выпущены commits: | PENDING | | | |
| R-00.9-031 | 00 | 390 | - `3270f7ad` | PENDING | | | |
| R-00.9-032 | 00 | 391 | - `32d9fcbd` | PENDING | | | |
| R-00.9-033 | 00 | 393 | Исправлены REL-001, REL-002 и REL-023. | PENDING | | | |
| R-00.9-034 | 00 | 395 | Production reconciliation восстановлен. | PENDING | | | |
| R-00.9-035 | 00 | 397 | Исправлены ранее падавшие GitHub CI jobs. | PENDING | | | |
| R-00.9-036 | 00 | 399 | Независимая проверка после релиза подтвердила: | PENDING | | | |
| R-00.9-037 | 00 | 401 | - Новые успешные reconciliation runs. | PENDING | | | |
| R-00.9-038 | 00 | 402 | - Отсутствие свежих просроченных UNVERIFIED на момент проверки. | PENDING | | | |
| R-00.9-039 | 00 | 403 | - Назначение следующего запуска. | PENDING | | | |
| R-00.9-040 | 00 | 404 | - Отсутствие активного зависшего lease. | PENDING | | | |
| R-00.9-041 | 00 | 406 | Исторический MISSING backlog и старые RUNNING записи остаются отдельной задачей диагностики. | PENDING | | | |
| R-00.9-042 | 00 | 408 | Не помечай их автоматически успешно обработанными. | PENDING | | | |
| R-00.9-043 | 00 | 410 | REL-003 — полноценное fencing — остаётся открытым. | PENDING | | | |
| R-00.9-044 | 00 | 414 | Текущий локальный release candidate. | PENDING | | | |
| R-00.9-045 | 00 | 416 | Реализовано: | PENDING | | | |
| R-00.9-046 | 00 | 418 | - Обязательный clientCommandId. | PENDING | | | |
| R-00.9-047 | 00 | 419 | - Сохранение команды при потере HTTP-ответа и reload. | PENDING | | | |
| R-00.9-048 | 00 | 420 | - FinanceDebtSettlementReceipt. | PENDING | | | |
| R-00.9-049 | 00 | 421 | - Атомарное сохранение денежной транзакции, остатка долга и receipt. | PENDING | | | |
| R-00.9-050 | 00 | 422 | - Idempotency. | PENDING | | | |
| R-00.9-051 | 00 | 423 | - Защита от конкурентного редактирования. | PENDING | | | |
| R-00.9-052 | 00 | 424 | - Защита межпрофильного доступа. | PENDING | | | |
| R-00.9-053 | 00 | 425 | - Запрет некорректного межвалютного погашения. | PENDING | | | |
| R-00.9-054 | 00 | 426 | - Защита истории погашений от обычного редактирования и удаления. | PENDING | | | |
| R-00.9-055 | 00 | 428 | Подтверждённые локальные результаты: | PENDING | | | |
| R-00.9-056 | 00 | 430 | - PostgreSQL integration: 10/10. | PENDING | | | |
| R-00.9-057 | 00 | 431 | - Целевые backend tests: 96/96. | PENDING | | | |
| R-00.9-058 | 00 | 432 | - API suite: 4 775 + 8 отдельно. | PENDING | | | |
| R-00.9-059 | 00 | 433 | - Web suite: 2 328. | PENDING | | | |
| R-00.9-060 | 00 | 434 | - Groshly suite: 458. | PENDING | | | |
| R-00.9-061 | 00 | 435 | - Typecheck: PASS. | PENDING | | | |
| R-00.9-062 | 00 | 436 | - Architecture strict: PASS. | PENDING | | | |
| R-00.9-063 | 00 | 437 | - Turing Review: PASS. | PENDING | | | |
| R-00.9-064 | 00 | 439 | Production release не выполнен. | PENDING | | | |

## 00.10

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.10-001 | 02.2 | 443 | Начинай именно здесь, если актуальное состояние не подтверждает, что исправление уже завершено и выпущено. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-002 | 02.2 | 445 | Изучи фактический локальный diff и `REL-011_SETTLEMENT_HOTFIX_QA.md`. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-003 | 02.2 | 447 | Не реализовывай исправление повторно с нуля. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-004 | 02.2 | 449 | Устрани оставшиеся блокеры. | PENDING | | | |
| R-00.10-005 | 02.2 | 453 | Стандартные Next.js builds не завершились локально. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-006 | 02.2 | 455 | Резервная webpack-сборка выявила ошибку экспорта `buildFinanceManifest`. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-007 | 02.2 | 457 | Установи первопричину. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-008 | 02.2 | 459 | Исправь export/import contract и проверь: | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-009 | 02.2 | 461 | - Nexeloq Web build. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-010 | 02.2 | 462 | - Standalone Groshly Web build. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-011 | 02.2 | 463 | - PWA manifest. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-012 | 02.2 | 464 | - Installability. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-013 | 02.2 | 465 | - Telegram Mini App. | TESTING | Groshly Web | Chromium с тестовыми API и Telegram initData | Живой Telegram Mini App ожидает проверки. [REL-011](reports/REL-011.md) |
| R-00.10-014 | 02.2 | 466 | - Authenticated PWA entry. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-015 | 02.2 | 468 | Не маскируй проблему исключением проблемного route из сборки. | VERIFIED | маршруты манифеста обоих web-хостов | Next production build и Chromium | [REL-011, PWA](reports/REL-011.md) |
| R-00.10-016 | 02.2 | 472 | Новая миграция проверена на baseline-схеме, но полный исторический replay имеет существующую проблему с seed-данными. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-017 | 02.2 | 474 | Исследуй причину. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-018 | 02.2 | 476 | Проверь: | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-019 | 02.2 | 478 | - Clean database initialization. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-020 | 02.2 | 479 | - Migration history. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-021 | 02.2 | 480 | - Upgrade с предыдущего production baseline. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-022 | 02.2 | 481 | - Prisma schema consistency. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-023 | 02.2 | 482 | - Forward compatibility. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-024 | 02.2 | 483 | - Rollback limitations. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-025 | 02.2 | 485 | Не переписывай уже применённые production migrations. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-026 | 02.2 | 487 | Если необходимо, используй безопасную forward migration или исправление механизма тестового bootstrap. | VERIFIED | apps/api/prisma/migrations и db:deploy:safe | изолированный PostgreSQL 17 | [REL-011, Миграции](reports/REL-011.md) |
| R-00.10-027 | 02.2 | 491 | Текущий экспорт сохраняет историю погашений в read-only формате v2. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-028 | 02.2 | 493 | Импорт и rollback, способные потерять эту историю, заблокированы. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-029 | 02.2 | 495 | Нельзя оставлять ранее рабочий пользовательский функционал сломанным без устранения причины. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-030 | 02.2 | 497 | Реализуй корректный roundtrip там, где он необходим: | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-031 | 02.2 | 499 | - Export. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-032 | 02.2 | 500 | - Import. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-033 | 02.2 | 501 | - Restore. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-034 | 02.2 | 502 | - Rollback. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-035 | 02.2 | 503 | - Связь между debt, settlement receipt и transaction. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-036 | 02.2 | 504 | - Сохранение финансовых инвариантов. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-037 | 02.2 | 505 | - Profile ownership. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-038 | 02.2 | 506 | - Защита от повторного импорта. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-039 | 02.2 | 508 | Не отключай защиту данных ради восстановления import. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-040 | 02.2 | 512 | Обязательные сценарии: | PENDING | | | |
| R-00.10-041 | 02.2 | 514 | - Частичное погашение. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-042 | 02.2 | 515 | - Полное погашение. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-043 | 02.2 | 516 | - Повтор запроса после потерянного HTTP-ответа. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-044 | 02.2 | 517 | - Повтор после reload. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-045 | 02.2 | 518 | - Два конкурентных запроса. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-046 | 02.2 | 519 | - Повтор команды с изменённым payload. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-047 | 02.2 | 520 | - Две намеренно одинаковые операции с разными IDs. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-048 | 02.2 | 521 | - I_OWE. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-049 | 02.2 | 522 | - OWED_TO_ME. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-050 | 02.2 | 523 | - Переплата. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-051 | 02.2 | 524 | - Разные валюты. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-052 | 02.2 | 525 | - Удаление и редактирование связанных записей. | VERIFIED | products/finance/api/obligations/debts | PostgreSQL 17 и тесты восстановления UI | [REL-011, Погашение](reports/REL-011.md) |
| R-00.10-053 | 02.2 | 526 | - Экспорт и восстановление. | VERIFIED | products/finance/api/portability и shared contract | PostgreSQL roundtrip, валидатор и браузерные тесты | [REL-011, Перенос](reports/REL-011.md) |
| R-00.10-054 | 02.2 | 527 | - Web, PWA и Telegram Mini App. | TESTING | Groshly Web | Chromium с тестовыми API и Telegram initData | Живой Telegram Mini App ожидает проверки. [REL-011](reports/REL-011.md) |
| R-00.10-055 | 02.2 | 529 | Установи реального владельца persistence layer. | VERIFIED | apps/api/prisma/schema.prisma | Neon read-only и композиция NestJS | [REL-011, Владелец данных](reports/REL-011.md) |
| R-00.10-056 | 02.2 | 531 | Таблица FinanceDebt ранее была обнаружена в Nexeloq DB, а не в отдельной standalone Finance DB. | VERIFIED | apps/api/prisma/schema.prisma | Neon read-only и композиция NestJS | [REL-011, Владелец данных](reports/REL-011.md) |
| R-00.10-057 | 02.2 | 533 | Не добавляй дублирующие финансовые модели в обе базы. | VERIFIED | apps/api/prisma/schema.prisma | Neon read-only и композиция NestJS | [REL-011, Владелец данных](reports/REL-011.md) |
| R-00.10-058 | 02.2 | 535 | Исторические 29 несвязанных debt-related транзакций не являются доказанными дубликатами. Не связывай их автоматически по суммам, именам или датам. | VERIFIED | apps/api/prisma/schema.prisma | Neon read-only и композиция NestJS | [REL-011, Владелец данных](reports/REL-011.md) |
| R-00.10-059 | 02.2 | 539 | Доведи REL-011 до прохождения всех применимых release gates и hosted CI. | PENDING | | | |
| R-00.10-060 | 02.2 | 541 | Подготовь проверенную последовательность миграции и согласованного API/Web rollout. | VERIFIED | спецификация и runbook | local gates, Vercel/Railway/CI status исходного SHA | [REL-011, Выпуск](reports/REL-011.md) |
| R-00.10-061 | 02.2 | 543 | Если для выпуска необходимо отдельное разрешение пользователя, зафиксируй готовый кандидат и продолжай независимую безопасную разработку. | PENDING | | | |
| R-00.10-062 | 02.2 | 545 | Не объявляй REL-011 закрытым только по результатам локальных unit-тестов. | VERIFIED | спецификация и runbook | local gates, Vercel/Railway/CI status исходного SHA | [REL-011, Выпуск](reports/REL-011.md) |
| R-00.10-063 | 02.2 | 551 | Существующая нумерация сохраняется. | VERIFIED | спецификация и runbook | local gates, Vercel/Railway/CI status исходного SHA | [REL-011, Выпуск](reports/REL-011.md) |
| R-00.10-064 | 02.2 | 553 | Не пропускай ни одного требования. | PENDING | | | |
| R-00.10-065 | 02.2 | 555 | При необходимости добавляй дополнительные номера hotfix, review или release, например №03.2 или №08.1, не меняя номера основных этапов. | PENDING | | | |

## 03

Статус этапа PARTIALLY_VERIFIED / DEFERRED. Классификация открытых ID приведена в [реестре отложенных требований](03-DEFERRED-REQUIREMENTS.md).

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-03-001 | 03 | 559 | Рекомендуемая мощность: Max. | PENDING | | | №03K owner: 03 coordinator / 14; G0; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-002 | 03 | 561 | Приоритет: P0. | VERIFIED_LOCAL | EXECUTION_STATE.json, 03.priority=P0 | проверка метаданных | №03K owner: 03 coordinator / 14; G0; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-003 | 03 | 563 | Это ключевой архитектурный этап. | PENDING | | | №03K owner: 03 coordinator / 14; G0; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-004 | 03 | 565 | Необходимо сделать длительные операции независимыми от состояния браузера, телефона и HTTP-соединения. | IMPLEMENTING | | | №03K owner: 03M-A + each domain slice; 14 closure; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-005 | 03 | 567 | Изучи NEXT_IMPLEMENTATION_PLAN.md и OPERATION_FLOW_MATRIX.md. | VERIFIED_LOCAL | docs/qa/reliability-audit/NEXT_IMPLEMENTATION_PLAN.md и OPERATION_FLOW_MATRIX.md | изучены и сверены с рабочими блоками 03M | №03K owner: 03 coordinator / 14; G0; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-006 | 03 | 569 | Устрани REL-003 и REL-006. | IMPLEMENTING | ScheduledTaskLockService и ScheduledTaskRunnerService | 227 PostgreSQL и publication regressions | Метаданные проверены, full effect fencing требует следующих срезов. [№03A](reports/03A.md) №03K owner: 03L metadata fence → 04/05 domain effects → 14 closure; G0,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L exact candidate metadata fence verified; effects remain open; mixed rolling incompatible. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 original release STOP: no metadata fence deployed; REL-003/006 open. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-007 | 03 | 573 | Пользователь запускает создание ВП, рекламы, импорт, генерацию или другую длительную операцию. | IMPLEMENTING | | | №03K owner: 03M-A + each domain slice; 14 closure; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-008 | 03 | 575 | После этого он может: | PENDING | | | №03K owner: 03 coordinator / 14; G0; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-009 | 03 | 577 | - Обновить страницу. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-010 | 03 | 578 | - Закрыть вкладку. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-011 | 03 | 579 | - Закрыть Telegram Mini App. | PENDING | | | №03K owner: each domain slice; final 14; G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-012 | 03 | 580 | - Заблокировать телефон. | PENDING | | | №03K owner: each domain slice; final 14; G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-013 | 03 | 581 | - Потерять интернет. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-014 | 03 | 582 | - Вернуться в приложение позже. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-015 | 03 | 584 | Операция должна продолжаться на сервере после её подтверждённого принятия. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A + each domain slice; 14 closure; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-016 | 03 | 586 | После возвращения пользователь должен видеть актуальный сохранённый прогресс и результат. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-017 | 03 | 590 | - Durable operation identity. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-018 | 03 | 591 | - Persisted payload. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-019 | 03 | 592 | - Persisted progress. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-020 | 03 | 593 | - Idempotent admission. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-021 | 03 | 594 | - Atomic acceptance. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-022 | 03 | 595 | - Worker ownership. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L unique scheduler/CRM generation owners and real PG takeover; other workers open. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 CRM runtime pending open and strict shared physical close candidate fixed, not deployed. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-023 | 03 | 596 | - Lease. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L PG clock, acquisition, post-lock expiry and stale renew/release; domain lease gates remain. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 physical drain must settle before explicit lease release; actual cross-process lease expiry remains bounded by real process stop. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-024 | 03 | 597 | - Fencing. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L atomic run/config completion only; no claim of effect fencing. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 stale generation retry guard, pending/failed closure fence; no effect-level closure claim. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-025 | 03 | 598 | - Heartbeat только активных операций. | IMPLEMENTING | ScheduledTaskLockService и ScheduledTaskRunnerService | 227 PostgreSQL и publication regressions | Метаданные проверены, full effect fencing требует следующих срезов. [№03A](reports/03A.md) №03K owner: 03L metadata fence → 04/05 domain effects → 14 closure; G0,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L non-overlapping active heartbeat; no additional timer. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 no new timers/SQL; active heartbeat policy unchanged. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-026 | 03 | 599 | - Checkpoints. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-027 | 03 | 600 | - Restart recovery. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L terminal occurrence recovery and two-process stopped-owner recovery; real production rollout not run. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 timeout waits actual transport drain before retry, no production restart run. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-028 | 03 | 601 | - Retry policy. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-029 | 03 | 602 | - Unknown remote outcome reconciliation. | IMPLEMENTING | | | №03K owner: 04 publication; 05 VP/Ad Sales; 03O private join; G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-030 | 03 | 603 | - Terminal states. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-031 | 03 | 604 | - Partial success. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-032 | 03 | 605 | - Failure isolation. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-033 | 03 | 606 | - Controlled cancellation. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-034 | 03 | 607 | - Authorization. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A/B and every owning release; G1,G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-035 | 03 | 608 | - Workspace isolation. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A/B and every owning release; G1,G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-036 | 03 | 609 | - Result persistence. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A technical primitives + each domain slice; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-037 | 03 | 610 | - Retention. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A for import receipt windows; 14 system retention; G1,G8,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-038 | 03 | 611 | - Backward compatibility. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03L and every domain release; 14 closure; G0,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L OLD/NEW incompatibility demonstrated; mandatory stop-before-start with safe admission/deadline window. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 changed SHA requires new approval, strict stop-before-start still mandatory. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-039 | 03 | 613 | Не используй HTTP request lifecycle как источник истины о выполнении бизнес-операции. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A + each domain slice; 14 closure; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-040 | 03 | 615 | Не считать операцию принятой до её надёжной записи. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-A + each domain slice; 14 closure; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-041 | 03 | 617 | Не считай timeout доказательством того, что внешний Telegram-запрос не был выполнен. | IMPLEMENTING | TelegramPrivateChannelJoinJournalService | Реальная PostgreSQL и контролируемый sender | Для приватных приглашений потеря ответа сохраняет блокировку. [№03D](reports/03D.md) №03K owner: 04 publication; 05 VP/Ad Sales; 03O private join; G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-042 | 03 | 619 | Не выполняй blind resend. | IMPLEMENTING | TelegramPrivateChannelJoinJournalService | Реальная PostgreSQL и контролируемый sender | Точная проверка членства уже принятого приватного приглашения без нового Telegram-вступления. [№03D](reports/03D.md) №03K owner: 04 publication; 05 VP/Ad Sales; 03O private join; G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-043 | 03 | 621 | Сохраняй существующие Telegram send journals и per-post atomic claims. | IMPLEMENTING | ScheduledTaskLockService и ScheduledTaskRunnerService | 227 PostgreSQL и publication regressions | Метаданные проверены, full effect fencing требует следующих срезов. [№03A](reports/03A.md) №03K owner: 03L metadata fence → 04/05 domain effects → 14 closure; G0,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L 95 publication suites / 745 PASS, no skipped; existing journals/claims unchanged. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 96 publication/transport suites, 753 passed, no skipped; no deployment. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-044 | 03 | 623 | Используй существующую PostgreSQL-инфраструктуру там, где она подходит. | IMPLEMENTING | | | №03K owner: 03M-A and 14; 17 infra only if evidence; G0,G8,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-045 | 03 | 625 | Не добавляй Redis, BullMQ, отдельные workers или другие платные сервисы без доказанной необходимости. | IMPLEMENTING | | | №03K owner: 03M-A and 14; 17 infra only if evidence; G0,G8,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-046 | 03 | 629 | Проверь и интегрируй все подходящие длительные операции: | IMPLEMENTING | | | №03K owner: 03M-A + each domain slice; 14 closure; G1,G2,G4,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-047 | 03 | 631 | - Ad Sales checkout. | VERIFIED_LOCAL | Checkout operations API, stage store, worker и статус Ad Sales/CRM | Реальные PostgreSQL и Nest HTTP, Chromium с контролируемой HTTP-границей | Одна оплата, восстановление после перезапуска, проверка Telegram без повтора. Production QA и rolling deploy открыты. [№03E](reports/03E-CHECKOUT.md) №03K owner: 05 checkout activation/release; G2,G3,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-048 | 03 | 632 | - Direct VP. | VERIFIED_LOCAL | Direct worker, immutable native admission, owner reconciliation | PostgreSQL, Nest HTTP, публикационные регрессии, Chromium, независимый review | Приём, атомарный черновик, точное время и положительная сверка будущей первой квитанции проверены. Неопределённый результат без независимого доказательства удерживается; production QA/rolling открыты. [№03F](reports/03F-HANDOFF.md) №03K owner: 05 Direct VP activation/release; G2,G3,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-049 | 03 | 633 | - Folder VP. | VERIFIED_LOCAL | Activation receipt/history, durable native preparation, work lease, exact cancellation evidence | Два соединения PostgreSQL, авторский Nest HTTP 202, мобильный Chromium и независимый review | Атомарная квитанция, потеря 202, fencing, исходный sender/chat, cancellation claim и explicit owner proof проверены локально; live Telegram и production rollout открыты. [№03F](reports/03F-HANDOFF.md) №03K owner: 05 Folder VP activation/release; G2,G3,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-050 | 03 | 634 | - Создание и редактирование рекламных размещений. | IMPLEMENTING | Durable checkout covers creation; independent edit audit found missing receipt and local CAS/remote ordering | №03J-A local lifecycle/post/CAS PASS; №03J-B local atomic receipt PASS, 1430 PG / API 4959 / web 2433; independent repeat review | №03J-C link/reconcile local PASS 1442 PG; scoped price receipt UI PASS in Chrome, №03J-D durable existing draft/schedule checkpoint 4570a201, focused 123; manual positive post-deadline native lineage f1af5998 local 1469 PG / 4980 API after retry; automatic bounded lineage + saved-deal UI 60691235 PASS local 1469 PG / 4980 API / 2465 web / Chrome, 331 migrations; PUBLISHED notification parity 4c1d5e40 local 1489 PG/4981 API, SCHEDULED parity 51bb0677 local 1490 PG/4981 API, price-only durable multi-placement 92b8a7aa local 1498 PG/4983 API/2478 web + Chrome; atomic scoped sale description + payment notes receipt 5795c4ca local 10/10 dedicated PG, 1508 publication/4984 API/2490 unique web, Chrome and final review PASS; mixed effects, real rolling/live Telegram and remote edit/reschedule open. STOPPED_BY_USER, not full stage completion. [Отчёт](reports/03-STOP-AUDIT.md) №03K owner: 05 mixed Ad Sales edit/placement lifecycle (REL-005); G2,G3,G4,G5,G6,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-051 | 03 | 635 | - Массовое планирование. | VERIFIED_LOCAL | TelegramPostBatchDispatchReceipt, scoped draft, DB-clock claims, independent publication/delete lanes and journal-aware reconciliation | PostgreSQL 161 suites / 1318 tests; full API 4932, web 2399, independent review | №03G-A/B проверены локально, production rolling drain и live Telegram QA открыты. [Admission](reports/03G-A-MASS-ADMISSION.md), [Execution](reports/03G-B-MASS-EXECUTION.md) №03K owner: 04 mass publication execution; G2,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-052 | 03 | 636 | - Импорт публикаций. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03N publication import completion; G2,G3,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M mixed CREATE/UPDATE ordinary drafts: PostgreSQL 47 API/PG, 8 web, exact revision, partial receipt. Related CREATE/UPDATE groups and drafts, CREATE/UPDATE/ARCHIVE hypotheses and atomic post link replacement; 74 API/PG, 33 web including sync UI and 406 deadline regressions. Inline/root ordinary draft DELETE is atomic, scheduled-after-admission posts are preserved. Hypothesis post assignment replacement with exact scoped membership snapshot passed. Related DELETE, remote replace/schedule and browser E2E open. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-053 | 03 | 637 | - Импорт каналов. | VERIFIED_LOCAL | TelegramChannelImportService, TelegramPublicChannelImportOperationsService, TelegramPrivateChannelImportOperationsService | Изолированная PostgreSQL, Chromium, независимое ревью | Публичный пакет и приватная операция имеют локальные проверки. Одиночный поиск по точному названию теперь использует публичную durable-команду; 47 API/PG, 17 web, desktop/mobile Chrome с реальным Nest/PG, lost HTTP ACK и один POST. [№03C](reports/03C.md), [№03D](reports/03D.md) №03K owner: 03O channel import completion; G2,G3,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M. Initial single backfill records channel, source and four stage checkpoints atomically at admission; bounded failure and cancellation preserve the channel. Broadcast statistics projection shares its checkpoint transaction. 67 API/PG, 22 web, controlled browser stage recovery. Mixed parent accepts public and encrypted private children atomically, no additional worker; 109 API/PG, 24 web, real Chrome desktop/mobile with controlled approval, lost HTTP 202, one parent POST, one join, actor isolation and retention. Initial public post metrics now writes guarded chunk/stage checkpoints on exact account/channel, 124 API/PG + 21 UI. Public/private initial sync now uses five durable stages with exact source and frozen cutoffs, partial failure isolation, guarded chunk records and cancellation. Private approval resumes original membership and erases encrypted capability at channel admission. 29 API/PG, 21 UI. Real desktop/mobile Chrome for both modes with Nest/PG and controlled Telegram verifies one POST after lost HTTP, channel, invite counters, post metrics and broadcast points, actor isolation. Final integration and live production gates open. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-054 | 03 | 638 | - Перепланирование. | IMPLEMENTING | LOCAL atomic receipt + DB-clock fence, native original schedule/source/IDs and exact ACK recovery | PostgreSQL, 95 targeted tests, web receipt/cache 7 tests | №03K owner: 04 ordinary reschedule; 05 VP/Ad Sales reschedule; G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md).  №03M: Ordinary LOCAL browser form passed desktop/mobile, lost response and exact PG readback. Ordinary NATIVE admission and exact late ACK verified in PostgreSQL, including changed-destination refusal and canonical publisher; actual Chrome desktop/mobile lost 202, 18:10 → 10:10, one receipt, exact new IDs. Channel batch durable command and 101 snapshot targets, exact ACK recovery, unknown isolation, actual Chrome desktop/mobile with lost 202 verified. Ad Sales pure LOCAL schedule now uses same transaction for managed post + placement + immutable edit receipt, expected exact post/placement versions and old/new instants, lost ACK exact replay, active claim conflict; actual PG 18:10→10:10, 17 API/PG and 37 UI. Ad Sales NATIVE scoped operation now preserves original receipt and creates fresh protected lineage, exact ACK recovery and unknown cancellation isolation. 12 native PG tests, actual Chrome desktop/Pixel 7 18:10→10:10 after lost 202, one POST, actual card and DB, peer 404, 55 deadline suites/514 PASS. VP pure LOCAL plan/one channel atomic receipt (e0904e75), exact old/new IDs, plan+post revisions, 100 channels, concurrent replay/rollback, real Chrome desktop/Pixel 7 after lost HTTP one POST and actual 10:10 card/PG, actor404; 66 deadline suites/603 and 26 UI suites/113 PASS. VP NATIVE atomic group and canonical ACK projection (2e44ade0), exact receiver/IDs/source, actor history, safe cancel, 20 PG combined, real Chrome desktop/Pixel 7 lost 202 one POST exact plan/post and new ID, 114 UI. Mixed VP bbf7a7df atomic LOCAL/NATIVE and exact late publication lineage, persisted legacy and lifecycle fences; 128 focused API/PG, 115 Web, desktop/Pixel7 lost 202 and two exact persisted schedules. LOCAL Ad Sales browser desktop and Pixel 7 verified after tab-close persistence fix (38925491): lost 202, same receipt, exact saved 10:10 and peer404. Explicit destructive replacement remains open. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-055 | 03 | 639 | - Массовое создание invite links. | VERIFIED_LOCAL | Scoped export receipt, exact target/account, STARTED/UNKNOWN/ACKED, cancel and retry before send | PostgreSQL two workers, late ACK and projection retry, bounded retention, real MTProto pool with controlled responses, desktop/mobile Chrome + Nest/PG | №03K owner: 07 invite-link batch; G2,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md).  Local batch acceptance complete: real Nest 202, browser 503, one POST, successful desktop and partial mobile result after reopening; UNKNOWN and retired command guarded. Production/live and final integrated review remain open. |
| R-03-056 | 03 | 640 | - Синхронизация. | VERIFIED_LOCAL | №03H-A durable public-info receipt/worker, actor scope, DB claims, observation CAS, authenticated MTProto source | PostgreSQL gate 1387, API 4935, web 2402, independent review | Public-info-only workspace UI и CHANNEL API проверены локально. Первоначально mixed sync, per-channel UI и остальные секции были открыты. [Отчёт](reports/03H-A-MANUAL-PUBLIC-INFO.md) №03K owner: 06 manual/automatic sync; G2,G3,G7,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M public info + broadcast stats mixed receipt, single-channel selection and post limit admission, late observation fence. PostgreSQL 30, web 13. Post metrics and older-metrics policy stages support frozen selection/limit, DB watermark, exact source, bounded retries/FloodWait and chunk/terminal checkpoints; 124 API/PG and 21 UI. Historical posts now share the metrics observation watermark, freeze source/window, checkpoint daily aggregates; 101 API/PG and 14 web. Durable audience snapshot and ordered mixed stages now preserve exact progress and unblock next on terminal checkpoint or retry exhaustion. 41 PostgreSQL and 14 UI. Invite sync now uses DB observation watermark and per-link freshness, frozen cutoff, read-only exact source and FloodWait, guarded progress and campaign aggregate. 162 API/PG, 14 UI. Initial HISTORY claim now fenced in public/private import. Managed-post read projection now uses observation watermark and exact post snapshot CAS, guarded scheduled-import group and post writes, exact read-only transport. 61 API/PG/transport. All eight existing stages now use durable admission/worker and ordered per-channel targets. Real PostgreSQL 100 channels/800 stages, 100 due/700 dormant, cancellation and FloodWait. 77 API/PG/transport, 24 UI, 47 publication suites/475 PASS. Chrome desktop/Pixel 7 against real Nest/PostgreSQL and controlled Telegram: lost HTTP 202, one POST, reopen 8/8 and actual persisted effects, actor 404. Production/live gates remain open. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-057 | 03 | 641 | - Аналитические операции. | IMPLEMENTING | Broadcast stats canonical atomic observation + stats-only durable receipt, rolling-safe lane and actual checkpoint | PostgreSQL gate 1424, API 4946, web 2403, independent review | №03H-B-A/B проверены локально. Остальные analytics effects, mixed sync и production QA открыты. [Отчёт](reports/03H-B-B-DURABLE-STATS.md) №03K owner: 06 analytics; 07.2 CRM/market analytics; G2,G7,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-058 | 03 | 642 | - AI Content Generation. | IMPLEMENTING | Manual background run command UUID, retained receipt, UI restore, UNKNOWN paid retry guard | PostgreSQL, API и web | №03K owner: 04.1 AI Content Generation; G2,G3,G6,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M. Возобновление отдельных оплаченных text/image стадий после перезапуска открыто. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-059 | 03 | 643 | - Lead Discovery history. | VERIFIED_LOCAL | Atomic page/outbox, DB-clock lease, exact MTProto/source binding, rolling worker lane, immutable command+generation+AI config+auth, automatic paid proof, actual scoped UI | 11 suites/65 Lead tests, real PG command/auth, API 4959, web 2432, Chrome lost 503/reload, repeat review | Локальный history/automatic slice verified; old HTTP/AI drain, live Telegram и production rolling QA open. Manual AI R-03-058 отдельно. [Отчёт](reports/03I-C-LEAD-HISTORY-UI.md) №03K owner: 07.1 Lead history release + remaining durable Lead; 07.2 CRM; G2,G3,G6,G7,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md).  №03M integrated Lead history and refresh recheck 600978d8: 47 suites/385 PASS across suitable isolated databases. |
| R-03-060 | 03 | 644 | - Groshly AI. | IMPLEMENTING | Groshly turn admission/replay, HTTP disconnect recovery, cancel, partial preview | PostgreSQL и HTTP disconnect, 14 standalone web тестов | №03K owner: 13 Groshly AI; G2,G3,G6,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M. Падение во время ответа провайдера и проверка Web/PWA/Mini App открыты. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-061 | 03 | 645 | - Другие многоэтапные workflows, обнаруженные аудитом. | IMPLEMENTING | Durable all/single Lead source refresh and CRM scheduled queue, exact page and actor/account binding | Lead 47 suites/385 PASS, CRM 95 suites/812 PASS, focused 11 CRM PG, 7 CRM Web, actual Chrome desktop/Pixel7 lost response | №03K owner: 14 cross-workflow inventory; 07.2 CRM long workflows; G0,G7,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md).  №03M 600978d8: Lead refresh verified locally; CRM schedule b16af771 verified locally; CRM initial sync 476c6c01 verified locally (28 PostgreSQL tests, 820 CRM API tests, Chrome desktop and Pixel 7 recovery). Manual AI and other workflows remain open. |
| R-03-062 | 03 | 647 | Обычные короткие атомарные финансовые операции сохраняй синхронными и идемпотентными. | IMPLEMENTING | | | №03K owner: 08–09 short atomic financial operations; 05 local financial/notes edits; G6,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-063 | 03 | 651 | Создай согласованный механизм отображения длительных операций: | IMPLEMENTING | | | №03K owner: 03M-B frontend recovery contract; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-064 | 03 | 653 | - Persistent operation ID. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-065 | 03 | 654 | - Восстановление после reload. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-066 | 03 | 655 | - Восстановление после reconnect. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-067 | 03 | 656 | - Реальный прогресс с backend. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-068 | 03 | 657 | - Состояния ожидания и обработки. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-069 | 03 | 658 | - Выполненные и ошибочные элементы. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-070 | 03 | 659 | - Переход к готовым результатам. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-071 | 03 | 660 | - История активных операций. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-072 | 03 | 661 | - Повтор допустимых неудачных стадий. | IMPLEMENTING | Invite pre-export retry with bounded attempt count, repeat returns original stage | PostgreSQL: concurrent retry, UNKNOWN fails closed | №03K owner: 03M-B contract + each domain workflow owner; G2,G3,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). №03M. Повтор разрешённых стадий остальных операций открыт. [Checkpoint](reports/03M-FUNCTIONAL-COMPLETION.md). |
| R-03-073 | 03 | 662 | - Корректная обработка частичного результата. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-074 | 03 | 664 | Прогресс не должен сбрасываться или искусственно перескакивать. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Подтверждено для черновиков. Остальной объём №03 в работе. [№03B](reports/03B.md) №03K owner: 03M-B frontend recovery + domain slice; G2,G3,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-075 | 03 | 666 | Карточки ВП, рекламы и публикаций должны реально создаваться, а не существовать только в клиентском состоянии. | IMPLEMENTING | | | №03K owner: 04 mass/ordinary publish; 05 VP/Ad Sales; 03N import; G2,G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-076 | 03 | 668 | Не допускай ложного SUCCESS, если Telegram-операции не завершены. | IMPLEMENTING | | | №03K owner: 04 publication; 05 VP/Ad Sales; 03O private join; G4,G5,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). |
| R-03-077 | 03 | 672 | Проверь закрытие браузера в середине каждой критической операции, reload, потерю сети, restart API, конкурентный запуск workers, истечение lease, поздний результат старого worker, частичный ответ Telegram и повторную команду. | IMPLEMENTING | | | №03K owner: every slice and 14 final release QA; G0,G1,G2,G3,G4,G5,G6,G7,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L actual PG and separate OS processes; stale metadata rejection; live Telegram/production QA pending. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 deterministic real adapter/factory/pool regressions; no live Telegram or prod downtime. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |
| R-03-078 | 03 | 674 | Обязательно тестируй настоящую PostgreSQL и пользовательский интерфейс. | IMPLEMENTING | Telegram draft import API и диалог Nexeloq | PostgreSQL, Chromium и web-тесты | Проверены черновики и публичный пакет каналов. Остальной объём №03 в работе. [№03B](reports/03B.md), [№03C](reports/03C.md) №03K owner: every slice and 14 final release QA; G0,G1,G2,G3,G4,G5,G6,G7,G9; [handoff](reports/03K-REQUIREMENTS-HANDOFF.md). 03L disposable real PG; no frontend changes; other original UI requirements unchanged. [03L](reports/03L-SCHEDULER-FENCING.md). 03L.1 isolated real PG and controlled transport; production/UI not tested in this stop. [03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). |

## 03.1

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-03.1-001 | 03.1 | 678 | Рекомендуемая мощность: High. | PENDING | | | |
| R-03.1-002 | 03.1 | 680 | Создай фирменную систему кастомных Telegram-эмодзи Nexeloq. | PENDING | | | |
| R-03.1-003 | 03.1 | 682 | Используй реальные бренд-ассеты, существующие цвета, графические правила и геометрию Nexeloq. | PENDING | | | |
| R-03.1-004 | 03.1 | 684 | Не придумывай новый визуальный бренд. | PENDING | | | |
| R-03.1-005 | 03.1 | 686 | Подготовь ориентировочно 32 семантические иконки: | PENDING | | | |
| R-03.1-006 | 03.1 | 690 | - Новый клиент. | PENDING | | | |
| R-03.1-007 | 03.1 | 691 | - Повторный клиент. | PENDING | | | |
| R-03.1-008 | 03.1 | 692 | - Активный клиент. | PENDING | | | |
| R-03.1-009 | 03.1 | 693 | - Партнёр. | PENDING | | | |
| R-03.1-010 | 03.1 | 694 | - Контакт. | PENDING | | | |
| R-03.1-011 | 03.1 | 695 | - Лид. | PENDING | | | |
| R-03.1-012 | 03.1 | 696 | - Клиенты. | PENDING | | | |
| R-03.1-013 | 03.1 | 697 | - История. | PENDING | | | |
| R-03.1-014 | 03.1 | 701 | - Реклама. | PENDING | | | |
| R-03.1-015 | 03.1 | 702 | - ВП. | PENDING | | | |
| R-03.1-016 | 03.1 | 703 | - Опубликовано. | PENDING | | | |
| R-03.1-017 | 03.1 | 704 | - Запланировано. | PENDING | | | |
| R-03.1-018 | 03.1 | 705 | - Черновики. | PENDING | | | |
| R-03.1-019 | 03.1 | 706 | - Просмотры. | PENDING | | | |
| R-03.1-020 | 03.1 | 707 | - Канал. | PENDING | | | |
| R-03.1-021 | 03.1 | 708 | - Сеть. | PENDING | | | |
| R-03.1-022 | 03.1 | 712 | - Финансы. | PENDING | | | |
| R-03.1-023 | 03.1 | 713 | - Доход. | PENDING | | | |
| R-03.1-024 | 03.1 | 714 | - Расход. | PENDING | | | |
| R-03.1-025 | 03.1 | 715 | - Аналитика. | PENDING | | | |
| R-03.1-026 | 03.1 | 716 | - Рост. | PENDING | | | |
| R-03.1-027 | 03.1 | 717 | - Падение. | PENDING | | | |
| R-03.1-028 | 03.1 | 718 | - Оплата. | PENDING | | | |
| R-03.1-029 | 03.1 | 719 | - Ссылка. | PENDING | | | |
| R-03.1-030 | 03.1 | 723 | - Успешно. | PENDING | | | |
| R-03.1-031 | 03.1 | 724 | - Ошибка. | PENDING | | | |
| R-03.1-032 | 03.1 | 725 | - Внимание. | PENDING | | | |
| R-03.1-033 | 03.1 | 726 | - Ожидание. | PENDING | | | |
| R-03.1-034 | 03.1 | 727 | - Синхронизация. | PENDING | | | |
| R-03.1-035 | 03.1 | 728 | - Парсинг. | PENDING | | | |
| R-03.1-036 | 03.1 | 729 | - Уведомление. | PENDING | | | |
| R-03.1-037 | 03.1 | 730 | - Автоматизация. | PENDING | | | |
| R-03.1-038 | 03.1 | 732 | Проверь актуальные требования Telegram к форматам и custom emoji packs. | PENDING | | | |
| R-03.1-039 | 03.1 | 734 | Создай реальные графические ассеты, а не только enum со стандартными emoji. | PENDING | | | |
| R-03.1-040 | 03.1 | 736 | Подготовь централизованный semantic registry: | PENDING | | | |
| R-03.1-041 | 03.1 | 738 | - Semantic key. | PENDING | | | |
| R-03.1-042 | 03.1 | 739 | - Telegram custom_emoji_id. | PENDING | | | |
| R-03.1-043 | 03.1 | 740 | - Unicode fallback. | PENDING | | | |
| R-03.1-044 | 03.1 | 741 | - Назначение. | PENDING | | | |
| R-03.1-045 | 03.1 | 742 | - Цветовая семантика. | PENDING | | | |
| R-03.1-046 | 03.1 | 744 | Переиспользуй существующую emoji architecture, ResolvedEmoji и IconAvatar там, где они подходят. | PENDING | | | |
| R-03.1-047 | 03.1 | 746 | Не создавай параллельную frontend-систему иконок. | PENDING | | | |
| R-03.1-048 | 03.1 | 748 | Проверь фактические permissions отправителей, Telegram Premium и другие действующие ограничения Bot API. | PENDING | | | |
| R-03.1-049 | 03.1 | 750 | Публикация реального emoji pack выполняется при наличии необходимого доступа и разрешения. | PENDING | | | |
| R-03.1-050 | 03.1 | 752 | Если Telegram не позволяет отправить custom emoji, сообщение должно корректно отправиться со стандартным fallback без потери данных. | PENDING | | | |
| R-03.1-051 | 03.1 | 754 | Создай единый Telegram report renderer для: | PENDING | | | |
| R-03.1-052 | 03.1 | 756 | - Publications. | PENDING | | | |
| R-03.1-053 | 03.1 | 757 | - AI Content. | PENDING | | | |
| R-03.1-054 | 03.1 | 758 | - Lead Discovery. | PENDING | | | |
| R-03.1-055 | 03.1 | 759 | - Ad Sales. | PENDING | | | |
| R-03.1-056 | 03.1 | 760 | - VP. | PENDING | | | |
| R-03.1-057 | 03.1 | 761 | - Finance. | PENDING | | | |
| R-03.1-058 | 03.1 | 762 | - Analytics. | PENDING | | | |
| R-03.1-059 | 03.1 | 763 | - Background Operations. | PENDING | | | |
| R-03.1-060 | 03.1 | 764 | - System notifications. | PENDING | | | |
| R-03.1-061 | 03.1 | 765 | - Telegram bots. | PENDING | | | |
| R-03.1-062 | 03.1 | 767 | Цель — компактные, визуально различимые отчёты, где семантические иконки заменяют повторяющиеся слова. | PENDING | | | |
| R-03.1-063 | 03.1 | 769 | Не заменяй важные предупреждения исключительно цветом или непонятной иконкой. | PENDING | | | |
| R-03.1-064 | 03.1 | 771 | Учитывай Telegram message limits, escaping, localization и большие мультиканальные отчёты. | PENDING | | | |

## 04

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-04-001 | 04 | 775 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-04-002 | 04 | 777 | Приоритет: P0. | PENDING | | | |
| R-04-003 | 04 | 779 | Полностью стабилизируй публикационный контур. | PENDING | | | |
| R-04-004 | 04 | 781 | Исследуй существующие механизмы: | PENDING | | | |
| R-04-005 | 04 | 783 | - Native scheduling. | PENDING | | | |
| R-04-006 | 04 | 784 | - LOCAL scheduling. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-007 | 04 | 785 | - Batch scheduling. | PENDING | | | |
| R-04-008 | 04 | 786 | - ManagedPost. | PENDING | | | |
| R-04-009 | 04 | 787 | - Send journals. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-010 | 04 | 788 | - Identity reconciliation. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-011 | 04 | 789 | - Native replacement. | PENDING | | | |
| R-04-012 | 04 | 790 | - Delivery claims. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-013 | 04 | 791 | - Publication recovery. | PENDING | | | |
| R-04-014 | 04 | 793 | Сохрани независимые publication-critical lanes. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-015 | 04 | 795 | Аналитика, синхронизация, AI-генерация, CRM, удаление и уведомления не должны блокировать отправку рекламы и ВП в установленный срок. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-016 | 04 | 799 | Исправь пользовательский workflow перепланирования канала. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-017 | 04 | 801 | Требуемое поведение: | PENDING | | | |
| R-04-018 | 04 | 803 | - Найти запланированные публикации выбранного канала. | PENDING | | | |
| R-04-019 | 04 | 804 | - Проверить их реальное состояние в Telegram. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-020 | 04 | 805 | - Безопасно отменить соответствующие старые native schedules. | PENDING | | | |
| R-04-021 | 04 | 806 | - Подтвердить отмену конкретных Telegram message IDs. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-022 | 04 | 807 | - Сформировать новое расписание. | PENDING | | | |
| R-04-023 | 04 | 808 | - Запланировать публикации заново. | PENDING | | | |
| R-04-024 | 04 | 809 | - Подтвердить принятие нового расписания. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-025 | 04 | 810 | - Сохранить результат каждой публикации. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-026 | 04 | 811 | - Показать общий persisted progress. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-027 | 04 | 813 | Не отменяй чужие публикации или не относящиеся к операции сообщения. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-028 | 04 | 815 | Если обычная публикация должна была выйти, но доказанно не вышла и больше не запланирована в Telegram, переводи её в черновики согласно безопасной политике восстановления. | PENDING | | | |
| R-04-029 | 04 | 817 | Если состояние неопределённое, сначала выполняй reconciliation. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-030 | 04 | 819 | Не отправляй возможные дубликаты. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-031 | 04 | 821 | Не применяй обычную draft recovery policy к revenue-critical рекламе и ВП без отдельной бизнес-логики. | PENDING | | | |
| R-04-032 | 04 | 825 | Добавь ежедневный отчёт о фактическом выходе публикаций. | PENDING | | | |
| R-04-033 | 04 | 827 | По умолчанию используй существующую настроенную Telegram-группу системных уведомлений. | PENDING | | | |
| R-04-034 | 04 | 829 | Не запрашивай повторную настройку группы, если корректное подключение уже существует. | PENDING | | | |
| R-04-035 | 04 | 831 | Отчёт должен включать: | PENDING | | | |
| R-04-036 | 04 | 833 | - Дату. | PENDING | | | |
| R-04-037 | 04 | 834 | - Количество проверенных каналов. | PENDING | | | |
| R-04-038 | 04 | 835 | - Общее количество запланированных публикаций. | PENDING | | | |
| R-04-039 | 04 | 836 | - Общее количество подтверждённых публикаций. | PENDING | | | |
| R-04-040 | 04 | 837 | - Список каналов с их собственными emoji. | PENDING | | | |
| R-04-041 | 04 | 838 | - Для каждого канала: вышло X из Y. | PENDING | | | |
| R-04-042 | 04 | 839 | - Отдельную группу успешных каналов. | PENDING | | | |
| R-04-043 | 04 | 840 | - Отдельную группу проблемных каналов. | PENDING | | | |
| R-04-044 | 04 | 841 | - Красный семантический статус проблем. | PENDING | | | |
| R-04-045 | 04 | 842 | - Различие между подтверждённо отсутствующей публикацией и публикацией без локального подтверждения. | PENDING | | | |
| R-04-046 | 04 | 843 | - Ссылку на подробности. | PENDING | | | |
| R-04-047 | 04 | 845 | Используй custom emoji registry из №03.1. | PENDING | | | |
| R-04-048 | 04 | 847 | Один агрегированный отчёт по workspace, а не отдельное уведомление на каждый канал. | PENDING | | | |
| R-04-049 | 04 | 849 | Поддержи десятки и сотни каналов. | PENDING | | | |
| R-04-050 | 04 | 851 | Не скрывай ошибки Telegram за формально успешным статусом. | PENDING | | | |
| R-04-051 | 04 | 855 | Разберись с историческими MISSING и RUNNING. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-052 | 04 | 857 | Не удаляй их ради красивых метрик. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |
| R-04-053 | 04 | 859 | Определи безопасную lifecycle и retention policy. | PENDING | | | |
| R-04-054 | 04 | 861 | Обеспечь справедливую обработку свежих и исторических записей без starvation и FloodWait storms. | IMPLEMENTING | | | Локальные срезы и открытые gates в [отчёте №04](reports/04-PUBLICATION-RELIABILITY.md). |

## 04.1

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-04.1-001 | 04.1 | 865 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-04.1-002 | 04.1 | 867 | Переработай существующий AI Posting Autopilot. | PENDING | | | |
| R-04.1-003 | 04.1 | 869 | Пользователь не хочет получать ежедневные отчёты о том, что система сгенерировала только часть необходимого контента. | PENDING | | | |
| R-04.1-004 | 04.1 | 871 | Система должна за один полноценный автономный цикл обеспечить требуемый запас черновиков и заполнить расписание. | PENDING | | | |
| R-04.1-005 | 04.1 | 875 | В предыдущем аудите обнаружен прогон: | PENDING | | | |
| R-04.1-006 | 04.1 | 877 | - Запрошено 36 генераций. | PENDING | | | |
| R-04.1-007 | 04.1 | 878 | - Сохранено 8 публикаций. | PENDING | | | |
| R-04.1-008 | 04.1 | 879 | - 20 несохранённых публикаций имели готовый текст, но не имели изображения. | PENDING | | | |
| R-04.1-009 | 04.1 | 880 | - 165 связанных AI operations имели статус SUCCEEDED. | PENDING | | | |
| R-04.1-010 | 04.1 | 881 | - Успешные публикации: $0.235487535. | PENDING | | | |
| R-04.1-011 | 04.1 | 882 | - Публикации с ошибками: $0.65346268. | PENDING | | | |
| R-04.1-012 | 04.1 | 883 | - Планирование: $0.03869655. | PENDING | | | |
| R-04.1-013 | 04.1 | 884 | - Всего: $0.927646765. | PENDING | | | |
| R-04.1-014 | 04.1 | 886 | Около 70,44% расходов было отнесено к неуспешным публикациям. | PENDING | | | |
| R-04.1-015 | 04.1 | 888 | Устрани REL-010. | PENDING | | | |
| R-04.1-016 | 04.1 | 890 | Не считай все эти расходы безвозвратно потерянными, пока не проверишь сохранённые результаты. | PENDING | | | |
| R-04.1-017 | 04.1 | 894 | 1. Определить фактическое состояние расписания. | PENDING | | | |
| R-04.1-018 | 04.1 | 895 | 2. Определить существующий запас готовых черновиков. | PENDING | | | |
| R-04.1-019 | 04.1 | 896 | 3. Использовать старые подходящие черновики для заполнения свободных слотов. | PENDING | | | |
| R-04.1-020 | 04.1 | 897 | 4. Рассчитать полный дефицит. | PENDING | | | |
| R-04.1-021 | 04.1 | 898 | 5. Сгенерировать весь необходимый объём за одну durable operation. | PENDING | | | |
| R-04.1-022 | 04.1 | 899 | 6. Выполнить валидацию. | PENDING | | | |
| R-04.1-023 | 04.1 | 900 | 7. Сохранить успешные результаты. | PENDING | | | |
| R-04.1-024 | 04.1 | 901 | 8. Повторить только неудачные стадии. | PENDING | | | |
| R-04.1-025 | 04.1 | 902 | 9. Достичь целевого запаса в пределах настроенного бюджета и лимитов. | PENDING | | | |
| R-04.1-026 | 04.1 | 903 | 10. Отправить один итоговый агрегированный отчёт. | PENDING | | | |
| R-04.1-027 | 04.1 | 905 | Одна пакетная операция может содержать несколько ограниченных AI-запросов. | PENDING | | | |
| R-04.1-028 | 04.1 | 907 | Не требуй, чтобы весь контент генерировался одним огромным запросом. | PENDING | | | |
| R-04.1-029 | 04.1 | 911 | - Минимальный запас. | PENDING | | | |
| R-04.1-030 | 04.1 | 912 | - Целевой запас. | PENDING | | | |
| R-04.1-031 | 04.1 | 913 | - Горизонт расписания. | PENDING | | | |
| R-04.1-032 | 04.1 | 914 | - Количество публикаций. | PENDING | | | |
| R-04.1-033 | 04.1 | 915 | - Рубрики. | PENDING | | | |
| R-04.1-034 | 04.1 | 916 | - Стиль. | PENDING | | | |
| R-04.1-035 | 04.1 | 917 | - Контентные инструкции. | PENDING | | | |
| R-04.1-036 | 04.1 | 918 | - Язык. | PENDING | | | |
| R-04.1-037 | 04.1 | 919 | - Форматы. | PENDING | | | |
| R-04.1-038 | 04.1 | 920 | - Image generation settings. | PENDING | | | |
| R-04.1-039 | 04.1 | 921 | - AI budget. | PENDING | | | |
| R-04.1-040 | 04.1 | 922 | - Retry limits. | PENDING | | | |
| R-04.1-041 | 04.1 | 924 | Пополнение должно запускаться при достижении минимального порога, а не ежедневно без необходимости. | PENDING | | | |
| R-04.1-042 | 04.1 | 926 | Проверять состояние можно без ежедневного уведомления. | PENDING | | | |
| R-04.1-043 | 04.1 | 930 | - Сохраняй готовые тексты. | PENDING | | | |
| R-04.1-044 | 04.1 | 931 | - Сохраняй готовые изображения. | PENDING | | | |
| R-04.1-045 | 04.1 | 932 | - Сохраняй результаты планирования. | PENDING | | | |
| R-04.1-046 | 04.1 | 933 | - Переиспользуй оплаченные успешные стадии. | PENDING | | | |
| R-04.1-047 | 04.1 | 934 | - Не генерируй повторно весь пост из-за сбоя одной стадии. | PENDING | | | |
| R-04.1-048 | 04.1 | 935 | - Восстанавливай процесс после restart. | PENDING | | | |
| R-04.1-049 | 04.1 | 936 | - Защищай от параллельных дублирующих циклов одного канала. | PENDING | | | |
| R-04.1-050 | 04.1 | 937 | - Учитывай реальные AI costs. | PENDING | | | |
| R-04.1-051 | 04.1 | 938 | - Соблюдай ограничения бюджета. | PENDING | | | |
| R-04.1-052 | 04.1 | 939 | - Защищай от бесконечных retries. | PENDING | | | |
| R-04.1-053 | 04.1 | 943 | - Не повторять одинаковые темы и тексты. | PENDING | | | |
| R-04.1-054 | 04.1 | 944 | - Не создавать очевидно дублирующиеся публикации. | PENDING | | | |
| R-04.1-055 | 04.1 | 945 | - Соблюдать индивидуальный стиль канала. | PENDING | | | |
| R-04.1-056 | 04.1 | 946 | - Учитывать существующую историю контента. | PENDING | | | |
| R-04.1-057 | 04.1 | 947 | - Валидировать результат перед планированием. | PENDING | | | |
| R-04.1-058 | 04.1 | 951 | Система должна корректно работать для нескольких каналов одновременно. | PENDING | | | |
| R-04.1-059 | 04.1 | 953 | - Один родительский цикл. | PENDING | | | |
| R-04.1-060 | 04.1 | 954 | - Отдельный persisted progress каждого канала. | PENDING | | | |
| R-04.1-061 | 04.1 | 955 | - Ограниченная параллельность. | PENDING | | | |
| R-04.1-062 | 04.1 | 956 | - Независимость ошибок. | PENDING | | | |
| R-04.1-063 | 04.1 | 957 | - Приоритет каналов с заканчивающимся контентом. | PENDING | | | |
| R-04.1-064 | 04.1 | 958 | - Индивидуальные бюджеты и инструкции. | PENDING | | | |
| R-04.1-065 | 04.1 | 959 | - Общий бюджетный контроль. | PENDING | | | |
| R-04.1-066 | 04.1 | 960 | - Recovery только незавершённых элементов. | PENDING | | | |
| R-04.1-067 | 04.1 | 961 | - Отсутствие дублирующихся циклов. | PENDING | | | |
| R-04.1-068 | 04.1 | 965 | Один отчёт по всем каналам. | PENDING | | | |
| R-04.1-069 | 04.1 | 967 | Верхняя сводка: | PENDING | | | |
| R-04.1-070 | 04.1 | 969 | - Обработано каналов. | PENDING | | | |
| R-04.1-071 | 04.1 | 970 | - Запрошено публикаций. | PENDING | | | |
| R-04.1-072 | 04.1 | 971 | - Успешно сгенерировано. | PENDING | | | |
| R-04.1-073 | 04.1 | 972 | - Запланировано. | PENDING | | | |
| R-04.1-074 | 04.1 | 973 | - Общие расходы. | PENDING | | | |
| R-04.1-075 | 04.1 | 974 | - Количество ошибок. | PENDING | | | |
| R-04.1-076 | 04.1 | 976 | Отдельные группы: | PENDING | | | |
| R-04.1-077 | 04.1 | 978 | - Целевой запас достигнут. | PENDING | | | |
| R-04.1-078 | 04.1 | 979 | - Частичное выполнение. | PENDING | | | |
| R-04.1-079 | 04.1 | 980 | - Требуют внимания. | PENDING | | | |
| R-04.1-080 | 04.1 | 981 | - Пополнение не требовалось. | PENDING | | | |
| R-04.1-081 | 04.1 | 983 | По каждому каналу: | PENDING | | | |
| R-04.1-082 | 04.1 | 985 | - Emoji и название. | PENDING | | | |
| R-04.1-083 | 04.1 | 986 | - Сгенерировано X/Y. | PENDING | | | |
| R-04.1-084 | 04.1 | 987 | - Запланировано +X. | PENDING | | | |
| R-04.1-085 | 04.1 | 988 | - Запас черновиков. | PENDING | | | |
| R-04.1-086 | 04.1 | 989 | - Запас в днях. | PENDING | | | |
| R-04.1-087 | 04.1 | 990 | - Расходы. | PENDING | | | |
| R-04.1-088 | 04.1 | 991 | - Краткая причина ошибки, если она есть. | PENDING | | | |
| R-04.1-089 | 04.1 | 993 | Общие расходы разделяются на: | PENDING | | | |
| R-04.1-090 | 04.1 | 995 | - Успешную генерацию. | PENDING | | | |
| R-04.1-091 | 04.1 | 996 | - Неудачные стадии. | PENDING | | | |
| R-04.1-092 | 04.1 | 997 | - Планирование. | PENDING | | | |
| R-04.1-093 | 04.1 | 998 | - Общую стоимость. | PENDING | | | |
| R-04.1-094 | 04.1 | 1000 | Используй фирменные custom emoji. | PENDING | | | |
| R-04.1-095 | 04.1 | 1002 | При большом количестве каналов отправляй компактную сводку и ссылку на полную детализацию. | PENDING | | | |
| R-04.1-096 | 04.1 | 1004 | Не отправляй множество уведомлений без полезной новой информации. | PENDING | | | |

## 05

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-05-001 | 05 | 1008 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-05-002 | 05 | 1010 | Приоритет: P0/P1. | PENDING | | | |
| R-05-003 | 05 | 1012 | Стабилизируй весь lifecycle рекламы и ВП. | PENDING | | | |
| R-05-004 | 05 | 1014 | Проверь: | PENDING | | | |
| R-05-005 | 05 | 1016 | - Создание. | PENDING | | | |
| R-05-006 | 05 | 1017 | - Checkout. | PENDING | | | |
| R-05-007 | 05 | 1018 | - Бронирование. | PENDING | | | |
| R-05-008 | 05 | 1019 | - Редактирование. | PENDING | | | |
| R-05-009 | 05 | 1020 | - Перенос. | PENDING | | | |
| R-05-010 | 05 | 1021 | - Отмену. | PENDING | | | |
| R-05-011 | 05 | 1022 | - Публикацию. | PENDING | | | |
| R-05-012 | 05 | 1023 | - Удаление. | PENDING | | | |
| R-05-013 | 05 | 1024 | - Продление. | PENDING | | | |
| R-05-014 | 05 | 1025 | - Финансовые связи. | PENDING | | | |
| R-05-015 | 05 | 1026 | - Invite links. | PENDING | | | |
| R-05-016 | 05 | 1027 | - Analytics capture. | PENDING | | | |
| R-05-017 | 05 | 1028 | - Notifications. | PENDING | | | |
| R-05-018 | 05 | 1030 | Используй durable operations из №03. | PENDING | | | |
| R-05-019 | 05 | 1034 | Пользователь создал ВП на 18:10. | PENDING | | | |
| R-05-020 | 05 | 1036 | Затем изменил время на 10:10 и сохранил. | PENDING | | | |
| R-05-021 | 05 | 1038 | Интерфейс показал правильное новое время, но Telegram-публикация не вышла в 10:10. | PENDING | | | |
| R-05-022 | 05 | 1040 | Устрани REL-005. | PENDING | | | |
| R-05-023 | 05 | 1042 | Backend, business record, ManagedPost и фактическое Telegram-расписание должны быть согласованы. | PENDING | | | |
| R-05-024 | 05 | 1044 | Не показывай успешное сохранение расписания, если внешний результат остался неподтверждённым. | PENDING | | | |
| R-05-025 | 05 | 1048 | - Принятый UTC instant и целевые каналы являются delivery contract. | PENDING | | | |
| R-05-026 | 05 | 1049 | - Не допускай задержки из-за аналитики. | PENDING | | | |
| R-05-027 | 05 | 1050 | - Не допускай пропуска части каналов после закрытия телефона. | PENDING | | | |
| R-05-028 | 05 | 1051 | - Не допускай дубликатов. | PENDING | | | |
| R-05-029 | 05 | 1052 | - Не теряй карточки сделок. | PENDING | | | |
| R-05-030 | 05 | 1053 | - Не теряй связи с Telegram. | PENDING | | | |
| R-05-031 | 05 | 1054 | - Учитывай partial success. | PENDING | | | |
| R-05-032 | 05 | 1055 | - Обрабатывай remote uncertainty. | PENDING | | | |
| R-05-033 | 05 | 1056 | - Восстанавливай незавершённые операции. | PENDING | | | |
| R-05-034 | 05 | 1058 | Проверь direct VP и folder VP отдельно. | PENDING | | | |
| R-05-035 | 05 | 1060 | Убедись, что изменения не повреждают финансовую модель, выпущенную в №01. | PENDING | | | |
| R-05-036 | 05 | 1062 | Рекламные оплаты, даты размещений, allocations и денежные балансы должны оставаться согласованными. | PENDING | | | |

## 06

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-06-001 | 06 | 1066 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-06-002 | 06 | 1068 | Исправь актуальность и корректность аналитики. | PENDING | | | |
| R-06-003 | 06 | 1070 | Обязательные области: | PENDING | | | |
| R-06-004 | 06 | 1072 | - Рекламные кампании. | PENDING | | | |
| R-06-005 | 06 | 1073 | - ВП. | PENDING | | | |
| R-06-006 | 06 | 1074 | - Аналитика публикаций. | PENDING | | | |
| R-06-007 | 06 | 1075 | - Просмотры. | PENDING | | | |
| R-06-008 | 06 | 1076 | - Invite links. | PENDING | | | |
| R-06-009 | 06 | 1077 | - Заявки на вступление. | PENDING | | | |
| R-06-010 | 06 | 1078 | - Карточка канала. | PENDING | | | |
| R-06-011 | 06 | 1079 | - Карточка сети. | PENDING | | | |
| R-06-012 | 06 | 1080 | - Network Dynamics. | PENDING | | | |
| R-06-013 | 06 | 1081 | - Dashboard. | PENDING | | | |
| R-06-014 | 06 | 1082 | - Broadcast statistics. | PENDING | | | |
| R-06-015 | 06 | 1083 | - Attribution. | PENDING | | | |
| R-06-016 | 06 | 1087 | Подтверждённое расхождение: | PENDING | | | |
| R-06-017 | 06 | 1089 | - Средние просмотры одного поста по сети — приблизительно 1 000. | PENDING | | | |
| R-06-018 | 06 | 1090 | - Сумма средних 24-часовых просмотров отдельных каналов — приблизительно 6–8 тысяч. | PENDING | | | |
| R-06-019 | 06 | 1092 | Production-примеры: | PENDING | | | |
| R-06-020 | 06 | 1094 | - 28 ноября: 1 017 против 6 362. | PENDING | | | |
| R-06-021 | 06 | 1095 | - 30 ноября: 1 054 против 7 138. | PENDING | | | |
| R-06-022 | 06 | 1096 | - 1 декабря: 938 против 7 111. | PENDING | | | |
| R-06-023 | 06 | 1097 | - 3 декабря: 822 против 6 198. | PENDING | | | |
| R-06-024 | 06 | 1099 | Устрани REL-009. | PENDING | | | |
| R-06-025 | 06 | 1101 | Раздели метрики: | PENDING | | | |
| R-06-026 | 06 | 1103 | - Среднее по публикациям. | PENDING | | | |
| R-06-027 | 06 | 1104 | - Суммарная ожидаемая аудитория сети. | PENDING | | | |
| R-06-028 | 06 | 1105 | - Сумма средних просмотров каналов. | PENDING | | | |
| R-06-029 | 06 | 1106 | - Средневзвешенное значение. | PENDING | | | |
| R-06-030 | 06 | 1107 | - Общие просмотры. | PENDING | | | |
| R-06-031 | 06 | 1108 | - Просмотры за первые 24 часа. | PENDING | | | |
| R-06-032 | 06 | 1110 | Не исправляй проблему произвольным умножением. | PENDING | | | |
| R-06-033 | 06 | 1112 | Пользовательский показатель суммарной аудитории сети должен отображать корректную сумму сопоставимых показателей отдельных каналов. | PENDING | | | |
| R-06-034 | 06 | 1114 | Явно показывай название и семантику каждой метрики. | PENDING | | | |
| R-06-035 | 06 | 1116 | Отсутствующие snapshots не равны нулю. | PENDING | | | |
| R-06-036 | 06 | 1120 | Проверь актуальность данных по рекламе, ВП, заявкам, каналам и сетям. | PENDING | | | |
| R-06-037 | 06 | 1122 | Устрани: | PENDING | | | |
| R-06-038 | 06 | 1124 | - Stale data. | PENDING | | | |
| R-06-039 | 06 | 1125 | - Неправильные связи. | PENDING | | | |
| R-06-040 | 06 | 1126 | - Пропущенные sync operations. | PENDING | | | |
| R-06-041 | 06 | 1127 | - Некорректные date ranges. | PENDING | | | |
| R-06-042 | 06 | 1128 | - Ошибки timezone. | PENDING | | | |
| R-06-043 | 06 | 1129 | - Неправильную агрегацию. | PENDING | | | |
| R-06-044 | 06 | 1130 | - Избыточное кеширование. | PENDING | | | |
| R-06-045 | 06 | 1131 | - Несогласованную query invalidation. | PENDING | | | |
| R-06-046 | 06 | 1133 | Используй реальные read-only данные Neon для сверки формул. | PENDING | | | |

## 07

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-07-001 | 07 | 1137 | Рекомендуемая мощность: High. | PENDING | | | |
| R-07-002 | 07 | 1139 | Добавь автоматическую генерацию invite links и названий кампаний. | PENDING | | | |
| R-07-003 | 07 | 1141 | Пользователь не должен вручную придумывать одинаковые названия для каждой операции. | PENDING | | | |
| R-07-004 | 07 | 1145 | Автоматически формируй название по принципу: | PENDING | | | |
| R-07-005 | 07 | 1147 | день/месяц // партнёр // ожидаемые просмотры | PENDING | | | |
| R-07-006 | 07 | 1149 | Используй: | PENDING | | | |
| R-07-007 | 07 | 1151 | - Реальную дату размещения. | PENDING | | | |
| R-07-008 | 07 | 1152 | - Название партнёра. | PENDING | | | |
| R-07-009 | 07 | 1153 | - Актуальную оценку просмотров. | PENDING | | | |
| R-07-010 | 07 | 1154 | - Количество размещений. | PENDING | | | |
| R-07-011 | 07 | 1155 | - Направление ВП. | PENDING | | | |
| R-07-012 | 07 | 1157 | Если ожидаемый объём просмотров распределяется между несколькими promo placements, корректно распределяй его между создаваемыми ссылками. | PENDING | | | |
| R-07-013 | 07 | 1159 | Если один канал партнёра размещается несколько раз, учитывай соответствующее умножение ожидаемых просмотров. | PENDING | | | |
| R-07-014 | 07 | 1161 | Уточни формулу на основании фактической модели прямого и folder VP. | PENDING | | | |
| R-07-015 | 07 | 1163 | Не учитывай один placement несколько раз. | PENDING | | | |
| R-07-016 | 07 | 1167 | Используй тот же принцип для: | PENDING | | | |
| R-07-017 | 07 | 1169 | - Названий рекламных кампаний. | PENDING | | | |
| R-07-018 | 07 | 1170 | - Invite links каждого собственного канала. | PENDING | | | |
| R-07-019 | 07 | 1171 | - Названий кампаний внутри Ads Bot. | PENDING | | | |
| R-07-020 | 07 | 1173 | Переиспользуй существующие Link generation workflows. | PENDING | | | |
| R-07-021 | 07 | 1175 | Названия и ссылки должны создаваться автоматически, но пользователь может вручную переопределить название. | PENDING | | | |
| R-07-022 | 07 | 1177 | Не перезаписывай явно изменённое пользователем значение. | PENDING | | | |
| R-07-023 | 07 | 1179 | Отсутствие аналитики должно приводить к понятному состоянию неизвестной оценки, а не выдуманным просмотрам. | PENDING | | | |

## 07.1

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-07.1-001 | 07.1 | 1183 | Рекомендуемая мощность: Max. | PENDING | | | |
| R-07.1-002 | 07.1 | 1185 | Необходимо превратить существующий Lead Discovery в реально полезный автономный инструмент поиска рекламодателей. | PENDING | | | |
| R-07.1-003 | 07.1 | 1187 | Сейчас пользователь вынужден вручную искать клиентов, которые покупают рекламу в других каналах. | PENDING | | | |
| R-07.1-004 | 07.1 | 1189 | Не создавай новый модуль с нуля, если существующая инфраструктура подходит. | PENDING | | | |
| R-07.1-005 | 07.1 | 1191 | Изучи: | PENDING | | | |
| R-07.1-006 | 07.1 | 1193 | - TelegramLeadSource. | PENDING | | | |
| R-07.1-007 | 07.1 | 1194 | - TelegramLeadObservation. | PENDING | | | |
| R-07.1-008 | 07.1 | 1195 | - TelegramLeadCandidate. | PENDING | | | |
| R-07.1-009 | 07.1 | 1196 | - TelegramAdvertiser. | PENDING | | | |
| R-07.1-010 | 07.1 | 1197 | - LeadMonitorService. | PENDING | | | |
| R-07.1-011 | 07.1 | 1198 | - LeadAnalysisExecutor. | PENDING | | | |
| R-07.1-012 | 07.1 | 1199 | - LeadCrmLinkerService. | PENDING | | | |
| R-07.1-013 | 07.1 | 1200 | - LeadHistoryWorker. | PENDING | | | |
| R-07.1-014 | 07.1 | 1201 | - LeadReconciliationService. | PENDING | | | |
| R-07.1-015 | 07.1 | 1202 | - Reciprocity detection. | PENDING | | | |
| R-07.1-016 | 07.1 | 1203 | - LeadSourceForm. | PENDING | | | |
| R-07.1-017 | 07.1 | 1204 | - Существующие scheduler, retention и notifications. | PENDING | | | |
| R-07.1-018 | 07.1 | 1208 | Главная пользовательская форма: | PENDING | | | |
| R-07.1-019 | 07.1 | 1210 | - Одно поле со ссылкой на Telegram-канал. | PENDING | | | |
| R-07.1-020 | 07.1 | 1211 | - Кнопка добавления. | PENDING | | | |
| R-07.1-021 | 07.1 | 1213 | После ввода ссылки система самостоятельно: | PENDING | | | |
| R-07.1-022 | 07.1 | 1215 | - Определяет канал. | PENDING | | | |
| R-07.1-023 | 07.1 | 1216 | - Получает доступные метаданные. | PENDING | | | |
| R-07.1-024 | 07.1 | 1217 | - Проверяет доступ. | PENDING | | | |
| R-07.1-025 | 07.1 | 1218 | - Выбирает подходящее существующее подключение, если это разрешено. | PENDING | | | |
| R-07.1-026 | 07.1 | 1219 | - Запускает мониторинг. | PENDING | | | |
| R-07.1-027 | 07.1 | 1221 | Убери ненужные технические настройки из основного интерфейса. | PENDING | | | |
| R-07.1-028 | 07.1 | 1223 | Обязательные permissions, согласия и authorization checks сохраняются. | PENDING | | | |
| R-07.1-029 | 07.1 | 1225 | Поддержи массовое добавление списка каналов. | PENDING | | | |
| R-07.1-030 | 07.1 | 1229 | - Мониторинг новых публикаций. | PENDING | | | |
| R-07.1-031 | 07.1 | 1230 | - Event-driven ingestion, где доступно. | PENDING | | | |
| R-07.1-032 | 07.1 | 1231 | - Дозагрузка пропущенных событий. | PENDING | | | |
| R-07.1-033 | 07.1 | 1232 | - Ограниченный импорт истории. | PENDING | | | |
| R-07.1-034 | 07.1 | 1233 | - Persistent checkpoints. | PENDING | | | |
| R-07.1-035 | 07.1 | 1234 | - Дедупликация. | PENDING | | | |
| R-07.1-036 | 07.1 | 1235 | - Recovery после restart. | PENDING | | | |
| R-07.1-037 | 07.1 | 1236 | - Bounded concurrency. | PENDING | | | |
| R-07.1-038 | 07.1 | 1237 | - FloodWait handling. | PENDING | | | |
| R-07.1-039 | 07.1 | 1238 | - Ограничение запросов. | PENDING | | | |
| R-07.1-040 | 07.1 | 1239 | - Retention policy. | PENDING | | | |
| R-07.1-041 | 07.1 | 1241 | Не ограничивай сбор данных одним запросом в сутки, если краткосрочные рекламные публикации могут быть удалены раньше. | PENDING | | | |
| R-07.1-042 | 07.1 | 1243 | Отчёт может быть ежедневным, но сбор должен учитывать жизненный цикл публикаций. | PENDING | | | |
| R-07.1-043 | 07.1 | 1247 | Различай: | PENDING | | | |
| R-07.1-044 | 07.1 | 1249 | - Подтверждённую рекламу при наличии доказательств. | PENDING | | | |
| R-07.1-045 | 07.1 | 1250 | - Вероятную рекламу. | PENDING | | | |
| R-07.1-046 | 07.1 | 1251 | - Вероятное ВП. | PENDING | | | |
| R-07.1-047 | 07.1 | 1252 | - Обычную публикацию. | PENDING | | | |
| R-07.1-048 | 07.1 | 1253 | - Неопределённое размещение. | PENDING | | | |
| R-07.1-049 | 07.1 | 1255 | Рекламный пост сам по себе не доказывает факт оплаты. | PENDING | | | |
| R-07.1-050 | 07.1 | 1257 | Сохраняй доказательства классификации. | PENDING | | | |
| R-07.1-051 | 07.1 | 1259 | Не выдавай предположения за подтверждённые покупки. | PENDING | | | |
| R-07.1-052 | 07.1 | 1261 | Используй только законно и технически доступные источники, соблюдай правила Telegram и разрешения на обработку данных. Не обходи ограничения платформы. | PENDING | | | |
| R-07.1-053 | 07.1 | 1263 | Не передавай собранный контент в AI-сервисы, если такое использование не разрешено применимыми правилами и разрешениями. | PENDING | | | |
| R-07.1-054 | 07.1 | 1267 | Сохраняй: | PENDING | | | |
| R-07.1-055 | 07.1 | 1269 | - Идентичность рекламодателя или рекламируемого канала. | PENDING | | | |
| R-07.1-056 | 07.1 | 1270 | - Доступный публичный коммерческий контакт. | PENDING | | | |
| R-07.1-057 | 07.1 | 1271 | - Ссылку на рекламный пост. | PENDING | | | |
| R-07.1-058 | 07.1 | 1272 | - Канал размещения. | PENDING | | | |
| R-07.1-059 | 07.1 | 1273 | - Дату. | PENDING | | | |
| R-07.1-060 | 07.1 | 1274 | - Просмотры на момент замера. | PENDING | | | |
| R-07.1-061 | 07.1 | 1275 | - Историю доступных размещений. | PENDING | | | |
| R-07.1-062 | 07.1 | 1276 | - Тип и уверенность классификации. | PENDING | | | |
| R-07.1-063 | 07.1 | 1278 | Не собирай скрытые персональные данные. | PENDING | | | |
| R-07.1-064 | 07.1 | 1280 | Не создавай новый CRM-контакт на каждое повторное размещение. | PENDING | | | |
| R-07.1-065 | 07.1 | 1284 | Основная страница должна показывать: | PENDING | | | |
| R-07.1-066 | 07.1 | 1286 | - Источники. | PENDING | | | |
| R-07.1-067 | 07.1 | 1287 | - Новые рекламные размещения. | PENDING | | | |
| R-07.1-068 | 07.1 | 1288 | - Потенциальных клиентов. | PENDING | | | |
| R-07.1-069 | 07.1 | 1289 | - Повторно активных клиентов. | PENDING | | | |
| R-07.1-070 | 07.1 | 1290 | - Партнёров по ВП. | PENDING | | | |
| R-07.1-071 | 07.1 | 1291 | - Публикации. | PENDING | | | |
| R-07.1-072 | 07.1 | 1292 | - Просмотры. | PENDING | | | |
| R-07.1-073 | 07.1 | 1293 | - Ссылки на реальные источники. | PENDING | | | |
| R-07.1-074 | 07.1 | 1295 | Технические детали парсинга не должны перегружать повседневный пользовательский интерфейс. | PENDING | | | |

## 07.2

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-07.2-001 | 07.2 | 1299 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-07.2-002 | 07.2 | 1301 | Развивай данные Lead Discovery в систему продаж и анализа рекламного рынка. | PENDING | | | |
| R-07.2-003 | 07.2 | 1305 | Сопоставляй обнаруженных рекламодателей с существующей CRM. | PENDING | | | |
| R-07.2-004 | 07.2 | 1307 | Определяй: | PENDING | | | |
| R-07.2-005 | 07.2 | 1309 | - Покупал ли клиент у нас ранее. | PENDING | | | |
| R-07.2-006 | 07.2 | 1310 | - Когда была последняя покупка. | PENDING | | | |
| R-07.2-007 | 07.2 | 1311 | - Сколько покупок было. | PENDING | | | |
| R-07.2-008 | 07.2 | 1312 | - Есть ли новая активность в других каналах. | PENDING | | | |
| R-07.2-009 | 07.2 | 1313 | - Какие размещения были обнаружены. | PENDING | | | |
| R-07.2-010 | 07.2 | 1314 | - Какие публичные коммерческие контакты доступны. | PENDING | | | |
| R-07.2-011 | 07.2 | 1316 | Приоритет — клиенты, которые уже покупали рекламу у нас и снова проявляют рекламную активность. | PENDING | | | |
| R-07.2-012 | 07.2 | 1320 | Показывай рекламодателей, которые не покупали у нас ранее, но имеют обнаруженные рекламные размещения в наблюдаемых каналах. | PENDING | | | |
| R-07.2-013 | 07.2 | 1322 | Разделяй подтверждённую и вероятную активность. | PENDING | | | |
| R-07.2-014 | 07.2 | 1326 | Показывай каналы, активно использующие вероятные взаимные размещения. | PENDING | | | |
| R-07.2-015 | 07.2 | 1328 | Сохраняй доказательства и контекст. | PENDING | | | |
| R-07.2-016 | 07.2 | 1332 | Один агрегированный отчёт на workspace. | PENDING | | | |
| R-07.2-017 | 07.2 | 1334 | Верхняя сводка: | PENDING | | | |
| R-07.2-018 | 07.2 | 1336 | - Проверено каналов. | PENDING | | | |
| R-07.2-019 | 07.2 | 1337 | - Проанализировано публикаций. | PENDING | | | |
| R-07.2-020 | 07.2 | 1338 | - Обнаружено размещений. | PENDING | | | |
| R-07.2-021 | 07.2 | 1340 | Далее группы: | PENDING | | | |
| R-07.2-022 | 07.2 | 1342 | 1. Старые клиенты снова активны. | PENDING | | | |
| R-07.2-023 | 07.2 | 1343 | 2. Новые потенциальные клиенты. | PENDING | | | |
| R-07.2-024 | 07.2 | 1344 | 3. Потенциальные партнёры по ВП. | PENDING | | | |
| R-07.2-025 | 07.2 | 1346 | Для повторного клиента: | PENDING | | | |
| R-07.2-026 | 07.2 | 1348 | - Имя или канал. | PENDING | | | |
| R-07.2-027 | 07.2 | 1349 | - Количество предыдущих покупок. | PENDING | | | |
| R-07.2-028 | 07.2 | 1350 | - Дата последней покупки. | PENDING | | | |
| R-07.2-029 | 07.2 | 1351 | - Количество новых размещений. | PENDING | | | |
| R-07.2-030 | 07.2 | 1352 | - Доступные просмотры. | PENDING | | | |
| R-07.2-031 | 07.2 | 1353 | - Контакт. | PENDING | | | |
| R-07.2-032 | 07.2 | 1354 | - Ссылка на публикации. | PENDING | | | |
| R-07.2-033 | 07.2 | 1355 | - Ссылка на карточку CRM. | PENDING | | | |
| R-07.2-034 | 07.2 | 1357 | Используй фирменные custom emoji из №03.1 для компактного представления информации. | PENDING | | | |
| R-07.2-035 | 07.2 | 1359 | Не отправляй ежедневно одних и тех же клиентов без новой активности. | PENDING | | | |
| R-07.2-036 | 07.2 | 1361 | Автоматизируй поиск и подготовку информации, но не автоматическую массовую рассылку потенциальным клиентам. | PENDING | | | |
| R-07.2-037 | 07.2 | 1365 | Для наблюдаемых источников рассчитывай: | PENDING | | | |
| R-07.2-038 | 07.2 | 1367 | - Количество рекламных размещений. | PENDING | | | |
| R-07.2-039 | 07.2 | 1368 | - Уникальных рекламодателей. | PENDING | | | |
| R-07.2-040 | 07.2 | 1369 | - Повторную активность. | PENDING | | | |
| R-07.2-041 | 07.2 | 1370 | - Вероятные ВП. | PENDING | | | |
| R-07.2-042 | 07.2 | 1371 | - Динамику рекламных размещений. | PENDING | | | |
| R-07.2-043 | 07.2 | 1372 | - Рекламную нагрузку каждого канала. | PENDING | | | |
| R-07.2-044 | 07.2 | 1373 | - Частоту размещений. | PENDING | | | |
| R-07.2-045 | 07.2 | 1374 | - Просмотры рекламных постов. | PENDING | | | |
| R-07.2-046 | 07.2 | 1375 | - Активность тематик. | PENDING | | | |
| R-07.2-047 | 07.2 | 1376 | - Динамику по выбранным периодам. | PENDING | | | |
| R-07.2-048 | 07.2 | 1378 | Пользователь должен иметь возможность открыть конкретного рекламодателя, увидеть его посты и доступные просмотры. | PENDING | | | |
| R-07.2-049 | 07.2 | 1380 | Явно обозначай, что аналитика относится к наблюдаемым источникам, а не ко всему рынку Telegram. | PENDING | | | |
| R-07.2-050 | 07.2 | 1382 | Не выдумывай стоимость рекламы, факт оплаты или конверсию без подтверждающих данных. | PENDING | | | |

## 08

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-08-001 | 08 | 1386 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-08-002 | 08 | 1388 | Приоритет: P0/P1. | PENDING | | | |
| R-08-003 | 08 | 1390 | Полностью стабилизируй пользовательские сценарии транзакций с частичными возвратами. | PENDING | | | |
| R-08-004 | 08 | 1392 | Переиспользуй безопасный settlement lifecycle из REL-011. | PENDING | | | |
| R-08-005 | 08 | 1396 | - Transaction Preview не показывает частичный возврат. | PENDING | | | |
| R-08-006 | 08 | 1397 | - Не видны связанные долги. | PENDING | | | |
| R-08-007 | 08 | 1398 | - Не видна фактическая сумма личных расходов. | PENDING | | | |
| R-08-008 | 08 | 1399 | - Не видна сумма денег, относящаяся к долгу. | PENDING | | | |
| R-08-009 | 08 | 1400 | - Создание нескольких участников, когда одному создаётся новый долг, а другому добавляется сумма к существующему, может завершаться ошибкой. | PENDING | | | |
| R-08-010 | 08 | 1401 | - Связанные операции могут быть недостаточно защищены при редактировании и удалении. | PENDING | | | |
| R-08-011 | 08 | 1405 | Пользователь оплачивает расход, а часть денег получает обратно сразу. | PENDING | | | |
| R-08-012 | 08 | 1407 | Например: | PENDING | | | |
| R-08-013 | 08 | 1409 | - Оплачено с банковской карты 190 PLN. | PENDING | | | |
| R-08-014 | 08 | 1410 | - Получено наличными 90 PLN. | PENDING | | | |
| R-08-015 | 08 | 1411 | - Личный расход составляет 100 PLN. | PENDING | | | |
| R-08-016 | 08 | 1413 | Не нужно создавать долг, который уже был погашен. | PENDING | | | |
| R-08-017 | 08 | 1415 | В существующей форме частичного возврата добавь удобный переключатель: | PENDING | | | |
| R-08-018 | 08 | 1417 | - В долг. | PENDING | | | |
| R-08-019 | 08 | 1418 | - Получено сразу. | PENDING | | | |
| R-08-020 | 08 | 1420 | Если выбран вариант «В долг»: | PENDING | | | |
| R-08-021 | 08 | 1422 | - Создать нового должника или новый долг. | PENDING | | | |
| R-08-022 | 08 | 1423 | - Добавить сумму к существующему долгу. | PENDING | | | |
| R-08-023 | 08 | 1425 | Если выбран вариант «Получено сразу»: | PENDING | | | |
| R-08-024 | 08 | 1427 | - Выбрать счёт получения. | PENDING | | | |
| R-08-025 | 08 | 1428 | - Указать сумму фактического возврата. | PENDING | | | |
| R-08-026 | 08 | 1429 | - Сохранить связанное денежное поступление. | PENDING | | | |
| R-08-027 | 08 | 1431 | Поддержи произвольное разумное количество частей возврата. | PENDING | | | |
| R-08-028 | 08 | 1433 | Каждая часть может иметь собственный тип и счёт. | PENDING | | | |
| R-08-029 | 08 | 1437 | Пользователь оплатил 500 PLN. | PENDING | | | |
| R-08-030 | 08 | 1439 | - 100 PLN вернули наличными. | PENDING | | | |
| R-08-031 | 08 | 1440 | - 100 PLN вернули на другой банковский счёт. | PENDING | | | |
| R-08-032 | 08 | 1441 | - 150 PLN записаны как новый долг. | PENDING | | | |
| R-08-033 | 08 | 1442 | - 50 PLN добавлены к существующему долгу. | PENDING | | | |
| R-08-034 | 08 | 1443 | - Личный расход — 100 PLN. | PENDING | | | |
| R-08-035 | 08 | 1445 | Все связанные изменения должны сохраняться атомарно. | PENDING | | | |
| R-08-036 | 08 | 1447 | Нельзя создавать часть денежных транзакций и терять остальные. | PENDING | | | |
| R-08-037 | 08 | 1451 | - Cash movement отделён от economicAmount. | PENDING | | | |
| R-08-038 | 08 | 1452 | - Возврат не считается обычным доходом. | PENDING | | | |
| R-08-039 | 08 | 1453 | - Последующее погашение долга не уменьшает личный расход второй раз. | PENDING | | | |
| R-08-040 | 08 | 1454 | - Суммы частей согласованы с исходной операцией. | PENDING | | | |
| R-08-041 | 08 | 1455 | - Не допускаются отрицательные остатки без допустимой бизнес-семантики. | PENDING | | | |
| R-08-042 | 08 | 1456 | - Не допускаются дубликаты. | PENDING | | | |
| R-08-043 | 08 | 1457 | - Не допускается некорректное смешивание валют. | PENDING | | | |
| R-08-044 | 08 | 1458 | - Исторические валютные курсы сохраняются. | PENDING | | | |
| R-08-045 | 08 | 1459 | - При разных валютах используется доказанно корректная модель конвертации, иначе операция безопасно отклоняется. | PENDING | | | |
| R-08-046 | 08 | 1463 | При открытии операции показывай: | PENDING | | | |
| R-08-047 | 08 | 1465 | - Исходную сумму. | PENDING | | | |
| R-08-048 | 08 | 1466 | - Счёт оплаты. | PENDING | | | |
| R-08-049 | 08 | 1467 | - Фактический личный расход. | PENDING | | | |
| R-08-050 | 08 | 1468 | - Уже полученные возвраты. | PENDING | | | |
| R-08-051 | 08 | 1469 | - Счета поступлений. | PENDING | | | |
| R-08-052 | 08 | 1470 | - Новые долги. | PENDING | | | |
| R-08-053 | 08 | 1471 | - Существующие долги, к которым добавлена сумма. | PENDING | | | |
| R-08-054 | 08 | 1472 | - Оставшуюся задолженность. | PENDING | | | |
| R-08-055 | 08 | 1473 | - Связанные операции. | PENDING | | | |
| R-08-056 | 08 | 1474 | - Историю погашений. | PENDING | | | |
| R-08-057 | 08 | 1476 | Пользователь должен понимать, как получена итоговая финансовая сумма. | PENDING | | | |
| R-08-058 | 08 | 1480 | Обеспечь согласованную работу всей связанной группы операций. | PENDING | | | |
| R-08-059 | 08 | 1482 | Не позволяй независимым редактированием дочерней транзакции повредить исходный расход или долг. | PENDING | | | |
| R-08-060 | 08 | 1484 | Проверь import/export/restore. | PENDING | | | |
| R-08-061 | 08 | 1486 | Обязательно тестируй Web, PWA и Telegram Mini App. | PENDING | | | |

## 09

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-09-001 | 09 | 1490 | Рекомендуемая мощность: High. | PENDING | | | |
| R-09-002 | 09 | 1494 | Исправь сценарий изменения: | PENDING | | | |
| R-09-003 | 09 | 1496 | - Обязательности платежа. | PENDING | | | |
| R-09-004 | 09 | 1497 | - Привязанного аккаунта. | PENDING | | | |
| R-09-005 | 09 | 1498 | - Остальных настроек. | PENDING | | | |
| R-09-006 | 09 | 1500 | Пользователь ранее изменял обязательность и аккаунт, но получал ошибку, а настройки не сохранялись. | PENDING | | | |
| R-09-007 | 09 | 1502 | Установи точную первопричину. | PENDING | | | |
| R-09-008 | 09 | 1504 | Проверь создание, редактирование, подтверждение, пропущенные платежи и повторную отправку команды. | PENDING | | | |
| R-09-009 | 09 | 1508 | В модальном окне быстрого создания добавь удобные действия: | PENDING | | | |
| R-09-010 | 09 | 1510 | - Оплата регулярного платежа. | PENDING | | | |
| R-09-011 | 09 | 1511 | - Погашение долга. | PENDING | | | |
| R-09-012 | 09 | 1512 | - Инвестиционная операция. | PENDING | | | |
| R-09-013 | 09 | 1514 | Используй действующие финансовые workflows. | PENDING | | | |
| R-09-014 | 09 | 1516 | Не создавай параллельные модели денежных транзакций. | PENDING | | | |
| R-09-015 | 09 | 1520 | Добавь возможность выбрать несколько категорий при создании расхода. | PENDING | | | |
| R-09-016 | 09 | 1522 | По умолчанию экономическая сумма расхода распределяется равномерно между выбранными категориями. | PENDING | | | |
| R-09-017 | 09 | 1524 | Например: | PENDING | | | |
| R-09-018 | 09 | 1526 | 100 PLN и три категории: | PENDING | | | |
| R-09-019 | 09 | 1528 | - 33,33 PLN. | PENDING | | | |
| R-09-020 | 09 | 1529 | - 33,33 PLN. | PENDING | | | |
| R-09-021 | 09 | 1530 | - 33,34 PLN. | PENDING | | | |
| R-09-022 | 09 | 1532 | Сумма распределений обязана точно совпадать с общей распределяемой суммой. | PENDING | | | |
| R-09-023 | 09 | 1534 | Используй точную денежную арифметику. | PENDING | | | |
| R-09-024 | 09 | 1536 | Проверь: | PENDING | | | |
| R-09-025 | 09 | 1538 | - Категорийную аналитику. | PENDING | | | |
| R-09-026 | 09 | 1539 | - Редактирование. | PENDING | | | |
| R-09-027 | 09 | 1540 | - Возвраты. | PENDING | | | |
| R-09-028 | 09 | 1541 | - Удаление. | PENDING | | | |
| R-09-029 | 09 | 1542 | - Экспорт. | PENDING | | | |
| R-09-030 | 09 | 1543 | - Историческую совместимость. | PENDING | | | |
| R-09-031 | 09 | 1544 | - Отсутствие двойного учёта расходов. | PENDING | | | |
| R-09-032 | 09 | 1548 | Замени иконку кнопки создания расхода на более подходящую семантическую иконку. | PENDING | | | |
| R-09-033 | 09 | 1550 | Сохраняй дизайн Groshly. | PENDING | | | |

## 10

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-10-001 | 10 | 1554 | Рекомендуемая мощность: High. | PENDING | | | |
| R-10-002 | 10 | 1556 | Исправь появление лендинга перед загрузкой уже авторизованного приложения. | PENDING | | | |
| R-10-003 | 10 | 1558 | Проблема существует в Web, PWA и Telegram Mini App. | PENDING | | | |
| R-10-004 | 10 | 1560 | Если пользователь уже авторизован и его сессия действительна, лендинг не должен появляться даже на короткое время. | PENDING | | | |
| R-10-005 | 10 | 1562 | Реализуй корректные состояния: | PENDING | | | |
| R-10-006 | 10 | 1564 | - Initial authentication resolution. | PENDING | | | |
| R-10-007 | 10 | 1565 | - Restoring session. | PENDING | | | |
| R-10-008 | 10 | 1566 | - Authenticated. | PENDING | | | |
| R-10-009 | 10 | 1567 | - Unauthenticated. | PENDING | | | |
| R-10-010 | 10 | 1568 | - Expired session. | PENDING | | | |
| R-10-011 | 10 | 1569 | - Failed session restore. | PENDING | | | |
| R-10-012 | 10 | 1571 | Во время проверки сессии используй согласованное нейтральное loading state. | PENDING | | | |
| R-10-013 | 10 | 1573 | Не показывай landing page до подтверждения отсутствия действующей сессии. | PENDING | | | |
| R-10-014 | 10 | 1575 | Не запускай dependent private queries только из-за восстановленного клиентского authenticated flag. | PENDING | | | |
| R-10-015 | 10 | 1577 | Проверь: | PENDING | | | |
| R-10-016 | 10 | 1579 | - Cold start. | PENDING | | | |
| R-10-017 | 10 | 1580 | - Reload. | PENDING | | | |
| R-10-018 | 10 | 1581 | - PWA launch. | PENDING | | | |
| R-10-019 | 10 | 1582 | - Mini App launch. | PENDING | | | |
| R-10-020 | 10 | 1583 | - Network delay. | PENDING | | | |
| R-10-021 | 10 | 1584 | - Expired token. | PENDING | | | |
| R-10-022 | 10 | 1585 | - Logout. | PENDING | | | |
| R-10-023 | 10 | 1586 | - Multiple tabs. | PENDING | | | |
| R-10-024 | 10 | 1587 | - Session refresh. | PENDING | | | |
| R-10-025 | 10 | 1588 | - Protected routes. | PENDING | | | |
| R-10-026 | 10 | 1589 | - Deep links. | PENDING | | | |
| R-10-027 | 10 | 1591 | Не ослабляй backend authentication ради устранения визуального flicker. | PENDING | | | |

## 11

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-11-001 | 11 | 1595 | Рекомендуемая мощность: High. | PENDING | | | |
| R-11-002 | 11 | 1597 | Добавь автоматический подбор emoji на основании названия сущности. | PENDING | | | |
| R-11-003 | 11 | 1599 | Например: | PENDING | | | |
| R-11-004 | 11 | 1601 | - Фрукты. | PENDING | | | |
| R-11-005 | 11 | 1602 | - Fruits. | PENDING | | | |
| R-11-006 | 11 | 1603 | - Owoce. | PENDING | | | |
| R-11-007 | 11 | 1604 | - Фрукти. | PENDING | | | |
| R-11-008 | 11 | 1606 | Все варианты должны приводить к подходящей семантической emoji, если она существует. | PENDING | | | |
| R-11-009 | 11 | 1608 | Функционал должен работать во всех подходящих формах Groshly, где вводится название и можно выбрать emoji. | PENDING | | | |
| R-11-010 | 11 | 1610 | Требования: | PENDING | | | |
| R-11-011 | 11 | 1612 | - Мультиязычность. | PENDING | | | |
| R-11-012 | 11 | 1613 | - Нормализация текста. | PENDING | | | |
| R-11-013 | 11 | 1614 | - Поддержка опечаток в разумных пределах. | PENDING | | | |
| R-11-014 | 11 | 1615 | - Semantic mapping. | PENDING | | | |
| R-11-015 | 11 | 1616 | - Переиспользование существующего emoji catalog. | PENDING | | | |
| R-11-016 | 11 | 1617 | - Unicode fallback. | PENDING | | | |
| R-11-017 | 11 | 1618 | - Низкая задержка. | PENDING | | | |
| R-11-018 | 11 | 1619 | - Отсутствие обязательного AI-запроса на каждое нажатие клавиши. | PENDING | | | |
| R-11-019 | 11 | 1620 | - Предсказуемое поведение. | PENDING | | | |
| R-11-020 | 11 | 1621 | - Accessibility. | PENDING | | | |
| R-11-021 | 11 | 1623 | Если пользователь явно выбрал emoji вручную, автоматический механизм больше не должен перезаписывать его выбор. | PENDING | | | |
| R-11-022 | 11 | 1625 | Если пользователь сбросил ручной выбор, автоматический режим может быть восстановлен. | PENDING | | | |
| R-11-023 | 11 | 1627 | Не создавай несколько несовместимых emoji selection механизмов. | PENDING | | | |

## 12

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-12-001 | 12 | 1631 | Рекомендуемая мощность: High. | PENDING | | | |
| R-12-002 | 12 | 1633 | Выполни все накопленные визуальные правки. | PENDING | | | |
| R-12-003 | 12 | 1637 | Добавь обновление данных свайпом вниз, аналогично существующему Groshly UX. | PENDING | | | |
| R-12-004 | 12 | 1639 | Используй общий механизм обновления данных. | PENDING | | | |
| R-12-005 | 12 | 1641 | Не создавай лишние запросы при каждом движении пальца. | PENDING | | | |
| R-12-006 | 12 | 1643 | Не конфликтуй с обычным scroll, PWA gestures и Telegram Mini App. | PENDING | | | |
| R-12-007 | 12 | 1647 | На мобильной версии справа должны быть доступны: | PENDING | | | |
| R-12-008 | 12 | 1649 | - Авторизованный аккаунт. | PENDING | | | |
| R-12-009 | 12 | 1650 | - Выбор языка. | PENDING | | | |
| R-12-010 | 12 | 1651 | - Выбор валюты. | PENDING | | | |
| R-12-011 | 12 | 1653 | Ориентируйся на удобство существующего финансового приложения, но соблюдай product boundaries. | PENDING | | | |
| R-12-012 | 12 | 1657 | - Сделай толщину круговых индикаторов приблизительно вдвое больше текущей. | PENDING | | | |
| R-12-013 | 12 | 1658 | - Убери блок «Категории расходов на каналы». | PENDING | | | |
| R-12-014 | 12 | 1660 | Не удаляй backend-данные, если задача касается только отображения блока. | PENDING | | | |
| R-12-015 | 12 | 1664 | Исправь неправильную подсветку пересечений рекламных слотов. | PENDING | | | |
| R-12-016 | 12 | 1666 | Пример пользователя: | PENDING | | | |
| R-12-017 | 12 | 1668 | - Одна реклама продана на канал «Жіноча сила» в 18:10. | PENDING | | | |
| R-12-018 | 12 | 1669 | - Вторая реклама продана во все остальные каналы на 18:10. | PENDING | | | |
| R-12-019 | 12 | 1670 | - Для «Жіноча сила» во второй операции задано отдельное время 13:10. | PENDING | | | |
| R-12-020 | 12 | 1672 | Система не должна показывать ложное пересечение. | PENDING | | | |
| R-12-021 | 12 | 1674 | Проверяй фактические target channels и effective placement time, включая channel-specific overrides. | PENDING | | | |
| R-12-022 | 12 | 1676 | Учитывай timezone, длительность размещения и существующую бизнес-семантику пересечений. | PENDING | | | |
| R-12-023 | 12 | 1678 | Проверь mobile и desktop. | PENDING | | | |

## 13

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-13-001 | 13 | 1682 | Рекомендуемая мощность: High. | PENDING | | | |
| R-13-002 | 13 | 1684 | Доведи AI Chat до качественного продукта на мобильных устройствах, PWA, Mini App и desktop. | PENDING | | | |
| R-13-003 | 13 | 1686 | Текущие проблемы: | PENDING | | | |
| R-13-004 | 13 | 1688 | - Заголовок Groshly AI накладывается на верхнюю часть интерфейса. | PENDING | | | |
| R-13-005 | 13 | 1689 | - Некорректная safe area. | PENDING | | | |
| R-13-006 | 13 | 1690 | - Слишком большой нижний отступ у поля ввода. | PENDING | | | |
| R-13-007 | 13 | 1691 | - Неудобная история чатов. | PENDING | | | |
| R-13-008 | 13 | 1692 | - Нестабильное поведение при открытии клавиатуры. | PENDING | | | |
| R-13-009 | 13 | 1694 | Вдохновляйся качеством UX ChatGPT, не копируя чужой бренд. | PENDING | | | |
| R-13-010 | 13 | 1698 | - Компактный корректный header. | PENDING | | | |
| R-13-011 | 13 | 1699 | - Удобное открытие истории чатов. | PENDING | | | |
| R-13-012 | 13 | 1700 | - Корректная высота viewport. | PENDING | | | |
| R-13-013 | 13 | 1701 | - Safe-area support. | PENDING | | | |
| R-13-014 | 13 | 1702 | - Keyboard-aware composer. | PENDING | | | |
| R-13-015 | 13 | 1703 | - Удобный scroll. | PENDING | | | |
| R-13-016 | 13 | 1704 | - Сохранение позиции. | PENDING | | | |
| R-13-017 | 13 | 1705 | - Понятные loading states. | PENDING | | | |
| R-13-018 | 13 | 1706 | - Восстановление текущего ответа после reload. | PENDING | | | |
| R-13-019 | 13 | 1707 | - Отсутствие наложений элементов. | PENDING | | | |
| R-13-020 | 13 | 1711 | - Удобная история чатов. | PENDING | | | |
| R-13-021 | 13 | 1712 | - Согласованная навигация. | PENDING | | | |
| R-13-022 | 13 | 1713 | - Оптимальная ширина сообщения. | PENDING | | | |
| R-13-023 | 13 | 1714 | - Адаптивный composer. | PENDING | | | |
| R-13-024 | 13 | 1715 | - Корректные empty states. | PENDING | | | |
| R-13-025 | 13 | 1716 | - Согласованные модальные окна. | PENDING | | | |
| R-13-026 | 13 | 1717 | - Переход между чатами без потери данных. | PENDING | | | |
| R-13-027 | 13 | 1721 | Используй durable operations из №03 там, где необходимо. | PENDING | | | |
| R-13-028 | 13 | 1723 | Длительная AI-операция не должна исчезать после закрытия приложения. | PENDING | | | |
| R-13-029 | 13 | 1725 | Проверь actual persisted results, ошибки, retry, abort semantics и восстановление прогресса. | PENDING | | | |
| R-13-030 | 13 | 1727 | Сохрани существующие продуктовые возможности Groshly AI. | PENDING | | | |

## 14

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-14-001 | 14 | 1731 | Рекомендуемая мощность: Ultra. | PENDING | | | |
| R-14-002 | 14 | 1733 | После основных функциональных изменений проведи повторный независимый аудит всей системы. | PENDING | | | |
| R-14-003 | 14 | 1735 | Не ограничивайся первоначальными findings. | PENDING | | | |
| R-14-004 | 14 | 1739 | - Удали доказанно неиспользуемый код. | PENDING | | | |
| R-14-005 | 14 | 1740 | - Удали устаревшие дублирующие пути после безопасного перехода. | PENDING | | | |
| R-14-006 | 14 | 1741 | - Проверь product boundaries. | PENDING | | | |
| R-14-007 | 14 | 1742 | - Проверь shared contracts. | PENDING | | | |
| R-14-008 | 14 | 1743 | - Проверь DI. | PENDING | | | |
| R-14-009 | 14 | 1744 | - Проверь Prisma orchestration. | PENDING | | | |
| R-14-010 | 14 | 1745 | - Проверь Telegram adapters. | PENDING | | | |
| R-14-011 | 14 | 1746 | - Проверь frontend cache. | PENDING | | | |
| R-14-012 | 14 | 1747 | - Проверь error handling. | PENDING | | | |
| R-14-013 | 14 | 1748 | - Проверь retention. | PENDING | | | |
| R-14-014 | 14 | 1749 | - Проверь runtime cost. | PENDING | | | |
| R-14-015 | 14 | 1750 | - Проверь все operation lifecycles. | PENDING | | | |
| R-14-016 | 14 | 1752 | Не выполняй массовое удаление по одному статическому поиску. | PENDING | | | |
| R-14-017 | 14 | 1754 | Учитывай динамические импорты, NestJS providers, Next.js routes, callbacks, Telegram webhooks и deployment scripts. | PENDING | | | |
| R-14-018 | 14 | 1758 | Проверь актуальность Teleproto и альтернатив. | PENDING | | | |
| R-14-019 | 14 | 1760 | Сравни: | PENDING | | | |
| R-14-020 | 14 | 1762 | - API layer. | PENDING | | | |
| R-14-021 | 14 | 1763 | - Поддерживаемость. | PENDING | | | |
| R-14-022 | 14 | 1764 | - Стабильность. | PENDING | | | |
| R-14-023 | 14 | 1765 | - Session lifecycle. | PENDING | | | |
| R-14-024 | 14 | 1766 | - FloodWait handling. | PENDING | | | |
| R-14-025 | 14 | 1767 | - Network cancellation. | PENDING | | | |
| R-14-026 | 14 | 1768 | - Remote uncertainty. | PENDING | | | |
| R-14-027 | 14 | 1769 | - Возможности нужных Telegram methods. | PENDING | | | |
| R-14-028 | 14 | 1770 | - Стоимость миграции. | PENDING | | | |
| R-14-029 | 14 | 1772 | Ранее принято предварительное решение сохранить Teleproto. | PENDING | | | |
| R-14-030 | 14 | 1774 | Не переписывай интеграцию на другую библиотеку только потому, что она новее. | PENDING | | | |
| R-14-031 | 14 | 1776 | Обновляй зависимости обоснованно, с регрессионными тестами. | PENDING | | | |
| R-14-032 | 14 | 1780 | Устрани реальные проблемы CI. | PENDING | | | |
| R-14-033 | 14 | 1782 | Сокращай технический долг безопасными изменениями, не смешивая массовый форматирующий рефакторинг с критическими бизнес-правками. | PENDING | | | |
| R-14-034 | 14 | 1784 | Не отключай lint rules, architecture guards или тесты. | PENDING | | | |
| R-14-035 | 14 | 1788 | Повтори все ранее описанные пользовательские сценарии. | PENDING | | | |
| R-14-036 | 14 | 1790 | Проверь, что новые функции не сломали ранее выпущенные исправления. | PENDING | | | |

## 15

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-15-001 | 15 | 1794 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-15-002 | 15 | 1796 | Исследуй новые возможности локального распознавания речи Telegram. | PENDING | | | |
| R-15-003 | 15 | 1798 | Предыдущие обсуждения касались открытых ASR-моделей, TinyASR, Zipformer и клиентского распознавания. | PENDING | | | |
| R-15-004 | 15 | 1800 | Не считай прежние предположения подтверждённой текущей спецификацией. | PENDING | | | |
| R-15-005 | 15 | 1802 | Проверь актуальные официальные публикации, реальные модели, веса, лицензии и runtime requirements. | PENDING | | | |
| R-15-006 | 15 | 1806 | Добавить качественную голосовую диктовку с минимальными серверными расходами. | PENDING | | | |
| R-15-007 | 15 | 1808 | Предпочтительно локальное распознавание на устройстве пользователя, если оно реально поддерживается. | PENDING | | | |
| R-15-008 | 15 | 1812 | - Nexeloq AI. | PENDING | | | |
| R-15-009 | 15 | 1813 | - Groshly AI. | PENDING | | | |
| R-15-010 | 15 | 1814 | - Создание публикаций. | PENDING | | | |
| R-15-011 | 15 | 1815 | - Голосовой ввод финансовых операций. | PENDING | | | |
| R-15-012 | 15 | 1816 | - CRM. | PENDING | | | |
| R-15-013 | 15 | 1817 | - Web. | PENDING | | | |
| R-15-014 | 15 | 1818 | - PWA. | PENDING | | | |
| R-15-015 | 15 | 1819 | - Telegram Mini App. | PENDING | | | |
| R-15-016 | 15 | 1823 | - Web Worker. | PENDING | | | |
| R-15-017 | 15 | 1824 | - WebAssembly или другая подтверждённо подходящая технология. | PENDING | | | |
| R-15-018 | 15 | 1825 | - Lazy model loading. | PENDING | | | |
| R-15-019 | 15 | 1826 | - Model caching. | PENDING | | | |
| R-15-020 | 15 | 1827 | - Контроль размера модели. | PENDING | | | |
| R-15-021 | 15 | 1828 | - Производительность на мобильных устройствах. | PENDING | | | |
| R-15-022 | 15 | 1829 | - Проверка iOS и Android. | PENDING | | | |
| R-15-023 | 15 | 1830 | - Поддержка необходимых языков. | PENDING | | | |
| R-15-024 | 15 | 1831 | - Permission handling. | PENDING | | | |
| R-15-025 | 15 | 1832 | - Privacy. | PENDING | | | |
| R-15-026 | 15 | 1833 | - Cancellation. | PENDING | | | |
| R-15-027 | 15 | 1834 | - Editable transcription. | PENDING | | | |
| R-15-028 | 15 | 1835 | - Server fallback. | PENDING | | | |
| R-15-029 | 15 | 1837 | Не отправляй аудио внешнему сервису без соответствующей продуктовой политики и уведомления пользователя. | PENDING | | | |
| R-15-030 | 15 | 1839 | Проверь лицензионную совместимость коммерческого распространения. | PENDING | | | |
| R-15-031 | 15 | 1841 | Не предполагай, что клиентская модель может автоматически обработать голосовое сообщение, присланное непосредственно Telegram-боту. | PENDING | | | |
| R-15-032 | 15 | 1843 | Для bot voice messages сохрани отдельный поддерживаемый серверный workflow. | PENDING | | | |
| R-15-033 | 15 | 1845 | Если конкретная технология Telegram недоступна или её лицензия не подходит, исследуй корректную альтернативу и явно обозначь ограничения. | PENDING | | | |

## 16

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-16-001 | 16 | 1849 | Рекомендуемая мощность: High. | PENDING | | | |
| R-16-002 | 16 | 1851 | Исследуй актуальные возможности Telegram News Feed и For You recommendations. | PENDING | | | |
| R-16-003 | 16 | 1853 | Цель — получать и анализировать органический трафик каналов. | PENDING | | | |
| R-16-004 | 16 | 1855 | Изучи существующие: | PENDING | | | |
| R-16-005 | 16 | 1857 | - TelegramChannelStatsSnapshot. | PENDING | | | |
| R-16-006 | 16 | 1858 | - TelegramChannelStatsPoint. | PENDING | | | |
| R-16-007 | 16 | 1859 | - views_by_source_graph. | PENDING | | | |
| R-16-008 | 16 | 1860 | - new_followers_by_source_graph. | PENDING | | | |
| R-16-009 | 16 | 1861 | - Telegram analytics integration. | PENDING | | | |
| R-16-010 | 16 | 1863 | Проверь актуальный API layer и официальные методы Telegram. | PENDING | | | |
| R-16-011 | 16 | 1865 | Не считай наличие feed methods доказательством доступности статистики владельцу канала. | PENDING | | | |
| R-16-012 | 16 | 1867 | Не выдавай клиентские event reporting methods за analytics retrieval API. | PENDING | | | |
| R-16-013 | 16 | 1871 | Добавь: | PENDING | | | |
| R-16-014 | 16 | 1873 | - Просмотры из рекомендаций. | PENDING | | | |
| R-16-015 | 16 | 1874 | - Подписки из рекомендаций, если они доступны. | PENDING | | | |
| R-16-016 | 16 | 1875 | - Долю органического трафика. | PENDING | | | |
| R-16-017 | 16 | 1876 | - Динамику. | PENDING | | | |
| R-16-018 | 16 | 1877 | - Сравнение каналов. | PENDING | | | |
| R-16-019 | 16 | 1878 | - Анализ публикаций на доступном уровне детализации. | PENDING | | | |
| R-16-020 | 16 | 1879 | - Сравнение рубрик и форматов. | PENDING | | | |
| R-16-021 | 16 | 1880 | - Сопоставление органической активности и рекламных расходов. | PENDING | | | |
| R-16-022 | 16 | 1882 | Не смешивай channel-level и post-level attribution. | PENDING | | | |
| R-16-023 | 16 | 1884 | Не вычисляй конверсию, если исходные данные относятся к несопоставимым периодам или аудиториям. | PENDING | | | |
| R-16-024 | 16 | 1888 | Сохрани корректную поддержку имеющихся источников. | PENDING | | | |
| R-16-025 | 16 | 1890 | Отображай отсутствие данных как отсутствие данных, а не нулевой органический трафик. | PENDING | | | |
| R-16-026 | 16 | 1892 | Подготовь совместимый механизм расширения при появлении официальной поддержки. | PENDING | | | |
| R-16-027 | 16 | 1894 | Не придумывай данные новостной ленты. | PENDING | | | |

## 17

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-17-001 | 17 | 1898 | Рекомендуемая мощность: Extra High. | PENDING | | | |
| R-17-002 | 17 | 1900 | Исследуй актуальные возможности Telegram Serverless для уменьшения эксплуатационных расходов. | PENDING | | | |
| R-17-003 | 17 | 1902 | Проверь официальную документацию и реальные ограничения. | PENDING | | | |
| R-17-004 | 17 | 1904 | Особенно: | PENDING | | | |
| R-17-005 | 17 | 1906 | - JavaScript runtime. | PENDING | | | |
| R-17-006 | 17 | 1907 | - SQLite. | PENDING | | | |
| R-17-007 | 17 | 1908 | - Static frontend hosting. | PENDING | | | |
| R-17-008 | 17 | 1909 | - Bot API. | PENDING | | | |
| R-17-009 | 17 | 1910 | - Исходящие HTTP-запросы. | PENDING | | | |
| R-17-010 | 17 | 1911 | - Authentication. | PENDING | | | |
| R-17-011 | 17 | 1912 | - Telegram initData. | PENDING | | | |
| R-17-012 | 17 | 1913 | - Mini App endpoints. | PENDING | | | |
| R-17-013 | 17 | 1914 | - Возможность использования вне Telegram. | PENDING | | | |
| R-17-014 | 17 | 1915 | - Persistent connections. | PENDING | | | |
| R-17-015 | 17 | 1916 | - Background jobs. | PENDING | | | |
| R-17-016 | 17 | 1917 | - Scheduler. | PENDING | | | |
| R-17-017 | 17 | 1918 | - Limits. | PENDING | | | |
| R-17-018 | 17 | 1919 | - Storage. | PENDING | | | |
| R-17-019 | 17 | 1920 | - Recovery. | PENDING | | | |
| R-17-020 | 17 | 1924 | Определи, какие небольшие независимые функции можно безопасно перенести: | PENDING | | | |
| R-17-021 | 17 | 1926 | - Простые bot handlers. | PENDING | | | |
| R-17-022 | 17 | 1927 | - Вспомогательные адаптеры. | PENDING | | | |
| R-17-023 | 17 | 1928 | - Независимые статические интерфейсы. | PENDING | | | |
| R-17-024 | 17 | 1929 | - Другие действительно подходящие use cases. | PENDING | | | |
| R-17-025 | 17 | 1931 | Не переноси revenue-critical publication lanes на среду без подтверждённых гарантий выполнения. | PENDING | | | |
| R-17-026 | 17 | 1935 | Проверь возможность сохранения полноценной работы: | PENDING | | | |
| R-17-027 | 17 | 1937 | - Telegram Mini App. | PENDING | | | |
| R-17-028 | 17 | 1938 | - PWA. | PENDING | | | |
| R-17-029 | 17 | 1939 | - Обычный браузер. | PENDING | | | |
| R-17-030 | 17 | 1940 | - Единого пользовательского профиля. | PENDING | | | |
| R-17-031 | 17 | 1941 | - Финансовой истории. | PENDING | | | |
| R-17-032 | 17 | 1942 | - Авторизации. | PENDING | | | |
| R-17-033 | 17 | 1943 | - Существующих денежных инвариантов. | PENDING | | | |
| R-17-034 | 17 | 1945 | Не делай продукт доступным исключительно через Telegram, если это ломает текущую Web/PWA-модель. | PENDING | | | |
| R-17-035 | 17 | 1949 | Сначала измерь текущую стоимость: | PENDING | | | |
| R-17-036 | 17 | 1951 | - Railway CPU. | PENDING | | | |
| R-17-037 | 17 | 1952 | - RAM. | PENDING | | | |
| R-17-038 | 17 | 1953 | - Runtime. | PENDING | | | |
| R-17-039 | 17 | 1954 | - Neon compute. | PENDING | | | |
| R-17-040 | 17 | 1955 | - Database storage. | PENDING | | | |
| R-17-041 | 17 | 1956 | - Network. | PENDING | | | |
| R-17-042 | 17 | 1957 | - External AI. | PENDING | | | |
| R-17-043 | 17 | 1958 | - Vercel usage. | PENDING | | | |
| R-17-044 | 17 | 1959 | - Recurring jobs. | PENDING | | | |
| R-17-045 | 17 | 1961 | Определи реальный workload для 2, 100 и 1 000 каналов. | PENDING | | | |
| R-17-046 | 17 | 1963 | Сравни стоимость до и после возможной интеграции. | PENDING | | | |
| R-17-047 | 17 | 1965 | Не утверждай, что частичный перенос автоматически уменьшит расходы. | PENDING | | | |
| R-17-048 | 17 | 1967 | Если основные NestJS services всё равно должны работать постоянно, экономия может быть минимальной. | PENDING | | | |
| R-17-049 | 17 | 1969 | Выполни ограниченный технический эксперимент в безопасном окружении, если технология подходит. | PENDING | | | |
| R-17-050 | 17 | 1971 | Не выполняй необратимую миграцию данных или production topology без отдельного архитектурного решения и необходимых разрешений. | PENDING | | | |

## 00.11

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.11-001 | 00 | 1977 | Эти правила распространяются на каждый этап. | PENDING | | | |
| R-00.11-002 | 00 | 1981 | - Не использовать any для обхода контрактов. | PENDING | | | |
| R-00.11-003 | 00 | 1982 | - Не отключать validation. | PENDING | | | |
| R-00.11-004 | 00 | 1983 | - Не скрывать ошибки. | PENDING | | | |
| R-00.11-005 | 00 | 1984 | - Не подавлять exceptions без осмысленного recovery. | PENDING | | | |
| R-00.11-006 | 00 | 1985 | - Не создавать god files. | PENDING | | | |
| R-00.11-007 | 00 | 1986 | - Не вводить параллельные источники истины. | PENDING | | | |
| R-00.11-008 | 00 | 1987 | - Не создавать универсальные frameworks без реальных повторяющихся use cases. | PENDING | | | |
| R-00.11-009 | 00 | 1988 | - Не добавлять технические зависимости без необходимости. | PENDING | | | |
| R-00.11-010 | 00 | 1989 | - Не нарушать product boundaries. | PENDING | | | |
| R-00.11-011 | 00 | 1993 | - Explicit domain contracts. | PENDING | | | |
| R-00.11-012 | 00 | 1994 | - Атомарность финансовых операций. | PENDING | | | |
| R-00.11-013 | 00 | 1995 | - Idempotency. | PENDING | | | |
| R-00.11-014 | 00 | 1996 | - Workspace isolation. | PENDING | | | |
| R-00.11-015 | 00 | 1997 | - Profile isolation. | PENDING | | | |
| R-00.11-016 | 00 | 1998 | - Correct authorization. | PENDING | | | |
| R-00.11-017 | 00 | 1999 | - Concurrency safety. | PENDING | | | |
| R-00.11-018 | 00 | 2000 | - Bounded external calls. | PENDING | | | |
| R-00.11-019 | 00 | 2001 | - Retry policy. | PENDING | | | |
| R-00.11-020 | 00 | 2002 | - Cancellation и fencing. | PENDING | | | |
| R-00.11-021 | 00 | 2003 | - Корректная обработка remote uncertainty. | PENDING | | | |
| R-00.11-022 | 00 | 2004 | - Безопасная работа с датами и валютами. | PENDING | | | |
| R-00.11-023 | 00 | 2008 | - Согласованные API-контракты. | PENDING | | | |
| R-00.11-024 | 00 | 2009 | - Shared query keys. | PENDING | | | |
| R-00.11-025 | 00 | 2010 | - Узкая корректная query invalidation. | PENDING | | | |
| R-00.11-026 | 00 | 2011 | - Отсутствие stale data после успешных mutations. | PENDING | | | |
| R-00.11-027 | 00 | 2012 | - Loading/error/empty states. | PENDING | | | |
| R-00.11-028 | 00 | 2013 | - Корректная работа mobile, desktop, PWA и Mini App. | PENDING | | | |
| R-00.11-029 | 00 | 2014 | - Accessibility. | PENDING | | | |
| R-00.11-030 | 00 | 2015 | - Keyboard behavior. | PENDING | | | |
| R-00.11-031 | 00 | 2016 | - Safe areas. | PENDING | | | |
| R-00.11-032 | 00 | 2017 | - Session recovery. | PENDING | | | |
| R-00.11-033 | 00 | 2018 | - Workspace switching. | PENDING | | | |
| R-00.11-034 | 00 | 2019 | - Persistence только необходимых данных. | PENDING | | | |
| R-00.11-035 | 00 | 2023 | Соблюдай `docs/runtime-cost-efficiency.md`. | PENDING | | | |
| R-00.11-036 | 00 | 2025 | Не добавляй: | PENDING | | | |
| R-00.11-037 | 00 | 2027 | - Постоянный idle polling. | PENDING | | | |
| R-00.11-038 | 00 | 2028 | - Бессмысленные cron jobs. | PENDING | | | |
| R-00.11-039 | 00 | 2029 | - Unbounded scans. | PENDING | | | |
| R-00.11-040 | 00 | 2030 | - N+1 queries. | PENDING | | | |
| R-00.11-041 | 00 | 2031 | - Unchanged-state writes. | PENDING | | | |
| R-00.11-042 | 00 | 2032 | - Heartbeat queries неактивных операций. | PENDING | | | |
| R-00.11-043 | 00 | 2033 | - Избыточные Telegram calls. | PENDING | | | |
| R-00.11-044 | 00 | 2034 | - Дублирующую telemetry. | PENDING | | | |
| R-00.11-045 | 00 | 2035 | - Неограниченный рост журналов. | PENDING | | | |
| R-00.11-046 | 00 | 2036 | - Неограниченные AI retries. | PENDING | | | |
| R-00.11-047 | 00 | 2038 | Используй due-driven scheduling, bounded batches, существующие индексы и retention. | PENDING | | | |
| R-00.11-048 | 00 | 2040 | Проверь производительность на 2, 100 и 1 000 каналах. | PENDING | | | |
| R-00.11-049 | 00 | 2042 | Разделяй фактические измерения и оценки. | PENDING | | | |

## 00.12

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.12-001 | 00 | 2046 | Не принимай работу на основании того, что агент сообщил «исправлено». | PENDING | | | |
| R-00.12-002 | 00 | 2048 | Для каждого требования должна существовать проверка. | PENDING | | | |
| R-00.12-003 | 00 | 2050 | Минимум: | PENDING | | | |
| R-00.12-004 | 00 | 2052 | - Happy path. | PENDING | | | |
| R-00.12-005 | 00 | 2053 | - Failure path. | PENDING | | | |
| R-00.12-006 | 00 | 2054 | - Регрессия описанного бага. | PENDING | | | |
| R-00.12-007 | 00 | 2055 | - Boundary cases. | PENDING | | | |
| R-00.12-008 | 00 | 2056 | - Permissions. | PENDING | | | |
| R-00.12-009 | 00 | 2057 | - Workspace/profile isolation. | PENDING | | | |
| R-00.12-010 | 00 | 2058 | - Concurrency, где применимо. | PENDING | | | |
| R-00.12-011 | 00 | 2059 | - Idempotency, где применимо. | PENDING | | | |
| R-00.12-012 | 00 | 2060 | - Restart recovery, где применимо. | PENDING | | | |
| R-00.12-013 | 00 | 2061 | - Timezone. | PENDING | | | |
| R-00.12-014 | 00 | 2062 | - Currency. | PENDING | | | |
| R-00.12-015 | 00 | 2063 | - Browser behavior. | PENDING | | | |
| R-00.12-016 | 00 | 2067 | Используй настоящую изолированную PostgreSQL для: | PENDING | | | |
| R-00.12-017 | 00 | 2069 | - Финансовых операций. | PENDING | | | |
| R-00.12-018 | 00 | 2070 | - Транзакционной целостности. | PENDING | | | |
| R-00.12-019 | 00 | 2071 | - Уникальных ограничений. | PENDING | | | |
| R-00.12-020 | 00 | 2072 | - CAS. | PENDING | | | |
| R-00.12-021 | 00 | 2073 | - Concurrent writes. | PENDING | | | |
| R-00.12-022 | 00 | 2074 | - Claims. | PENDING | | | |
| R-00.12-023 | 00 | 2075 | - Leases. | PENDING | | | |
| R-00.12-024 | 00 | 2076 | - Fencing. | PENDING | | | |
| R-00.12-025 | 00 | 2077 | - Migration tests. | PENDING | | | |
| R-00.12-026 | 00 | 2078 | - Import/export roundtrip. | PENDING | | | |
| R-00.12-027 | 00 | 2082 | Проверяй настоящий пользовательский интерфейс. | PENDING | | | |
| R-00.12-028 | 00 | 2084 | Недопустимо подменять checkout UI вызовом API и объявлять это полноценным E2E. | PENDING | | | |
| R-00.12-029 | 00 | 2086 | Проверь: | PENDING | | | |
| R-00.12-030 | 00 | 2088 | - Реальные формы. | PENDING | | | |
| R-00.12-031 | 00 | 2089 | - Сохранение. | PENDING | | | |
| R-00.12-032 | 00 | 2090 | - Отображение результата. | PENDING | | | |
| R-00.12-033 | 00 | 2091 | - Изменение и удаление. | PENDING | | | |
| R-00.12-034 | 00 | 2092 | - Reload. | PENDING | | | |
| R-00.12-035 | 00 | 2093 | - Network recovery. | PENDING | | | |
| R-00.12-036 | 00 | 2094 | - Mobile viewport. | PENDING | | | |
| R-00.12-037 | 00 | 2095 | - PWA. | PENDING | | | |
| R-00.12-038 | 00 | 2096 | - Mini App integration в доступном окружении. | PENDING | | | |
| R-00.12-039 | 00 | 2098 | Для Telegram-взаимодействий используй контролируемые тестовые адаптеры на границе интеграции, не подменяя внутреннюю бизнес-логику. | PENDING | | | |
| R-00.12-040 | 00 | 2100 | Реальные Telegram publication tests допускаются только в разрешённом тестовом канале по правилам AGENTS.md с контролируемой очисткой. | PENDING | | | |
| R-00.12-041 | 00 | 2104 | - Удалять падающий тест ради зелёного статуса. | PENDING | | | |
| R-00.12-042 | 00 | 2105 | - Ослаблять assertions. | PENDING | | | |
| R-00.12-043 | 00 | 2106 | - Добавлять произвольные retries вместо исправления flaky behavior. | PENDING | | | |
| R-00.12-044 | 00 | 2107 | - Выдавать mock-тест за production verification. | PENDING | | | |
| R-00.12-045 | 00 | 2108 | - Считать skipped тест пройденным. | PENDING | | | |
| R-00.12-046 | 00 | 2109 | - Скрывать failed checks. | PENDING | | | |
| R-00.12-047 | 00 | 2110 | - Утверждать, что сценарий работает, если он не проверен. | PENDING | | | |

## 00.13

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.13-001 | 00 | 2114 | Перед каждым значимым выпуском используй актуальные правила AGENTS.md и фактические package scripts. | PENDING | | | |
| R-00.13-002 | 00 | 2116 | Проверяй применимые команды: | PENDING | | | |
| R-00.13-003 | 00 | 2118 | - Prisma validation. | PENDING | | | |
| R-00.13-004 | 00 | 2119 | - Prisma generation. | PENDING | | | |
| R-00.13-005 | 00 | 2120 | - Migration verification. | PENDING | | | |
| R-00.13-006 | 00 | 2121 | - Backend Jest. | PENDING | | | |
| R-00.13-007 | 00 | 2122 | - Frontend Vitest. | PENDING | | | |
| R-00.13-008 | 00 | 2123 | - PostgreSQL integration tests. | PENDING | | | |
| R-00.13-009 | 00 | 2124 | - Browser E2E. | PENDING | | | |
| R-00.13-010 | 00 | 2125 | - Shared typecheck. | PENDING | | | |
| R-00.13-011 | 00 | 2126 | - API typecheck. | PENDING | | | |
| R-00.13-012 | 00 | 2127 | - Web typecheck. | PENDING | | | |
| R-00.13-013 | 00 | 2128 | - Builds. | PENDING | | | |
| R-00.13-014 | 00 | 2129 | - Architecture check. | PENDING | | | |
| R-00.13-015 | 00 | 2130 | - Architecture strict. | PENDING | | | |
| R-00.13-016 | 00 | 2131 | - Lint delta. | PENDING | | | |
| R-00.13-017 | 00 | 2132 | - i18n. | PENDING | | | |
| R-00.13-018 | 00 | 2133 | - Tooling tests. | PENDING | | | |
| R-00.13-019 | 00 | 2134 | - Graphify update. | PENDING | | | |
| R-00.13-020 | 00 | 2135 | - Git diff check. | PENDING | | | |
| R-00.13-021 | 00 | 2136 | - AI synchronization gates. | PENDING | | | |
| R-00.13-022 | 00 | 2137 | - `pnpm release:check`. | PENDING | | | |
| R-00.13-023 | 00 | 2138 | - Hosted GitHub CI. | PENDING | | | |
| R-00.13-024 | 00 | 2140 | Не выполняй все тяжёлые suites после каждого изменения одной строки, если они не относятся к изменению. | PENDING | | | |
| R-00.13-025 | 00 | 2142 | Но перед значимым release запускай полный необходимый набор проверок. | PENDING | | | |
| R-00.13-026 | 00 | 2144 | Проверяй, что финальный commit соответствует протестированному коду. | PENDING | | | |
| R-00.13-027 | 00 | 2146 | Hosted CI должен проверять точный кандидат. | PENDING | | | |
| R-00.13-028 | 00 | 2148 | Не обходи pre-push guards. | PENDING | | | |
| R-00.13-029 | 00 | 2150 | Не увеличивай лимиты, не отключай тесты и не изменяй CI ради формального зелёного результата. | PENDING | | | |
| R-00.13-030 | 00 | 2152 | Если существующий legacy lint-долг допускается штатным release gate, отдельно проверяй отсутствие новых нарушений. | PENDING | | | |

## 00.14

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.14-001 | 00 | 2156 | Разработка и локальное тестирование должны выполняться автономно без запросов подтверждения на каждую мелкую операцию. | PENDING | | | |
| R-00.14-002 | 00 | 2158 | Используй: | PENDING | | | |
| R-00.14-003 | 00 | 2160 | - Локальные файлы. | PENDING | | | |
| R-00.14-004 | 00 | 2161 | - Git diff. | PENDING | | | |
| R-00.14-005 | 00 | 2162 | - Изолированные тестовые базы. | PENDING | | | |
| R-00.14-006 | 00 | 2163 | - Read-only production SQL. | PENDING | | | |
| R-00.14-007 | 00 | 2164 | - Read-only infrastructure diagnostics. | PENDING | | | |
| R-00.14-008 | 00 | 2165 | - Локальные commits и branches согласно правилам проекта. | PENDING | | | |
| R-00.14-009 | 00 | 2167 | Не считай общий запрос на разработку неограниченным разрешением на любые production-операции. | PENDING | | | |
| R-00.14-010 | 00 | 2169 | Не выполняй без применимого разрешения: | PENDING | | | |
| R-00.14-011 | 00 | 2171 | - Ручное изменение production финансовых данных. | PENDING | | | |
| R-00.14-012 | 00 | 2172 | - Исторический repair. | PENDING | | | |
| R-00.14-013 | 00 | 2173 | - Удаление данных. | PENDING | | | |
| R-00.14-014 | 00 | 2174 | - Необратимые migrations. | PENDING | | | |
| R-00.14-015 | 00 | 2175 | - Изменение инфраструктуры. | PENDING | | | |
| R-00.14-016 | 00 | 2176 | - Создание дополнительных платных сервисов. | PENDING | | | |
| R-00.14-017 | 00 | 2177 | - Отправку реальных рекламных публикаций ради тестирования. | PENDING | | | |
| R-00.14-018 | 00 | 2178 | - Массовый outreach. | PENDING | | | |
| R-00.14-019 | 00 | 2179 | - Раскрытие secrets. | PENDING | | | |
| R-00.14-020 | 00 | 2181 | Для штатного production deployment используй явно предоставленные полномочия текущего окружения и пользователя. | PENDING | | | |
| R-00.14-021 | 00 | 2183 | Если разрешение на конкретный класс релизных операций уже предоставлено, не запрашивай его повторно для тех же действий в согласованном scope. | PENDING | | | |
| R-00.14-022 | 00 | 2185 | Если production approval действительно требуется, подготовь точный release candidate и runbook, зафиксируй блокер и продолжай независимые безопасные задачи. | PENDING | | | |
| R-00.14-023 | 00 | 2187 | Не теряй прогресс и не отменяй весь roadmap из-за отсутствия одного внешнего разрешения. | PENDING | | | |
| R-00.14-024 | 00 | 2189 | Не развёртывай непроверенные изменения. | PENDING | | | |
| R-00.14-025 | 00 | 2191 | Не выполняй force push. | PENDING | | | |
| R-00.14-026 | 00 | 2193 | Не восстанавливай всю production-базу для rollback одного функционального исправления. | PENDING | | | |
| R-00.14-027 | 00 | 2195 | После разрешённого deployment проверяй фактический deployed commit, health, логи, бизнес-инварианты и результаты production smoke. | PENDING | | | |

## 00.15

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.15-001 | 00 | 2199 | Не присылай пользователю тысячи строк внутренних логов. | PENDING | | | |
| R-00.15-002 | 00 | 2201 | После начала и завершения каждого значимого этапа показывай компактный отчёт. | PENDING | | | |
| R-00.15-003 | 00 | 2203 | Пример: | PENDING | | | |
| R-00.15-004 | 00 | 2205 | NEXELOQ & GROSHLY — DEVELOPMENT PROGRESS | PENDING | | | |
| R-00.15-005 | 00 | 2207 | Общий прогресс: 6/25. | PENDING | | | |
| R-00.15-006 | 00 | 2209 | Текущий этап: PROMPT №03. | PENDING | | | |
| R-00.15-007 | 00 | 2211 | Статус: INDEPENDENT_REVIEW. | PENDING | | | |
| R-00.15-008 | 00 | 2213 | Текущий commit: фактический SHA. | PENDING | | | |
| R-00.15-009 | 00 | 2215 | Реализовано: | PENDING | | | |
| R-00.15-010 | 00 | 2217 | - Подтверждённые изменения. | PENDING | | | |
| R-00.15-011 | 00 | 2219 | Проверено: | PENDING | | | |
| R-00.15-012 | 00 | 2221 | - PostgreSQL integration: фактический результат. | PENDING | | | |
| R-00.15-013 | 00 | 2222 | - Backend tests: фактический результат. | PENDING | | | |
| R-00.15-014 | 00 | 2223 | - Browser E2E: фактический результат. | PENDING | | | |
| R-00.15-015 | 00 | 2224 | - Typecheck/build: фактический результат. | PENDING | | | |
| R-00.15-016 | 00 | 2226 | Найденные проблемы: | PENDING | | | |
| R-00.15-017 | 00 | 2228 | - Подтверждённые findings. | PENDING | | | |
| R-00.15-018 | 00 | 2230 | Следующее действие: | PENDING | | | |
| R-00.15-019 | 00 | 2232 | - Конкретная задача. | PENDING | | | |
| R-00.15-020 | 00 | 2234 | Ожидающие разрешения: | PENDING | | | |
| R-00.15-021 | 00 | 2236 | - Только реальные approval blockers. | PENDING | | | |
| R-00.15-022 | 00 | 2238 | После завершения review, если найдены ошибки, не прекращай работу. Покажи, что начат цикл исправления, затем продолжи. | PENDING | | | |
| R-00.15-023 | 00 | 2240 | Не показывай процент, основанный на субъективном ощущении выполненной работы. | PENDING | | | |
| R-00.15-024 | 00 | 2242 | Считай прогресс по фактически завершённым этапам и принятым требованиям. | PENDING | | | |
| R-00.15-025 | 00 | 2244 | Локально выполненные, выпущенные и production-verified этапы показывай отдельно. | PENDING | | | |

## 00.16

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.16-001 | 00 | 2248 | Создай REQUIREMENTS_TRACEABILITY.md. | PENDING | | | |
| R-00.16-002 | 00 | 2250 | Каждое пользовательское требование из этого master prompt должно получить уникальный ID. | PENDING | | | |
| R-00.16-003 | 00 | 2252 | Для каждого требования укажи: | PENDING | | | |
| R-00.16-004 | 00 | 2254 | - Исходное описание. | PENDING | | | |
| R-00.16-005 | 00 | 2255 | - Номер этапа. | PENDING | | | |
| R-00.16-006 | 00 | 2256 | - Текущий статус. | PENDING | | | |
| R-00.16-007 | 00 | 2257 | - Файлы реализации. | PENDING | | | |
| R-00.16-008 | 00 | 2258 | - Тесты. | PENDING | | | |
| R-00.16-009 | 00 | 2259 | - Доказательство выполнения. | PENDING | | | |
| R-00.16-010 | 00 | 2260 | - Известные ограничения. | PENDING | | | |
| R-00.16-011 | 00 | 2262 | Перед завершением проекта выполни независимую сверку всего master prompt с REQUIREMENTS_TRACEABILITY.md. | PENDING | | | |
| R-00.16-012 | 00 | 2264 | Нельзя исключать требования только потому, что они сложные, требуют много времени или относятся к неудобной части архитектуры. | PENDING | | | |
| R-00.16-013 | 00 | 2266 | Если конкретная возможность объективно не поддерживается внешним API, сохрани её в реестре со статусом BLOCKED и доказательством ограничения. | PENDING | | | |
| R-00.16-014 | 00 | 2268 | Не подменяй невыполнимую возможность более простой и не объявляй её выполненной без согласования. | PENDING | | | |

## 00.17

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.17-001 | 00 | 2272 | Не завершай весь процесс в следующих случаях: | PENDING | | | |
| R-00.17-002 | 00 | 2274 | - Закончен только текущий промпт. | PENDING | | | |
| R-00.17-003 | 00 | 2275 | - Написан roadmap, но нет реализации. | PENDING | | | |
| R-00.17-004 | 00 | 2276 | - Реализован backend, но отсутствует необходимый frontend. | PENDING | | | |
| R-00.17-005 | 00 | 2277 | - Реализован интерфейс без работающего backend. | PENDING | | | |
| R-00.17-006 | 00 | 2278 | - Есть failing regression. | PENDING | | | |
| R-00.17-007 | 00 | 2279 | - Не завершён независимый review. | PENDING | | | |
| R-00.17-008 | 00 | 2280 | - Не выполнен обязательный integration test. | PENDING | | | |
| R-00.17-009 | 00 | 2281 | - Не проверен основной пользовательский сценарий. | PENDING | | | |
| R-00.17-010 | 00 | 2282 | - Production release ожидает разрешения, но остаётся независимая локальная работа. | PENDING | | | |
| R-00.17-011 | 00 | 2283 | - Обнаружена проблема, которую можно исправить в доступном окружении. | PENDING | | | |
| R-00.17-012 | 00 | 2285 | Если достигнут объективный лимит контекста или времени выполнения: | PENDING | | | |
| R-00.17-013 | 00 | 2287 | 1. Сохрани актуальное состояние в execution ledger. | PENDING | | | |
| R-00.17-014 | 00 | 2288 | 2. Сохрани изменения безопасно. | PENDING | | | |
| R-00.17-015 | 00 | 2289 | 3. Укажи точный текущий этап и последнюю завершённую фазу. | PENDING | | | |
| R-00.17-016 | 00 | 2290 | 4. Укажи незавершённые тесты и команды. | PENDING | | | |
| R-00.17-017 | 00 | 2291 | 5. Обнови NEXT_ACTION.md. | PENDING | | | |
| R-00.17-018 | 00 | 2292 | 6. Продолжи через доступный механизм возобновления или следующий сеанс. | PENDING | | | |
| R-00.17-019 | 00 | 2294 | Не заявляй, что работа продолжится автоматически, если среда не предоставляет такого механизма. | PENDING | | | |
| R-00.17-020 | 00 | 2296 | Не начинай заново уже подтверждённые этапы после восстановления контекста. | PENDING | | | |

## 00.18

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.18-001 | 00 | 2300 | После завершения №17 проведи итоговый сквозной аудит всей системы. | PENDING | | | |
| R-00.18-002 | 00 | 2302 | Повтори наиболее критические сценарии: | PENDING | | | |
| R-00.18-003 | 00 | 2304 | - Рекламные сделки и финансы. | PENDING | | | |
| R-00.18-004 | 00 | 2305 | - Частичные погашения долгов. | PENDING | | | |
| R-00.18-005 | 00 | 2306 | - Мгновенные возвраты. | PENDING | | | |
| R-00.18-006 | 00 | 2307 | - Несколько участников расходов. | PENDING | | | |
| R-00.18-007 | 00 | 2308 | - Регулярные платежи. | PENDING | | | |
| R-00.18-008 | 00 | 2309 | - Распределение расходов по категориям. | PENDING | | | |
| R-00.18-009 | 00 | 2310 | - Создание и перенос ВП. | PENDING | | | |
| R-00.18-010 | 00 | 2311 | - Реальная Telegram-публикация. | PENDING | | | |
| R-00.18-011 | 00 | 2312 | - Перепланирование. | PENDING | | | |
| R-00.18-012 | 00 | 2313 | - Daily publication reports. | PENDING | | | |
| R-00.18-013 | 00 | 2314 | - AI Content Generation. | PENDING | | | |
| R-00.18-014 | 00 | 2315 | - Мультиканальная генерация. | PENDING | | | |
| R-00.18-015 | 00 | 2316 | - Lead Discovery. | PENDING | | | |
| R-00.18-016 | 00 | 2317 | - CRM matching. | PENDING | | | |
| R-00.18-017 | 00 | 2318 | - Market analytics. | PENDING | | | |
| R-00.18-018 | 00 | 2319 | - Органическая аналитика. | PENDING | | | |
| R-00.18-019 | 00 | 2320 | - Web/PWA/Mini App authentication. | PENDING | | | |
| R-00.18-020 | 00 | 2321 | - Voice transcription. | PENDING | | | |
| R-00.18-021 | 00 | 2322 | - Durable operations. | PENDING | | | |
| R-00.18-022 | 00 | 2323 | - Restart recovery. | PENDING | | | |
| R-00.18-023 | 00 | 2324 | - Calendar conflicts. | PENDING | | | |
| R-00.18-024 | 00 | 2325 | - Mobile UI. | PENDING | | | |
| R-00.18-025 | 00 | 2326 | - Telegram custom emoji reports. | PENDING | | | |
| R-00.18-026 | 00 | 2327 | - Import/export/restore. | PENDING | | | |
| R-00.18-027 | 00 | 2329 | Проверь отсутствие регрессий в ранее существовавших функциях. | PENDING | | | |
| R-00.18-028 | 00 | 2331 | Сверь все requirements IDs. | PENDING | | | |
| R-00.18-029 | 00 | 2333 | Проверь финальную архитектуру, зависимости, CI, базы данных, runtime cost и release readiness. | PENDING | | | |

## 00.19

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.19-001 | 00 | 2337 | Работа считается полностью выполненной только тогда, когда: | PENDING | | | |
| R-00.19-002 | 00 | 2339 | - Все обязательные этапы roadmap реализованы. | PENDING | | | |
| R-00.19-003 | 00 | 2340 | - Все обязательные пользовательские требования имеют доказательства выполнения. | PENDING | | | |
| R-00.19-004 | 00 | 2341 | - Все применимые обязательные тесты успешно пройдены. | PENDING | | | |
| R-00.19-005 | 00 | 2342 | - Все подтверждённые P0 и P1 закрыты. | PENDING | | | |
| R-00.19-006 | 00 | 2343 | - Независимый review не выявляет блокеров. | PENDING | | | |
| R-00.19-007 | 00 | 2344 | - Production-ready кандидаты подготовлены. | PENDING | | | |
| R-00.19-008 | 00 | 2345 | - Разрешённые релизы выпущены и проверены. | PENDING | | | |
| R-00.19-009 | 00 | 2346 | - Архитектура согласована. | PENDING | | | |
| R-00.19-010 | 00 | 2347 | - Нет скрытых недоработок, временных заглушек и необъяснённых skips. | PENDING | | | |
| R-00.19-011 | 00 | 2348 | - Документация актуальна. | PENDING | | | |
| R-00.19-012 | 00 | 2350 | Если какие-либо обязательные требования остаются заблокированными внешними ограничениями, итоговый статус должен быть PARTIALLY COMPLETED или BLOCKED, а не ALL DONE. | PENDING | | | |
| R-00.19-013 | 00 | 2352 | Формат финального отчёта: | PENDING | | | |
| R-00.19-014 | 00 | 2354 | - COMPLETED ROADMAP. | PENDING | | | |
| R-00.19-015 | 00 | 2355 | - REQUIREMENTS COVERAGE. | PENDING | | | |
| R-00.19-016 | 00 | 2356 | - TEST RESULTS. | PENDING | | | |
| R-00.19-017 | 00 | 2357 | - INDEPENDENT REVIEW. | PENDING | | | |
| R-00.19-018 | 00 | 2358 | - DATABASE INTEGRITY. | PENDING | | | |
| R-00.19-019 | 00 | 2359 | - PUBLICATION RELIABILITY. | PENDING | | | |
| R-00.19-020 | 00 | 2360 | - FINANCIAL INTEGRITY. | PENDING | | | |
| R-00.19-021 | 00 | 2361 | - INFRASTRUCTURE HEALTH. | PENDING | | | |
| R-00.19-022 | 00 | 2362 | - RELEASE HISTORY. | PENDING | | | |
| R-00.19-023 | 00 | 2363 | - REMAINING BLOCKERS. | PENDING | | | |
| R-00.19-024 | 00 | 2364 | - FINAL STATUS. | PENDING | | | |

## 00.20

| ID | Этап | Строка | Описание | Статус | Файлы | Тесты | Доказательства и ограничения |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| R-00.20-001 | 00 | 2368 | Сразу проверь локальный путь `~/Documents/Telegram-App`. | PENDING | | | |
| R-00.20-002 | 00 | 2370 | Изучи актуальное состояние репозитория. | PENDING | | | |
| R-00.20-003 | 00 | 2372 | Восстанови контекст REL-011 и предыдущего аудита. | PENDING | | | |
| R-00.20-004 | 00 | 2374 | Создай постоянный execution ledger. | PENDING | | | |
| R-00.20-005 | 00 | 2376 | Сформируй технический промпт завершения №02.2 на основании фактического локального diff. | PENDING | | | |
| R-00.20-006 | 00 | 2378 | Устрани оставшиеся блокеры. | PENDING | | | |
| R-00.20-007 | 00 | 2380 | Выполни тестирование и независимый review. | PENDING | | | |
| R-00.20-008 | 00 | 2382 | После завершения автоматически сформируй PROMPT №03 и перейди к его реализации. | PENDING | | | |
| R-00.20-009 | 00 | 2384 | Продолжай последовательно по roadmap. | PENDING | | | |
| R-00.20-010 | 00 | 2386 | Не возвращай пользователю только план или рекомендацию самостоятельно отправить следующий промпт. | PENDING | | | |
| R-00.20-011 | 00 | 2388 | Требуется реальное выполнение разработки в доступном исполнительном окружении. | PENDING | | | |
