# Оптимизатор (постоянный тред рядом с «Координатором»)

Dev-only. Задача 138, основа: задача 103 и `docs/agents/COST_OPTIMIZER_PLAN.md`.

- Будильник: LaunchAgent `com.nexeloq.optimizer` раз в час запускает
  `node tools/agents/optimizer.mjs` (без модели). Он собирает короткий отчёт:
  доля координации против порога 25% (`cost-ratio.mjs`), несколько открытых PR
  на задачу, треды, остановленные диспетчером за 90 мин без прогресса, очередь
  CI и устаревшие прогоны, лимиты аккаунтов. Отправляет его треду
  «Оптимизатор», только если есть что делать (не чаще раза в час) или раз в
  6 часов для проверки связи.
- Тред: Codex (порядок Богдан, Дима, Pro из `config.json`) в worktree
  `optimizer-*`, поэтому его расход отдельной строкой «Оптимизатор» в
  usage-state и на сайте прогресса, не в координации.
- Модели: рутина и правки через `delegate.mjs run` на Codex; трудное решение
  отдельным тредом `--tier critical` (Claude Opus), не в контексте оптимизатора.
- Контекст: историю не перечитывает; при ~100k токенов пишет передачу по
  скиллу `handoff` в `docs/agents/OPTIMIZER_HANDOFF.md` и завершает тред,
  следующий запуск `optimizer.mjs` создаёт новый.
- Выводы: `docs/agents/MODEL_LEARNINGS.md`, пожелания владельца: `OWNER_WISHES.md`.

Установка будильника (один раз на Mac): `tools/agents/launchd/com.nexeloq.optimizer.plist`
скопировать в `~/Library/LaunchAgents/`, заменив `__NODE__`, `__REPO__` и `__HOME__`, затем
`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.nexeloq.optimizer.plist`.

## Самопроверка и отчёт (задача 156)

- Причина простоя 2026-12-15: `t3 thread list --json` больше 1 МБ, `execFileSync` падал с `ENOBUFS` до создания треда; в `optimizer.mjs` задан `maxBuffer` 64 МБ.
- Диспетчер каждый тик проверяет `launchctl print gui/<uid>/com.nexeloq.optimizer` (`optimizer-service.mjs`), при необходимости делает `bootstrap` и пишет `optimizer: ok|bootstrapped|missing|down` в `dispatch.log`; `down` и `missing` попадают в отчёт.
- Тред: живой «Оптимизатор» подхватывается по названию; завершённый (settled) или упавший заменяется новым в тот же запуск.
- `actionable` без постоянного превышения доли координации: оно уходит, когда доля сдвинулась на 5 п.п., плюс дубли PR, зависшие треды, CI, лимиты (6 и более тиков из 12). В отчёт добавлены число долларов, которые надо убрать до 25%, и модель с максимумом расхода.
