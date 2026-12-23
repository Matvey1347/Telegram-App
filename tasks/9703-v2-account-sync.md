---
id: 9703
title: "Выбор дизайна хранится в аккаунте"
project: nexeloq
stage: 2
status: accepting
order: 4
depends: [9700]
links:
origin: owner
estimate: 3
---
Сейчас выбор хранится в браузере, а у Telegram свой браузер. Добавить поле в профиль пользователя (миграция, контракт shared, `account/shell`), как у языка: cookie для первого кадра, аккаунт как источник правды; ошибка сохранения откатывает выбор.

Спецификация: `docs/design-system/nexeloq-v2/SPEC.md` (правила двух дизайнов в разделе 1). Группа 1; файлы: `apps/api identity/account, prisma, packages/shared, providers/appearance-provider.tsx`.

Приёмка: Выбрать новый дизайн на компьютере, открыть Nexeloq в Telegram на телефоне тем же тестовым аккаунтом: дизайн новый. У пользователя без выбора остаётся текущий.
