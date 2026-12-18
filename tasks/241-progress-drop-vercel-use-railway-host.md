---
id: 241
title: Страница прогресса только на Railway (progress.nexeloq.com), убрать Vercel
project: nexeloq
stage: 1
status: done
order: 241
depends: []
links: tools/agents/progress.mjs, tools/agents/snapshot.mjs, tools/agents/progress-publisher.mjs, tools/agents/digest-html.mjs
origin: owner
estimate: 2
---
Владелец (2026-12-16): все деплоится на Railway, Vercel для страницы прогресса не нужен. Сейчас публикатор прогресса выкладывает страницу и на Vercel (`deploySite` в `tools/agents/snapshot.mjs`, `npx vercel deploy`), и на приватный Railway-хост `progress.nexeloq.com` (`progressHostPublisher`). Vercel Hobby упирается в дневной лимит деплоев команды, из-за чего публикация зависала в `pending: vercel-limit`.

Сделать:
- Публикация только на Railway-хост: в `publish()` (`tools/agents/progress.mjs`) заменить `deploySite` на `progressHostPublisher`; результат, отличный от `host-published`, считать `deploy-failed` и сохранять в `pending`. Убрать причину `vercel-limit`, дневной потолок `daily-cap` и счётчик `site-deploys-today` (лимит Vercel; Railway-хост его не имеет), оставить троттлинг по времени.
- Удалить из `snapshot.mjs` `deploySite`, `VERCEL_PROJECT`, запись `vercel.json` и `.vercel/project.json`; в комментариях убрать упоминания Vercel.
- `SITE_URL` по умолчанию `https://progress.nexeloq.com` (письма-сводки и ссылки в `digest-html.mjs` ведут туда). Тексты причин в `digest-html.mjs` и `progress-local.mjs`: убрать «Vercel», оставить «pending / deploy-failed».
- Таблицу деплоев в сводке (`digest-html.mjs`, колонка vercel) оставить, только если данные приходят из реальных источников; иначе убрать колонку.
- Обновить тесты `progress.test.mjs`, `progress-publisher.test.mjs`, `progress-local.test.mjs` (подставить фиктивный хост вместо фальшивого `npx vercel`), добавить тест: сбой хоста даёт `deploy-failed`, повтор после успеха публикует.
- Документация: `docs/agents/PROGRESS_AND_USAGE.md` и другие упоминания Vercel для progress.

Приёмка локально: `node tools/agents/progress.mjs watch --once` публикует на `progress.nexeloq.com` без обращения к Vercel, ссылка из письма ведёт на него. Прод не затрагивается (инструментарий агентов на Mac владельца).

проверено: 2026-12-18 UTC, версия прода dc4a356f0 (инструментарий агентов, прод не затронут; код задачи 7baf39ac3 в main), `watch --once` на публикующем чекауте: `site: idle`, без ошибок и без обращения к Vercel; упоминаний Vercel в tools/agents нет; тесты progress/publisher/local 22/22, включая сбой хоста -> deploy-failed и повтор после успеха; progress.nexeloq.com отвечает 401 (приватный, Basic). Тестовых данных не создавалось.
