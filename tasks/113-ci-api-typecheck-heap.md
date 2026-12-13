---
id: 113
title: Устранить исчерпание heap Node в API typecheck на CI
project: nexeloq
stage: 1
origin: coordinator
status: done
order: 4
depends: []
links: PR #141; подтверждено повторным CI #131, #139 и #140
estimate: 1
---
Обязательный API typecheck регулярно завершается с кодом 134 и JavaScript heap out of memory при лимите 4096 MiB. Увеличить лимит только для процесса tsc. Приёмка: запустить api-checks в GitHub Actions с обычной тестовой PostgreSQL и подтвердить успешные typecheck и остальные шаги. Продовые данные и Telegram-каналы для изменения CI не нужны.

Приёмка, 2026-12-13. API typecheck прошёл с 6144 MiB в PR исправления и в трёх ранее заблокированных PR.
