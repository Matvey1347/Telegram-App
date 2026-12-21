---
id: 377
title: Web: внешние img в превью поста раскрывают IP зрителя (H-4)
project: nexeloq
stage: 1
origin: agent
status: done
order: 377
depends: []
links: задача 356; аудит 2026-12-20: frontend H-4
estimate: 2
---

# Web: внешние img в превью поста раскрывают IP зрителя (H-4)

## Что сделать

`telegram-post-preview-content.tsx:138-152` вставляет `<img src="https://…">` по markdown-ссылке из текста поста: браузер зрителя ходит на произвольный хост. Подтверждено чтением. Варианты: проксировать через API с кэшем либо показывать заглушку до клика; добавить `referrerpolicy="no-referrer"` минимум.

## Регрессионный тест

Юнит-тест на HTML превью: у внешней картинки есть `referrerpolicy="no-referrer"` (и заглушка/прокси, если выбрано).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first; записей на проде нет.

## Рамки

Один PR до 300 рукописных строк, регрессионный тест обязателен.

проверено: 2026-12-21 UTC, версия 73657e48fdb448dc23c3100d185d0b8d85f47867 (содержит 02203052c, PR #1152), внешняя картинка в превью не грузится до клика и получает referrerpolicy=no-referrer; vitest telegram-post-preview-external-image 2/2 зелёные; записей на проде нет.
