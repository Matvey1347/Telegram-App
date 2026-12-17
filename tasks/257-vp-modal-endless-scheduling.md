---
id: 257
title: Окно New Direct VP крутит «Scheduling…» бесконечно после создания ВП
project: nexeloq
stage: 1
origin: owner
status: in_progress
order: 257
depends: []
links: R257
estimate: 1
---
Причина: после успешной отправки submittingSchedule не сбрасывался (только в catch), модалка остаётся смонтированной, при повторном открытии кнопка «Scheduling…» disabled и лоадер.
Фикс: сброс в finally и при каждом открытии окна. Регрессионный тест: создать → закрыть → открыть, и после ошибки запроса.
