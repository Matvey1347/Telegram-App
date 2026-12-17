---
id: 38
title: Saved messages: лишние поля и старая ссылка в Telegram
project: nexeloq
stage: 1
status: done
order: 98
depends: [5]
links: PR #64
estimate: 3
---
В модалке saved messages убрать каналы (если видно network) и last update. Баг: после смены ссылки одиночной хитрости в channels info (внешние и внутренние) интерфейс пишет «всё правильно», а в Telegram уходит старая нерабочая ссылка. Близко к задаче 5 (шаблоны CRM): проверить общий источник текста.

проверено: 2026-12-17 UTC, версия ee4dd95e (api) / ad627dea (web), на проде в модалке saved messages шаблон с network-областью показывает только «All network» без списка каналов и без «updated»; тестовый шаблон ZZ-T38-VERIFY создан и удалён через приложение, список снова пуст; подмена закреплённой инвайт-ссылки в живом Telegram не прогонялась (покрыто spec в PR #64 и CI).
