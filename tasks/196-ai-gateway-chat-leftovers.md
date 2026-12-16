---
id: 196
title: Убрать из AI-gateway хвосты удалённого чата AI Posting (chatPlan, аудио-транскрипция)
project: nexeloq
stage: 2
status: accepting
order: 196
depends: [195]
links: PR задачи 195
origin: agent
estimate: 2
---
После удаления вкладки «Чат» (195) в `apps/api/src/domains/operations/ai` остались режимы, которыми пользовался только чат: флаг `chatPlan` (схема `telegram_posting_chat_plan_v1`, проверки в admission/provider/registry/fingerprint) и вход `audio` (транскрипция WAV, `ai-transcription-*`, `telegram_posting_chat_audio_v1`). Убрать их вместе со спецификациями, не трогая категорию `TELEGRAM_POSTING_PLAN` и режим `image` (его используют анализ канала и референсы). Не стартовать, пока R166/R169 не влиты в admission. Таблицы `TelegramAiPostingChatMessage` и `TelegramAiPostingChatAttachment` отдельной миграцией дропнуть только после проверки на проде, что данные не нужны.
