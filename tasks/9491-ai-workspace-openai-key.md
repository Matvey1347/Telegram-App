---
id: 9491
title: "Подключения AI: ключ OpenAI для workspace с запасным серверным ключом"
project: nexeloq
stage: 1
status: done
order: 9491
depends: [9490]
links: ""
origin: owner
estimate: 3
---
Ключ OpenAI задаётся только переменной сервера. Нужно подключать его в разделе
AI для каждого workspace.

- вкладка «Подключения»: проверить и сохранить ключ, выключить, удалить;
- ключ хранится зашифрованным (`TokenEncryptionService`), наружу отдаётся только
  окончание; в журналы и ответы не попадает;
- менять может только участник с правом `operations.manageAi`;
- выключенный, отклонённый OpenAI или удалённый ключ не останавливает работу:
  используется серверный ключ;
- отдельная таблица `AiProviderConnection`: строки `AiProviderConfig` читает
  Groshly, ключ в ней переключил бы Groshly.

Claude (подписка и ключ Anthropic) не делаем: решение владельца 2026-12-22.

Приёмка: на `Test` неверный ключ отклоняется с понятным текстом, список не
показывает ключ, пользователь без права не видит управления.

проверено: 2026-12-23 02:40 UTC, версия c1b2685b6de5016b7ff4e57e7f412deffc4eaf32 (web 7b7c30eebf83ba675f3ca43d7835b9b48254cf27). На `Test`: под Test Agent на `/ai/settings` (туда блок перенёс #9493) выдуманный ключ отклонён (400 `AI_KEY_INVALID`, «OpenAI не принимает этот ключ.»), список остался `NOT_CONNECTED` без ключа; строка не в формате ключа даёт `AI_KEY_FORMAT_INVALID`. Временный участник с ролью только `operations.viewAiUsage` видит статус без поля и кнопок, PUT/PATCH/DELETE отвечают 403. Участник cmxziqku70a1j0cp8f7jeewxg и роль cmxziqjim0a110cp8yj84um30 (и пара первого, прерванного запуска cmxziopli09c10cp8nefijhau / cmxziooc609bh0cp8fza327b0) удалены. Остался аккаунт zz-acceptance-limited@example.invalid (cmxziopcs09bx0cp8bdyzdu00) без workspace: приложение не удаляет аккаунты, пароль случайный и не сохранён. Окончание сохранённого ключа на проде не проверялось (настоящего тестового ключа нет), покрыто `ai-provider-connection.spec.ts`.
