---
id: 9730
title: "Новый дизайн: адрес /new на всём сайте"
project: nexeloq
stage: 2
status: in_progress
order: 9
depends: [9702]
links: "#2023"
origin: owner
estimate: 4
---
Владелец (24.12.2026): открыл `nexeloq.com/new/...` — весь сайт в новом дизайне, и все дальнейшие ссылки и переходы остаются с `/new`; переключать дизайн в меню не нужно. Раньше `/new` один раз перенаправлял на обычный адрес с временной cookie.

Требования: `docs/design-system/nexeloq-v2/OWNER_REQUIREMENTS.md`, раздел 1. Файлы: `proxy.ts`, `lib/new-design-url.ts`, `components/navigation/*`, `providers/appearance-provider.tsx`, вход и выход, `sw.js`, `new.webmanifest`.

Приёмка: в профиле выбран старый дизайн. `/new/finance` без входа ведёт на `/new/login` и после входа возвращает на `/new/finance`; меню, обновление страницы, «назад», `/new/ai` и ссылка с id канала остаются с `/new`; `/finance` в той же вкладке открывает старый дизайн; «Открыть старый дизайн» уводит с `/new`.
