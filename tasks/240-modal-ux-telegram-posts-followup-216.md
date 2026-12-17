---
id: 240
title: Единый UX сохранения в модалках: остаток задачи 216 (ссылка на пост Telegram, ручная коррекция аналитики, восстановление из истории)
project: nexeloq
stage: 2
status: accepting
order: 240
depends: [216]
links: задача 216 (срез 1: перенос, группы, публикация, расписание, сброс в черновики), задача 210
origin: owner
estimate: 2
---
Остаток серии 216 (срез 1 урезан до ~300 строк): `managed-post-telegram-link.tsx` (сохранение и проверка ссылки: `loading` у `Modal`, кнопки в `footer`, inline-ошибку убрать в пользу одного алерта через `useModalAction`), `channel-analytics/channel-analytics-posts-table.tsx` (`PostManualMetricsEditor`: окно закрывается только после успеха сохранения, сейчас закрывается сразу), `managed-post-history-modal.tsx` (восстановление ревизии: `restorePending` в `loading`, ошибка не закрывает окно). Read-only окна `publication-calendar-slot-modal.tsx` и `managed-post-usage-modal.tsx` проверены в 216: правки не нужны. Регрессии как в 216, приёмка локально в превью (телефон и десктоп).
