# Form Patterns

## Controls

- Use `FormField` for label/error/help text grouping.
- Use `Input`, `Textarea`, `Select`, `DateInput` and `DateRangeInput`.
- Use domain selectors for entities.

## Selectors

- Before creating a selector, search:
  - `rg "function .*Select|const .*Select" apps/web/src`
  - `rg "MultiSelect|CustomSelect|DateInput|DateRangeInput" apps/web/src`
  - `rg "queryKey: \\[.*members|queryKey: \\[.*channels" apps/web/src`

## Mutations

- Use typed API clients from `@/lib/api`.
- Use query key factories from `@/lib/query-keys`.
- Invalidate the narrowest useful query set.
- Preserve selected values that are not in the current paginated/search page.

## Create, save and delete feedback (one UX everywhere)

- No "loading" alert and no progress bar for a create/save/delete. While it runs, the modal shows its body loader: pass `loading` to `Modal` (Nexeloq `components/ui/modal`, Groshly `finance-modal`). The loader covers only the visible modal body, centered regardless of scroll, never the header or footer; footer buttons are disabled (the shared `fieldset`), the primary `Button` gets `loading`, and the modal cannot be dismissed mid-save.
- Result is one compact alert: success closes the modal; failure keeps the modal open with all typed data, removes the loader and shows an error alert (no duplicate inline error block).
- Deletes are one click (R268): `ConfirmDeleteModal` renders no dialog, runs `onConfirm` at once, then calls `onClose`; success shows the `common.deleted` alert, failure is announced by the API layer. Only a delete with a meaningful option keeps a minimal modal (title, options, one Delete button, no typed text), e.g. `DealFinanceTransactionDeleteModal`. Deleting a whole workspace is the one delete that asks first, through `ConfirmActionModal` (R20293). Non-delete confirmations use `ConfirmActionModal` too.
- Nexeloq: `useMutation` flows pass `loading={mutation.isPending}`; automatic API alerts already announce the result and never show "Processing". Multi-request flows use `useModalAction` (`@/hooks/use-modal-action`): `run(action, { successMessage, rethrow })` gives `pending`, one success/error alert, and silences per-request API alerts.
- Groshly: `loading={mutation.isPending}`, `useFinanceFeedback().pushToast(copy.saved | copy.saveError, ...)` in `onSuccess`/`onError`.
- Do not call `startOperation`/`setProgress` for a modal save. They stay only for background jobs (sync, AI generation, bulk imports). `pnpm architecture:check` enforces this: a `*modal.tsx`/`*dialog.tsx` file calling them fails unless it is in `MODAL_PROGRESS_ALLOWED` (`scripts/quality/architecture-policy.mjs`), reserved for streaming multi-item progress (imports, folder activation, bulk publication deletion).

## States

- Loading selectors remain disabled or show a loading option.
- Error state must keep the form recoverable.
- Empty state should explain that no entity is available.
- Clearable fields must make the empty value explicit.

## Local drafts

- Follow [How to add local drafts to a modal](./MODAL_DRAFTS.md).
- Use the canonical workspace-local session and picker; feature forms do not
  implement their own storage lifecycle.

## Dates

- Preserve existing local date/timezone semantics.
- Do not silently convert date-only fields to UTC datetimes.
- Keep date formatting helpers shared or domain-specific, not copied in pages.
