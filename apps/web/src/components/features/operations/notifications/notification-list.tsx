import type { OperationsNotificationItem } from "@telegram-system/shared";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { NotificationRow } from "./notification-row";
import { notificationCopy } from "./v2/notification-copy";

export type NotificationPanelState = {
  items: OperationsNotificationItem[];
  loading: boolean;
  error: boolean;
  paginationError: boolean;
  hasMore: boolean;
  loadingMore: boolean;
};

function NotificationSkeletons({ label }: { label: string }) {
  return (
    <div
      aria-label={label}
      className="divide-y divide-neutral-800"
    >
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="flex animate-pulse gap-3 px-4 py-4">
          <span className="h-8 w-8 rounded-lg bg-neutral-800" />
          <span className="flex-1 space-y-2">
            <span className="block h-3 w-24 rounded bg-neutral-800" />
            <span className="block h-4 w-3/4 rounded bg-neutral-800" />
            <span className="block h-3 w-full rounded bg-neutral-900" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Rows of the bell window with loading, error, empty and paging states; the frame around it is the caller's. */
export function NotificationList({
  state,
  russian,
  emptyText,
  onOpenNotification,
  onRetry,
  onLoadMore,
}: {
  state: NotificationPanelState;
  russian?: boolean;
  emptyText?: string;
  onOpenNotification: (notification: OperationsNotificationItem) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  const copy = notificationCopy(russian);
  return (
    <>
      {state.loading ? <NotificationSkeletons label={copy.loading} /> : null}
      {state.error ? (
        <div className="flex min-h-64 flex-col items-center justify-center px-6 text-center">
          <p className="text-sm font-medium text-white">
            {copy.loadError}
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            {copy.loadErrorHint}
          </p>
          <Button variant="secondary" className="mt-4" onClick={onRetry}>
            {copy.retry}
          </Button>
        </div>
      ) : null}
      {!state.loading && !state.error && !state.items.length ? (
        <div className="flex min-h-64 flex-col items-center justify-center px-6 text-center">
          <Bell
            size={26}
            className="mb-3 text-neutral-600"
            aria-hidden="true"
          />
          <p className="text-sm text-neutral-300">
            {emptyText ?? copy.empty}
          </p>
        </div>
      ) : null}
      {!state.error
        ? state.items.map((notification) => (
            <NotificationRow
              key={notification.id}
              notification={notification}
              russian={russian}
              onOpen={onOpenNotification}
            />
          ))
        : null}
      {state.items.length || state.hasMore || state.paginationError ? (
        <div className="p-3 text-center">
          {state.paginationError ? (
            <div>
              <p className="mb-2 text-xs text-rose-300">
                {copy.moreError}
              </p>
              <Button variant="secondary" onClick={onLoadMore}>
                {copy.retry}
              </Button>
            </div>
          ) : state.hasMore ? (
            <Button
              variant="secondary"
              disabled={state.loadingMore}
              onClick={onLoadMore}
            >
              {state.loadingMore ? copy.loadingMore : copy.loadMore}
            </Button>
          ) : (
            <p className="text-xs text-neutral-600">
              {copy.end}
            </p>
          )}
        </div>
      ) : null}
    </>
  );
}
