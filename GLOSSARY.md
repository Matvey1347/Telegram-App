# Glossary

Domain terms for Nexeloq (Telegram channel network back office) and Groshly
(consumer finance). Grown by `/grill-with-docs` and `/domain-modeling`; use
these words in tasks, tests and code. Format: `docs/agents/domain.md`.

- **Канал (channel)**: a Telegram channel in the owner's network, managed in a
  workspace.
- **Рекламная сделка (ad deal)**: a sold advertising placement for one or more
  channels, with price, publication instant and payment state.
- **ВП (VP, mutual promotion / cross-promotion)**: an exchange of posts
  between our channel and a partner channel at agreed instants.
- **Публикация (publication)**: delivery of an accepted ad/VP post to target
  channels at the stored instant; revenue-critical.
- **Окно публикации (publication window)**: ±30 minutes around a scheduled
  publication; no merge/deploy inside it.
- **Пригласительная ссылка (invite link)**: per-creative tracking link that
  attributes subscribers to a campaign.
- **Groshly**: the consumer finance product (`products/finance`), separate
  from internal Nexeloq finance (`apps/api/src/domains/finance`).
- **Задача (task)**: a file in `tasks/`, the unit of queued work.
- **Приёмка (acceptance)**: the agent's check of a merged task on production
  by its scenario, with cleanup of test data.
