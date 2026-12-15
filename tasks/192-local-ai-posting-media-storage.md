---
id: 192
title: Локальный AI-постинг показывает сгенерированные картинки без B2
project: nexeloq
stage: 1
status: in_progress
order: 192
depends: [162]
links: задача 191; docs/local-ai-posting.md
origin: owner
estimate: 1
---
На локальной копии прода (задача 162) B2-ключи в API не передаются, поэтому «Сгенерировать» в «Тестирование AI Posting» давало текст без картинки (`AI_POSTING_IMAGE_STORAGE_CONFIG_MISSING`), и владелец не видел результат генерации изображений. Теперь, если тестовый бакет не задан, лаунчер `pnpm dev:ai-posting` передаёт API `LOCAL_OBJECT_STORAGE_DIR` (игнорируемая папка `.local/ai-posting-media` в корне репозитория) и `LOCAL_OBJECT_STORAGE_PUBLIC_URL`; хранилище пишет туда файлы по тому же ключу, что и в B2, а API раздаёт их по `/local-object-storage/...`. Включается только при `DATABASE_ENV=local`, без `B2_KEY_ID`; прод по-прежнему требует B2.

Приёмка: на локальном стеке «Сгенерировать» для канала с AI-картинками возвращает `imageUrl` вида `http://localhost:4310/local-object-storage/telegram/post-images/...jpg`, картинка открывается; в проде (DATABASE_ENV не local) поведение не меняется; тесты хранилища и окружения лаунчера.
