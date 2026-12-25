---
id: 9994
title: "Деньги v2: формы счёта и категории на языке интерфейса"
project: nexeloq
stage: 2
status: in_progress
order: 9
depends: []
links:
origin: agent
estimate: 1
---
Найдено при приёмке 9861 на проде (1f4404aa, 2026-12-25). Страница «Деньги» на русском, а окна из неё на английском.

Как увидеть: `/new/finance` на русском, 390 или 1440 px. «Создать счёт»: «Create account», «Name», «Member», «Currency», «Opening investment», «Cancel», «Save». «+ Категория расходов»: «Create category» и поля. То же при изменении.

Причина: `AccountModal` и окно категории в `apps/web/src/components/features/finance/internal/finance-overview-modals.tsx` пишут подписи текстом, без каталога `money`.

Приёмка: на 390 и 1440 px окна создания и изменения счёта и категории полностью на русском, при английском интерфейсе на английском; сохранение работает как раньше. Старый `/old/finance` прежний. Регрессионный тест на русские подписи.
