---
id: 2176
title: Повтор задачи 2175: окно импорта календаря недостижимо из интерфейса
project: nexeloq
stage: 2
status: queued
order: 2176
depends: [2175]
links: повтор задачи 2175
origin: agent
estimate: 1
---
Повтор задачи 2175. Приёмка на проде (версия ff5527657453e9616985348b81d10397c328a193, workspace Test, канал Test Hi Bot) не смогла открыть `TelegramCalendarImportModal`: кнопка «Import» ставит только `importMode="unified"` (`telegram-posts-header-workflows.tsx`), а режим `"calendar"` выставляется лишь вкладками `ChannelImportNavigation` из окон posts/groups/reimport, которые из «Import» недостижимы. Единое окно импорта отвечает «Поддерживается только версия 1» на план `{items:[{postId,scheduledAt}]}`. Нужно: решить, вернуть вход в окно календаря или перенести ожидание/успех/ошибку в единый импорт (`unified-import-calendar-preview.tsx`), и после этого проверить сценарий 2175 на проде (ожидание с загрузчиком в теле, ошибка оставляет окно, успех закрывает с одним уведомлением), на телефоне и десктопе.
