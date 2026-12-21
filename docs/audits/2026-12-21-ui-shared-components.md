# Audit: native and page-local controls instead of shared components (2026-12-21)

Task 9442. Owner's words (2026-12-21): the service has one shared Select with
icons (account choice in Finance) and shared money/date fields, yet new modals
such as "Оплатили заявки" ship a browser date-time picker, a Select without icons
and a money field without a currency.

## How to reproduce

```bash
pnpm audit:ui-shared-controls          # print the table below
pnpm audit:ui-shared-controls --write  # refresh the allowlist and this table
pnpm architecture:check                # CI gate (scripts/quality/ui-shared-controls.mjs)
```

Scope: production `*.tsx` of `apps/web/src`, `apps/standalone/finance/web/src` and
`products/finance/web`; the shared primitives (`components/ui/`) are exempt.
Rules (`scripts/quality/ui-shared-controls.mjs`): `native-select`,
`native-date-input` (`date|datetime-local|time|month|week`),
`native-number-input`, `money-input-without-currency` (plain `Input` with
`inputMode="decimal"`, `apps/web` only), `select-without-icons` (an account,
channel, member or currency `Select` whose options carry no `data-icon-*`),
`hand-rolled-overlay` (`fixed inset-0` outside shared modals) and
`browser-dialog`. Current counts: native `<select>` 0, browser dialogs 0,
native date 2 (`DateInput type="date"` is the shared control and is not flagged).

## Gate

`pnpm architecture:check` fails on any violation that is not in
`scripts/quality/ui-shared-controls-allowlist.json` (file → rule → count) and also
when a count drops below its allowance, so every slice removes entries.

## Findings and slices

Priority: high = money or date UI the owner sees daily; medium = same class of
defect; low = counts/backdrops that need a decision, not a rewrite. Layout
backdrops (`app-shell`, `notification-panel`, Finance drawers) are reviewed and
stay allow-listed; `campaign-multi-value-select.tsx` moves to `MultiSelect`.
Slice cards: `tasks/9450` … `tasks/9458` (3-5 files each, 390 px before/after).
Money-vs-count for `native-number-input` is decided by field name; the slice owner
confirms each field.

<!-- audit-table:start -->
| File | What is wrong | Lines | Shared replacement | Priority |
| --- | --- | --- | --- | --- |
| `apps/web/src/components/features/finance/internal/finance-overview-modals.tsx` | native number input ×1 | 39 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-bulk-expense-controls.tsx` | native number input ×1 | 61 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-detail-modal.tsx` | native number input ×1 | 71 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-participants-editor.tsx` | native number input ×1 | 267 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-material-import.tsx` | browser date/time picker ×1 | 154 | `DateInput` / `DateRangeInput` / `TimeInput` | high |
| `apps/web/src/components/features/growth/ad-sales/pay-leads-modal.tsx` | browser date/time picker ×1 | 195 | `DateInput` / `DateRangeInput` / `TimeInput` | high |
| `apps/web/src/components/features/operations/ai/ai-configuration.tsx` | native number input ×2 | 272, 294 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/telegram/telegram/telegram-channels-analysis-modal.tsx` | native number input ×1 | 100 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/telegram/telegram/telegram-invite-link-create-inline.tsx` | native number input ×2 | 284, 349 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/workspace/workspace-member-finance.tsx` | native number input ×1 | 311 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | high |
| `apps/web/src/components/features/finance/internal/transaction-modal.tsx` | entity Select without option icons ×2 | 436, 471 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-participants-editor.tsx` | entity Select without option icons ×1 | 173 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-sales/ad-campaign-tracking-page.tsx` | entity Select without option icons ×1 | 157 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal.tsx` | money field without visible currency ×1 | 581 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-network-pricing.tsx` | money field without visible currency ×1 | 192 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-placement-card.tsx` | money field without visible currency ×1 | 256 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-detail-editors.tsx` | money field without visible currency ×1 | 256 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-detail-editors.tsx` | entity Select without option icons ×1 | 434 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-channel-picker.tsx` | entity Select without option icons ×1 | 59 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-source-form.tsx` | entity Select without option icons ×1 | 90 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-source-settings.tsx` | entity Select without option icons ×1 | 97 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/growth/ad-sales/deal-pricing.tsx` | money field without visible currency ×1 | 67 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/growth/ad-sales/pay-leads-modal.tsx` | money field without visible currency ×1 | 203 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/growth/ad-sales/pay-leads-modal.tsx` | entity Select without option icons ×1 | 182 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/operations/ai/ai-configuration.tsx` | money field without visible currency ×1 | 239 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/operations/ai/ai-operations.tsx` | money field without visible currency ×1 | 207 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/operations/ai/content-agent-panel.tsx` | entity Select without option icons ×1 | 114 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/operations/dashboard/dashboard-channel-break-even.tsx` | money field without visible currency ×1 | 104 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/operations/dashboard/dashboard-request-price-input.tsx` | money field without visible currency ×1 | 30 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/operations/scheduled-tasks/scheduled-task-modals.tsx` | native number input ×1 | 154 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/ai-posting/ai-posting-generation-controls.tsx` | native number input ×1 | 36 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/ai-posting/ai-posting-images-section.tsx` | native number input ×1 | 156 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/ai-posting/ai-posting-length-editor.tsx` | native number input ×2 | 136, 144 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/ai-posting/ai-posting-mode-fields.tsx` | native number input ×1 | 32 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/ai-posting/ai-posting-sphere-weights.tsx` | native number input ×1 | 18 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/telegram/channel-analytics/channel-analytics-posts-table.tsx` | native number input ×2 | 515, 523 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/telegram/channel-economics-editor.tsx` | money field without visible currency ×4 | 254, 262, 285, 293 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/telegram/telegram/channel-post-sync-limit-field.tsx` | native number input ×1 | 20 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/telegram/managed-post-group-publication-modals.tsx` | native number input ×1 | 238 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-editor.tsx` | money field without visible currency ×1 | 548 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-order.tsx` | entity Select without option icons ×1 | 234 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-price-options.tsx` | native number input ×1 | 232 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-price-options.tsx` | money field without visible currency ×1 | 149 | `CurrencyAmountInput` (currency always visible) | medium |
| `apps/web/src/components/features/telegram/telegram/telegram-invite-link-maintenance-modal.tsx` | entity Select without option icons ×1 | 119 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/investments/finance-investment-action-modal.tsx` | entity Select without option icons ×1 | 193 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/ledger/finance-quick-investment.tsx` | entity Select without option icons ×1 | 50 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/ledger/finance-quick-regular-payment.tsx` | entity Select without option icons ×1 | 54 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/ledger/finance-shared-expense-participants.tsx` | entity Select without option icons ×1 | 52 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/obligations/finance-debt-create-modal.tsx` | entity Select without option icons ×1 | 95 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/obligations/finance-debt-settlement-modal.tsx` | entity Select without option icons ×1 | 172 | `Select` options with `data-icon-emoji|url|fallback` (entity icon helper) | medium |
| `products/finance/web/components/obligations/finance-regular-payment-editor.tsx` | native number input ×1 | 254 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `products/finance/web/components/planning/finance-reminders.tsx` | native number input ×2 | 95, 104 | `CurrencyAmountInput` for money; a masked integer `Input` for counts | medium |
| `apps/web/src/components/features/growth/ad-campaigns/campaign-multi-value-select.tsx` | page-local fixed overlay/backdrop ×1 | 177 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
| `apps/web/src/components/features/growth/ad-sales/crm/crm-chat-window.tsx` | page-local fixed overlay/backdrop ×1 | 74 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
| `apps/web/src/components/features/operations/notifications/notification-panel.tsx` | page-local fixed overlay/backdrop ×1 | 112 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
| `apps/web/src/components/layout/app-shell.tsx` | page-local fixed overlay/backdrop ×1 | 260 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
| `products/finance/web/components/app/finance-mobile-navigation.tsx` | page-local fixed overlay/backdrop ×1 | 147 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
| `products/finance/web/components/assistant/finance-assistant-drawer.tsx` | page-local fixed overlay/backdrop ×1 | 380 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
| `products/finance/web/components/onboarding/finance-onboarding-tour.tsx` | page-local fixed overlay/backdrop ×1 | 88 | `Modal` / shared popover; backdrops of layout drawers stay documented | low |
<!-- audit-table:end -->
