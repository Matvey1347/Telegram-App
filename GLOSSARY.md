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
- **Креатив (creative, promo)**: a reusable ad post kept in Ads → Promo
  (`Promo`). Own (for our channels) or client (made for a client's channels).
- **Клиентский креатив (client promo)**: a creative made for a client's
  channels; has no channel of ours and may name the CRM client it is for.
- **Залив (leads deal)**: an ad deal of kind `LEADS`: we place a creative in
  our channels that leads to the client's channel, the client pays per join
  request.
- **Leads creative (креатив для заливов)**: a promo of the «Заливы» category
  (`isLeads`); it has a type from the workspace's own list or is pinned to one
  CRM client, and only that client may be sold it.
- **Канал клиента (client channel)**: a channel the CRM client advertises
  (`TelegramAdvertiserChannel`), mostly private and not ours; any number of
  the client's links lead to it.
- **Канал залива (placement channel)**: a channel an account or bot of ours
  administers but that is not one of our channels
  (`TelegramPlacementChannel`); we only need its invite links.
- **Groshly**: the consumer finance product (`products/finance`), separate
  from internal Nexeloq finance (`apps/api/src/domains/finance`).
- **Задача (task)**: a file in `tasks/`, the unit of queued work.
- **Приёмка (acceptance)**: the agent's check of a merged task on production
  by its scenario, with cleanup of test data.
