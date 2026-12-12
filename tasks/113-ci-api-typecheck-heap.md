---
id: 113
title: Устранить исчерпание heap Node в API typecheck на CI
project: nexeloq
stage: 1
origin: coordinator
status: in_progress
order: 4
depends: []
links: PR #131, #138, #139
estimate: 1
---
Обязательный API typecheck регулярно завершается с кодом 134 и JavaScript heap out of memory при лимите 4096 MiB. Увеличить лимит только для процесса tsc. Приёмка: запустить api-checks в GitHub Actions с обычной тестовой PostgreSQL и подтвердить успешные typecheck и остальные шаги. Продовые данные и Telegram-каналы для изменения CI не нужны.
