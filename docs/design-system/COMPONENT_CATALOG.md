# Component Catalog

All components must follow the tokens, responsive behavior and accessibility
contract in [Service Design Rules](SERVICE_DESIGN_RULES.md).

## UI Primitives

Shared UI primitives should be organized by component family instead of growing one large file. Keep family modules focused, for example controls, overlays, tables, cards, states and page chrome. Barrels may re-export stable primitives for compatibility, but shared UI barrels should stay small and should not become the implementation home for unrelated components.

Before adding a primitive or domain wrapper, search for an existing selector, date picker, modal, table, page header or metric card and normalize repeated behavior into the shared family/module. Do not create page-local copies of these controls.

### `Button`

- Import: `@/components/ui/primitives`
- Use for primary, secondary and destructive commands.
- Do not use as a selector replacement.
- Used across authenticated pages and modals.

### `Input`, `Textarea`, `Select`

- Import: `@/components/ui/primitives`
- Use for standard form controls.
- Use domain wrappers for entity selection when data loading/search is involved.
- Pass `uiLocale` to searchable shared controls so search, empty and helper copy follow the active product locale.

### `Checkbox`

Use the UI Kit checkbox with an associated label for independent boolean
choices. Checked boxes use the primary blue fill and a checkmark. The native
input preserves focus, keyboard interaction, disabled state and form behavior.

### `CustomSelect`, `MultiSelect`

- Import: `@/components/ui/primitives`
- Use when native select is not enough for visual option metadata or multiple selection.
- Do not create local multi-selects before checking these.

### `SortControl`

- Import: `@/components/ui/sort-control`; in the v2 design `@/components/ui/v2/sort-control`
  (order icon + "Sorting" button, the same on every list; `SquareButton` beside it for filters).
- Use for internal paginated lists that let the user choose both a sort field
  and ascending/descending direction. Keep the field selector and adjacent
  direction button as two independent controls.
- Sort paginated data on the server before `skip`/`take` or cursor slicing,
  include both values in the query key, and reset the page when either changes.
- Consumer applications keep a product-owned visual wrapper so their UI and
  localization remain inside the product boundary.

### `TimezoneSelect`

- Import: `@/components/ui/timezone-select`
- Use for internal workspace and product settings that store an IANA timezone.
- Shows the region flag and current UTC offset, and supports search by timezone or offset.
- Consumer products keep their own visual wrapper and may reuse only the neutral presentation data from `@/lib/timezones`.

### `DateInput`, `DateRangeInput`

- Import: `@/components/ui/primitives`
- Use for date and date-range fields.
- Preserve existing timezone semantics when migrating page-local date logic.
- Pass `uiLocale` when the host product is localized; do not recreate translated calendar controls per feature.

### `Modal`, `ConfirmDeleteModal`

- Import: `@/components/ui/primitives`
- Use `Modal` for task modals. `ConfirmDeleteModal` is a renderless one-click delete (no confirmation dialog); `ConfirmActionModal` is the confirmation dialog for non-delete actions.
- Do not hand-roll overlay/focus behavior in feature pages.
- `loading` shows the body loader (centered over the visible body, header and footer stay uncovered), disables footer buttons and blocks dismissal; see `FORM_PATTERNS.md` "Create, save and delete feedback". `Button` takes `loading` for the in-button spinner.
- The dialog is capped at 80% of the viewport height (`max-h-[80dvh]`); the body scrolls inside. Put save/cancel actions in the `footer` prop so they stay visible. Never add per-feature height limits or a custom full-screen overlay (`modal-height.test.tsx` enforces the 80dvh cap and the no-custom-overlay rule).

### `PageHeader`

- Import: `@/components/ui/primitives`
- Use for authenticated page headers.
- Keep supporting copy short.

### `Table`

- Import: `@/components/ui/primitives`
- Use as the base for data tables.
- Add feature wrappers for loading/empty/error/pagination.

### `Card`, `Skeleton`, `EmptyState`, `LoadingState`

- Import: `@/components/ui/primitives`
- Use for repeated framed content and standard states.
- Avoid cards inside cards.

### `ErrorState`

- Import from `@/components/ui/primitives` for loading failures in pages, panels, and dialogs.
- Provide the failed resource as `text`. Pass `onRetry` when the screen can retry the failed operation.
- Keep field-level validation in `FormError`.

### Metric Cards

- Use an existing metric card pattern or create a focused shared wrapper when repeated.
- Keep metric cards compact and operational.
- Do not duplicate one-off metric card markup across pages.

## Domain Components

### Shared Chat UI

- Import focused modules from `@/components/chat/*`.
- `ChatShell`, `ConversationList`, `ChatThread`, `MessageBubble`,
  `MessageActions`, `MessageComposer`, `AttachmentPreview` and
  `ChatDetailsPanel` are neutral presentation controls.
- Hosts supply typed models, capabilities, action callbacks, editor and details
  slots. Keep transport mapping, business rules, query state and drafts in the
  owning feature. Never enable an action without its server implementation.
- Day labels can use the host's locale formatter. Forwarded messages accept
  display data and an optional link resolved by the host.
- Reuse the existing Telegram editor/picker through the composer slot.
- The message reaction picker inherits its anchor from the activated reaction
  control. CRM confirms successful actions briefly in the chat history overlay
  and leaves unresolved results available for verification.
- See [CRM Inbox 2.0](../plans/crm-inbox-2.md) for the first adapter, mobile
  behavior, test-only Support scenario and capability matrix.

### CRM Inbox filters

- The CRM host shows workspace-scoped status and tag filters above the list.
  Telegram folder reads and invalidation remain part of the CRM data layer.
- Visible-message auto-read uses the shared chat viewport and body-overlay lock.
  CRM owns Telegram read watermarks.

### `MemberSelect`

- Import: `@/components/features/workspace/member-select`
- Use for workspace member assignment.
- Uses `memberKeys.members()` and `workspaceMembersApi.list`.
- Supports current-user defaulting and role-aware disabling.

### `IconPicker`, `InlineIconPicker`

- Import: `@/components/icons/icon-picker`, `@/components/icons/inline-icon-picker`
- Use for emoji/image icon assignment.
- Do not create separate emoji pickers unless the workflow cannot use icon semantics.
- Pass hydrated `iconPresentation` or `avatarPresentation` for display. Do not pass raw `Icon` records or add entity render paths that call `/icons/:id`.
- `IconPicker` receives `uiLocale`; its chrome and RU/UK search aliases are owned by the shared `@/lib/ui-i18n` layer, not by Finance or another feature.

### `TelegramPostPreview`

- Import: `@/components/features/telegram/telegram/telegram-post-preview`
- Use for Telegram post rendering and preview.
- Keep Telegram-specific formatting here rather than duplicating preview markup.
- For a fragment that is not a whole post (for example a channel ending), use
  `TelegramPreviewChat` and `TelegramPreviewMessage` from `telegram-post-preview-chat`.
- The look (green wallpaper, white bubble, colours) lives in `apps/web/src/app/telegram-preview.css`
  and is the same in both designs and themes.

### `InviteLinksTable`

- Import: `@/components/features/telegram/telegram/invite-links-table`
- Use for invite link lists and attribution views.

### Invite link selectors

- Use `TelegramInviteLinkOptionLabel` for purpose icons in selected values and option rows. Its purpose text is hidden on small screens while each icon retains an accessible label.
- Offer “Verify and add this invite link” for a typed Telegram invite URL. Use `useRegisterTelegramInviteLink` or the existing verified import flow so the server checks that the link belongs to the selected channel before selecting it.
- The shared invite-link creation form selects the workspace’s preferred MTProto account when it has invite-link access to the selected channel. The user can select any other eligible account. Configure the default in the account’s Settings.

### `AdSaleModal`

- Import: `@/components/features/growth/ad-sales/ad-sale-modal`
- Use for ad sale creation/editing.
- External channel sales record the buyer, channel owner and received payment on a selected financial account. The checkout creates no owned-channel slots or scheduled posts.
- Existing tests cover selected post loading, format pricing and selector retry behavior.

### `CrossPromotionPlanSummary`

The desktop VP form summarizes placement counts and available format estimates for each side. Additional partner posts count as separate placements. Recorded conversion is shown for completed own-channel promotions with one tracking link and observed views.

### `CommonAdSlotOptions`

- Import: `@/components/features/growth/common-ad-slot-options`.
- Use beside a manual time field when one advertising time should apply to selected channels.
- Loads when channels and a date are selected, shows advertising schedule times directly beneath the common time field, and enables a time only when it is available in every selected channel. Selecting a time fills the caller's existing time fields; manual entry remains available.

## New Shared Modules

### Query Key Factories

- Import: `@/lib/query-keys`
- Use for React Query `queryKey`, `invalidateQueries`, `resetQueries` and `setQueryData`.
- Factories currently include auth, workspace/member, account, currency, Telegram channel, Telegram post, Telegram account, ad campaign and network keys.

### API Types

- Import compatibility remains `@/lib/api`.
- Implementation file: `@/lib/api-types`.
- Do not import directly from `api-types` in app code unless the facade is intentionally being retired.

### Overlay hosts and nested scroll locks

- Internal popups use `overlayPortalHost(anchor)` from `components/ui/overlay-portal-host`: prefer their owning `[data-app-modal]`, then an open native dialog, then the document body. Shared `Modal` consumes the neutral `OverlayPortalContext` when a native parent owns the top layer.
- Reuse `useDismissiblePopover` for outside-click/Escape dismissal and trigger focus restoration. A popup must consume its own Escape before a parent dialog closes, and its interactive portal must remain within the parent focus boundary.
- Native and shared modal hosts use `acquireBodyScrollLock` from `lib/body-scroll-lock`, releasing their own token on cleanup. Do not independently restore `document.body.style.overflow` in nested overlays; parent/child unmount order must preserve the original value.
- CRM is only the first nested native-dialog consumer; these helpers contain no CRM state, transport, permissions or business logic. See the regression tests in `components/ui/overlay-portal-host.test.tsx` and `components/chat/chat-details-scroll-lock.test.tsx`.

### Internal AI Usage

`CrmAiUsage` shows the current workspace's month-to-date cost, tokens and request count in one compact always-visible row. It uses the canonical workspace ALL usage query (including Sales and Discovery), shared 60-second cache and operation-settlement invalidation; no polling or per-chat request. Detailed statistics remain at `/ai/usage`. Unknown charges remain explicit.

### CRM AI Sales Copilot

The thread exposes one `Сгенерировать ответ` action. The server-owned `copilot/suggest` preset assembles bounded verified workspace offers/networks, client history, purchases, authorized notes and the current manager's recent accepted/rejected examples in this conversation. No per-chat configuration or catalog-selection waterfall is required. The result is an editable compact text field with `Использовать` (approve exact text then insert) and `Не подходит` (persist negative feedback). Normal Send remains explicit; canonical composer drafts and overwrite confirmation remain. This is contextual adaptation from bounded seven-day feedback, not model fine-tuning. Unresolved generation is checked using the same operation, even after closing the panel; server claims prevent duplicate paid requests across tabs.

The sidebar uses compact chat context and parallel independent purchases/workflow/notes reads. Telegram contact links, Add note, notes/history and follow-up are visible; package catalog and profile navigation do not occupy this surface. A single purchase does not repeat its aggregate total. The editor-expansion action is an accessible lucide icon button.

### CRM Lead Discovery

`/ad-sales/leads` has one Sources screen with compact source rows and a primary refresh action. Connection status explains unconfigured, lost access, paused, active and public manual-scan states. Additional source actions use the shared ActionMenu. Found advertisements and candidate review are lazily opened sections on the same screen, preserving the pipeline without three top-level tabs. No analysis occurs simply by opening the page. Activation requires actual verified access and exact processing grants; registered sources are never presented as active merely because a URL was saved.

### AI Leads qualification workbench

CRM `features/growth/ad-sales/crm/leads` composes the candidate queue, evidence/contact center and qualification/first-offer pane. Desktop uses separate operational panes; mobile switches between list and details. Qualify, human qualification, Generate, Save, Approve and freshness-checked Copy remain separate explicit actions. Reuse canonical candidate review/linking and shared controls; no lead rule enters Shared Chat UI. The lazy CRM acquisition section loads only when expanded. AI Usage request history can filter candidate-first-offer receipts without changing aggregate scope.

### Manual Instagram CRM contacts

Clients manual mode composes a compact list and contact detail workflow under `features/growth/ad-sales/crm/manual`. Mobile switches list/detail and restores Back focus; purchases/info/prepared offers stay lazy. Typed Instagram profiles use the shared parser/server presentation and explicit Open action. Human ownership confirmation is distinct from unverified profile existence. Manual reports reuse canonical activities/status/tasks and never render as chat messages or receipts. `CrmContactChannels` no longer writes detected contacts on mount and does not render unsafe raw OTHER links.

### Shared Chat UI actions and lazy media

`components/chat/*` exposes neutral per-message capabilities/callbacks, typed attachments, reply context and accessible action menus. CRM owns Telegram operations, entity mapping, permissions, DNC, provenance and cache reconciliation. CRM edits sent messages inline and keeps the normal composer draft available after editing. Both composer modes reuse the rich editor in the expanded dialog so formatting and Premium emoji stay visible. Media loading is explicit and adapter-authorized; UNKNOWN operations require result checks rather than blind Retry. A test-only Support adapter verifies differing capabilities. See [chat action plan](../plans/telegram-chat-actions.md).

### CRM chat look (Telegram iOS)

Tokens live in `components/chat/telegram-chat-colors.module.css` (`--chat-wallpaper-*`, `--chat-quote-*`, `--chat-glass-*`); dark is default; light applies via `prefers-color-scheme: light` or `data-theme="light"` (`data-theme="dark"` forces dark) and covers bubbles, quotes, editor, glass and wallpaper. Wallpaper is our own thin-line SVG `public/chat/doodle-wallpaper.svg` masked at low opacity (never copy Telegram's protected files). `ReplyQuote` renders the accent-bar quote (3-line clamp, jumps to the original or expands). The composer is a floating `glass` group: `backdrop-filter` blur+saturate, solid fallback via `@supports`, solid under `prefers-reduced-transparency`, bottom margin respects safe-area.

### AI section (`/ai`)

`features/operations/ai/ai-section.tsx` is the shared shell of the AI section: page header, a link sub-nav (Spending `/ai/usage`, Agents `/ai/agents`, Settings `/ai/settings` with the OpenAI key and the ChatGPT subscription; active tab has `aria-current="page"`) and the access gate. Each sub-tab is its own route; `/ai` and the retired `/ai/limits` and `/settings/ai-usage` redirect to `/ai/usage`. Spending shows the current month by default, three totals, the single monthly limit and spend by product and channel; a manage-only user sees just the limit. Add new AI screens as a tab here, not as a new sidebar item.

### `FilterButton`, `FilterSurface`

- Import: `@/components/ui/filter-presentation` with `useFilterPresentation`
- A "Filters" button beside the tabs; the panel opens below them on desktop and as a modal on mobile. Used by ad campaigns and AI Spending. The page owns the filter values and the desktop open state.

