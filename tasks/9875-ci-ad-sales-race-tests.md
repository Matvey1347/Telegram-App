---
id: 9875
title: CI запускает гонки рекламы на Postgres и падает, если их пропустили
project: nexeloq
stage: 2
status: in_progress
order: 12
depends: []
origin: agent
estimate: 1
---
Наборы `apps/api/src/domains/telegram/telegram-ad-sales/*.postgres.integration.spec.ts`
проверяют деньги и гонки продаж на настоящем Postgres. Трём из четырёх нужна
переменная `AD_SALES_TEST_DATABASE_URL`. В `.github/workflows/ci.yml` (job
`api-checks`) её нет, поэтому тесты пропускаются, а CI зелёный. Найдено
24.12.2026 при проверке #2164.

Сделать:

- в `api-checks` запускать эти наборы на одноразовой базе. Имя базы должно
  начинаться с `ad_sales_qa_`: тесты сами отказываются работать с другой, эту
  защиту не ослаблять. Схему накатывать через `pnpm db:deploy:safe`;
- запускать их с `--runInBand`: параллельно на одной базе они падают на
  конфликтах Serializable;
- в CI без этой переменной падать с понятным текстом, а не пропускать молча.
  Локально без базы по-прежнему пропускать;
- посмотреть остальные наборы с `*_TEST_DATABASE_URL`, которых нет в `ci.yml`
  (например, `CRM_TAG_`, `DASHBOARD_`, `LEAD_*`, `AI_POSTING_`), и записать
  здесь, какие ещё пропускаются. Включать их отдельной задачей.

Приёмка: в журнале CI видно, что наборы рекламы прошли и пропущенных среди них
нет; если убрать переменную из `ci.yml`, `api-checks` падает.

До этого для каждого PR, который трогает продажи или отмену, наборы гоняют
локально вместе с `main`, результат пишут в PR.

## Что сделано

- `api-checks` ставит `AD_SALES_TEST_DATABASE_URL` на одноразовую базу `ad_sales_qa_ci`
  (создаётся шагом `Create one-off ad-sales QA database`), схема через `pnpm db:deploy:safe`.
- Отдельный шаг `Ad-sales money and race suites` запускает четыре `telegram-ad-sales/*integration.spec.ts`
  с `--runInBand`. Без переменной в CI `resolveAdSalesTestDatabaseUrl()` кидает ошибку, и job падает.
  Локально без базы наборы по-прежнему пропускаются.
- `telegram-ad-campaign-history` больше не берёт `DATABASE_URL` в CI: тот же helper, та же переменная.

## Пропускаются в CI из-за отсутствующих `*_TEST_DATABASE_URL` (не в `ci.yml`)

Нужна отдельная задача на включение; эта задача их не трогает.

- `AI_POSTING_SETTINGS_TEST_DATABASE_URL`: telegram-ai-posting-settings.postgres.integration
- `AI_POSTING_TEST_DATABASE_URL`: telegram-ai-posting-dispatch.postgres, telegram-ai-posting-structure.postgres
- `AI_SYNC_TEST_DATABASE_URL`: ai-local-sync.postgres
- `BOT_ADS_TEST_DATABASE_URL`: bot-ads.postgres.integration
- `CRM_TAG_TEST_DATABASE_URL`: telegram-crm-tag-deletion.postgres
- `DASHBOARD_TEST_DATABASE_URL`: dashboard-insights-read.postgres.integration, dashboard-comparison.postgres.integration
- `FINANCE_ANALYTICS_TEST_DATABASE_URL`: finance-analytics.postgres
- `LEAD_ACCEPTANCE_TEST_DATABASE_URL`: lead-ui-queue.integration, lead-selected-acceptance.integration
- `LEAD_CLAIM_TEST_DATABASE_URL`: lead-analysis-claim.integration
- `LEAD_CONTACT_TEST_DATABASE_URL`: lead-contact-resolver.integration
- `LEAD_EXECUTOR_TEST_DATABASE_URL`: lead-durable-ai, lead-analysis-executor, lead-pipeline (`.integration`)
- `LEAD_LOAD_TEST_DATABASE_URL`: lead-load.integration
- `LEAD_METADATA_TEST_DATABASE_URL`: ai-media-budget, lead-media-pilot-service, lead-metadata-refresh, lead-text-media (`.integration`)
- `LEAD_SAVED_EVIDENCE_TEST_DATABASE_URL`: lead-saved-evidence.integration
- `SESSION_TEST_DATABASE_URL`: session-cookie (unit spec, not postgres)

Уже в `ci.yml`: `AI_USAGE`, `BASELINE`, `FINANCE_DEBT`, `INVITE_LINKS`, `MEMBER_FINANCE`, `PUBLICATION`, `SOURCE_STATE`.
