"use client";
import { useState } from "react";
import { isAxiosError } from "axios";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { Pagination } from "@/components/ui/pagination";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  TableLoadingState,
} from "@/components/ui/primitives";
import { trashApi } from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import { useAppToast } from "@/providers/toast-provider";
import { TrashV2 } from "./v2/trash-v2";
import { useUiLocale, useUiText } from "@/i18n/ui-text";

export function TrashPage() {
  const tx = useUiText();
  const locale = useUiLocale();
  const v2 = useIsV2();
  const qc = useQueryClient();
  const { startOperation } = useAppToast();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const query = useQuery({
    queryKey: ["trash", page, pageSize],
    queryFn: () => trashApi.list({ page, pageSize }),
    // Trash is sensitive and stays out of persisted local storage, but a
    // short in-memory window makes returning to this screen immediate.
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
  const restore = useMutation({
    mutationFn: ({ kind, id }: { kind: string; id: string }) =>
      trashApi.restore(kind, id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["trash"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["transfers"] });
      qc.invalidateQueries({ queryKey: ["transaction-categories"] });
    },
  });
  const listLoading = query.isLoading || query.isPlaceholderData;
  const restoreItem = async (item: {
    kind: string;
    id: string;
    name: string;
  }) => {
    const operation = startOperation({
      id: `trash-restore:${item.kind}:${item.id}`,
      title: tx("Restoring"),
      message: tx("Restoring {name}...", { name: item.name }),
    });
    try {
      const result = await restore.mutateAsync(item);
      if (result.count !== 1)
        throw new Error(tx("This item is no longer available to restore."));
      operation.succeed({
        title: tx("Restored"),
        message: tx("{name} was restored", { name: item.name }),
      });
    } catch (error) {
      operation.fail({
        title: tx("Restore failed"),
        message:
          isAxiosError<{ code?: string }>(error) && error.response?.data?.code === "FINANCE_IMPORT_IN_PROGRESS"
            ? tx("Finance import is in progress. Try again shortly.")
            : isAxiosError<{ code?: string }>(error) && error.response?.data?.code === "FINANCE_INVESTMENT_RESTORE_UNAVAILABLE"
              ? tx("Investment transactions cannot be restored from Trash.")
              : isAxiosError(error) ? apiErrorMessage(error)
                : error instanceof Error ? error.message : tx("Could not restore item"),
      });
    }
  };
  return (
    <AppShell>
      {v2 ? (
        <TrashV2
          items={query.data?.items ?? []}
          loading={listLoading}
          failed={Boolean(query.error)}
          rows={query.data?.items.length || pageSize}
          restoring={restore.isPending}
          onRestore={(item) => void restoreItem(item)}
        />
      ) : (
        <>
          <PageHeader
            title={tx("Trash")}
            subtitle={tx("Deleted Finance data can be restored for 90 days")}
          />
          {listLoading ? (
            <TableLoadingState
              text={tx("Loading trash")}
              columns={5}
              rows={query.data?.items.length || pageSize}
            />
          ) : query.error ? (
            <ErrorState text={tx("Failed to load trash")} />
          ) : !query.data?.items.length ? (
            <EmptyState text={tx("Trash is empty")} />
          ) : (
            <Card className="!p-0">
              <div className="table-scroll">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b border-neutral-800 text-xs uppercase text-neutral-500">
                    <tr>
                      <th className="px-4 py-3">{tx("Item")}</th>
                      <th className="px-4 py-3">{tx("Product")}</th>
                      <th className="px-4 py-3">{tx("Type")}</th>
                      <th className="px-4 py-3">{tx("Remaining")}</th>
                      <th className="px-4 py-3 text-right">{tx("Action")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {query.data.items.map((item) => (
                      <tr
                        key={`${item.kind}:${item.id}`}
                        className="border-b border-neutral-800 last:border-0"
                      >
                        <td className="px-4 py-3 font-medium text-white">
                          {item.name}
                        </td>
                        <td className="px-4 py-3 text-neutral-400">
                          {tx(item.product)}
                        </td>
                        <td className="px-4 py-3 text-neutral-400">
                          {tx(item.kind.replaceAll("_", " "))}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={
                              item.daysRemaining <= 7
                                ? "text-rose-300"
                                : "text-amber-300"
                            }
                          >
                            {tx("{count} days", { count: item.daysRemaining })}
                          </span>
                          <div className="text-xs text-neutral-600">
                            {tx("until {date}", { date: new Date(item.expiresAt).toLocaleDateString(locale) })}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="secondary"
                            disabled={restore.isPending}
                            onClick={() => void restoreItem(item)}
                          >
                            <RotateCcw size={15} /> {tx("Restore")}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
      {query.data ? (
        <Pagination
          {...query.data.pagination}
          loading={listLoading}
          onPageChange={setPage}
          onPageSizeChange={(value) => {
            setPage(1);
            setPageSize(value);
          }}
        />
      ) : null}
    </AppShell>
  );
}
