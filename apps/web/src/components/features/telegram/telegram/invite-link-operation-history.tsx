"use client";

import type {
  TelegramInviteLinkOperation,
  TelegramInviteLinkOperationItem,
} from "@telegram-system/shared";
import { Button, FormError } from "@/components/ui/primitives";
import { isTelegramInviteLink } from "@/lib/features/telegram/telegram-invite-link-options";

type HistoryProps = {
  operations: TelegramInviteLinkOperation[];
  selected?: TelegramInviteLinkOperation;
  channelId?: string;
  channelTitle?: (id: string) => string | undefined;
  select: (id: string) => void;
  cancel: (id: string) => void;
  retry: (id: string) => void;
  refresh: () => void;
  busy: boolean;
  readError: boolean;
  loading: boolean;
  onSelectResult?: (item: TelegramInviteLinkOperationItem) => void;
};

export function InviteLinkOperationHistory({
  operations,
  selected,
  channelId,
  channelTitle,
  select,
  cancel,
  retry,
  refresh,
  busy,
  readError,
  loading,
  onSelectResult,
}: HistoryProps) {
  return (
    <div className="space-y-2 rounded-lg border border-neutral-800 p-3" aria-label="Invite link operation history">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-white">Invite link operations</span>
        <Button type="button" variant="secondary" className="px-2 py-1 text-xs" onClick={refresh} disabled={busy || loading}>
          Refresh
        </Button>
      </div>
      {loading ? <p className="text-xs text-neutral-400">Loading operation history…</p> : null}
      {readError ? <FormError message="Could not refresh invite link operations. Refresh before creating another link." /> : null}
      {operations.length ? (
        <div className="max-h-36 space-y-1 overflow-y-auto">
          {operations.map((operation) => (
            <button
              key={operation.id}
              type="button"
              aria-pressed={selected?.id === operation.id}
              onClick={() => select(operation.id)}
              className="flex w-full justify-between gap-2 rounded border border-neutral-800 px-2 py-1 text-left text-xs text-neutral-200 aria-pressed:border-blue-500"
            >
              <span className="truncate">
                {operation.items.find((item) => !channelId || item.channelId === channelId)?.title ?? "Invite links"}
              </span>
              <span>{operation.status} · {operation.completed}/{operation.total}</span>
            </button>
          ))}
        </div>
      ) : !loading && !readError ? <p className="text-xs text-neutral-400">No invite link operations yet.</p> : null}
      <div className="max-h-52 space-y-2 overflow-y-auto">
        {selected?.items.filter((item) => !channelId || item.channelId === channelId).map((item, index) => {
          const caption = channelTitle?.(item.channelId);
          const result = item.status === "SUCCESS" ? item.result : undefined;
          return (
            <div key={index} className="space-y-1 text-xs text-neutral-300">
              <p>{caption ? `${caption} · ` : ""}{item.title} · {item.status}</p>
              {item.status === "UNKNOWN" ? (
                <FormError message={item.remoteConfirmed ? "Telegram confirmed the link. Its catalog record requires recovery." : "Telegram's outcome is uncertain. Verify the original link before creating a replacement."} />
              ) : item.error ? <FormError message={item.error} /> : null}
              {result && onSelectResult ? (
                <Button type="button" variant="secondary" className="px-2 py-1 text-xs" onClick={() => onSelectResult(item)}>
                  Select created link
                </Button>
              ) : result && isTelegramInviteLink(result.url) ? (
                <a className="break-all text-blue-300 underline" href={result.url} target="_blank" rel="noreferrer">
                  Open created invite link
                </a>
              ) : null}
            </div>
          );
        })}
      </div>
      {selected?.items.some((item) => item.canRetry) ? (
        <Button type="button" variant="secondary" className="px-2 py-1 text-xs" onClick={() => retry(selected.id)} disabled={busy}>
          {selected.items.some((item) => item.retryProjection) ? "Retry safe link stages" : "Retry links that were not sent"}
        </Button>
      ) : null}
      {selected && (selected.status === "PENDING" || selected.status === "RUNNING") ? (
        <Button type="button" variant="secondary" className="px-2 py-1 text-xs" onClick={() => cancel(selected.id)} disabled={busy}>
          Cancel remaining work
        </Button>
      ) : null}
    </div>
  );
}
