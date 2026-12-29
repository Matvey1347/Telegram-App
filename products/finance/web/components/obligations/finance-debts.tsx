"use client";

import { useEffect, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import type {
  ConsumerFinanceDebt,
  ConsumerFinanceDebtStatus,
} from "@telegram-system/shared";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  FinanceCardActionsMenu,
  LoadingState,
  Select,
} from "@consumer-finance/web/components/ui";
import { IconAvatar } from "@consumer-finance/web/components/ui/finance-icon-avatar";
import { FinanceDebtCreateModal } from "@consumer-finance/web/components/obligations/finance-debt-create-modal";
import { FinanceDebtEditor } from "@consumer-finance/web/components/obligations/finance-debt-editor";
import { FinanceDebtSettlementModal } from "@consumer-finance/web/components/obligations/finance-debt-settlement-modal";
import { FinanceConfirmModal } from "@consumer-finance/web/components/shared/finance-confirm-modal";
import { useFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { isSettledDebtRejection, useDebtSettlementCommand, type DebtSettlementCommand } from "@consumer-finance/web/lib/obligations/debt-settlement-command";
import { isFinanceImportInProgress } from "@consumer-finance/web/lib/api/finance-import-error";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import {
  invalidateConsumerFinanceLedgerReads,
  removeConsumerDebtFromPages,
  reconcileConsumerDebtPages,
} from "@consumer-finance/web/lib/cache/consumer-finance-obligations-cache";
import { reconcileConsumerTransactionCaches } from "@consumer-finance/web/lib/cache/consumer-finance-cache";
import { formatMoney } from "@consumer-finance/web/lib/formatters/consumer-finance-money";
import { financeIntlLocale, type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeDebtsCopy } from "@consumer-finance/web/components/i18n/debts";
import type { ConsumerFinanceDebtTarget } from "@consumer-finance/web/components/app/consumer-finance-navigation";

export function FinanceDebts({
  botId,
  profileId,
  locale,
  timezone,
  target = null,
  targetMalformed = false,
  onQuickCreateClose,
}: {
  botId: string;
  profileId: string;
  locale: FinanceLocale;
  timezone: string;
  target?: ConsumerFinanceDebtTarget | null;
  targetMalformed?: boolean;
  onQuickCreateClose?: () => void;
}) {
  const t = financeDebtsCopy(locale);
  const client = useQueryClient();
  const { pushToast } = useFinanceFeedback();
  const command = useDebtSettlementCommand(botId, profileId);
  const [status, setStatus] = useState<ConsumerFinanceDebtStatus>("OPEN");
  const [editing, setEditing] = useState<ConsumerFinanceDebt | "create" | null>(
    null,
  );
  const [requestedOpenDebts, setRequestedOpenDebts] = useState(false);
  const [creating, setCreating] = useState(Boolean(onQuickCreateClose));
  const [settling, setSettling] = useState<ConsumerFinanceDebt | null>(null);
  const [deleting, setDeleting] = useState<ConsumerFinanceDebt | null>(null);
  const [dismissedTargetId, setDismissedTargetId] = useState<string | null>(null);
  const targetedDebt = useQuery({
    queryKey: consumerFinanceKeys.debts(botId, { id: target?.debtId, limit: 1 }),
    queryFn: () => consumerFinanceObligationsApi.debts(botId, { id: target?.debtId, limit: 1 }),
    enabled: Boolean(target?.debtId),
  });
  useEffect(() => {
    const debt = targetedDebt.data?.items[0];
    if (debt?.status === "OPEN" && !command.pending && !settling && dismissedTargetId !== debt.id) {
      setSettling(debt);
    }
  }, [command.pending, dismissedTargetId, settling, targetedDebt.data]);
  const debts = useInfiniteQuery({
    queryKey: consumerFinanceKeys.debts(botId, { status, limit: 50 }),
    enabled: !onQuickCreateClose || requestedOpenDebts,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      consumerFinanceObligationsApi.debts(botId, {
        status,
        limit: 50,
        cursor: pageParam,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const settle = useMutation({
    mutationFn: ({ id, ...input }: DebtSettlementCommand) =>
      consumerFinanceObligationsApi.settleDebt(botId, id, input),
    onSuccess: (result) => {
      // A receipt replay is historical, not the current debt balance.
      // Refetch only affected read families rather than applying stale snapshots.
      if (result.duplicate) {
        void client.invalidateQueries({ queryKey: consumerFinanceKeys.debtsRoot(botId) });
        void client.invalidateQueries({ queryKey: consumerFinanceKeys.transaction(botId, result.transaction.id) });
      } else {
        reconcileConsumerDebtPages(client, botId, result.debt);
        reconcileConsumerTransactionCaches(client, botId, result.transaction, timezone);
      }
      void invalidateConsumerFinanceLedgerReads(client, botId);
      pushToast(t.saved, "success");
    },
    onError: (error) => {
      pushToast(isFinanceImportInProgress(error)
        ? financeTransactionsCopy(locale).regularPaymentImportInProgress
        : t.debtSettleError, "error");
      if (isSettledDebtRejection(error)) {
        void client.invalidateQueries({ queryKey: consumerFinanceKeys.debtsRoot(botId) });
        setSettling(null);
        if (onQuickCreateClose) setCreating(true);
      }
    },
  });
  const pendingMessage = isFinanceImportInProgress(settle.error)
    ? financeTransactionsCopy(locale).regularPaymentImportInProgress
    : undefined;
  const retrySettlement = async () => {
    try {
      await command.submit(null, settle.mutateAsync);
      setSettling(null);
      onQuickCreateClose?.();
    } catch {
      // The unresolved command stays available for retry.
    }
  };
  const remove = useMutation({
    mutationFn: (debt: ConsumerFinanceDebt) =>
      consumerFinanceObligationsApi.deleteDebt(botId, debt.id),
    onSuccess: (_, debt) => {
      removeConsumerDebtFromPages(client, botId, debt.id);
      void invalidateConsumerFinanceLedgerReads(client, botId);
    },
  });
  const items = debts.data?.pages.flatMap((page) => page.items) ?? [];
  const closeCreate = () => {
    setCreating(false);
    onQuickCreateClose?.();
  };
  const saveDebt = (debt: ConsumerFinanceDebt) => {
    reconcileConsumerDebtPages(client, botId, debt);
    setEditing(null);
    onQuickCreateClose?.();
  };
  const debtList = onQuickCreateClose ? null : (
    <div className="space-y-4">
      {command.pending && !settling ? (
        <div className="space-y-2">
          <ErrorState text={pendingMessage ?? t.pendingSettlement} />
          <p className="text-sm text-neutral-300">{command.pending.amount} · {command.pending.settlementDate}</p>
          <Button disabled={command.busy} onClick={() => void retrySettlement()}>
            {command.busy ? t.saving : t.retrySettlement}
          </Button>
        </div>
      ) : null}
      <div className="space-y-3">
        <Button className="w-full" onClick={() => setCreating(true)}>
          {t.addDebt}
        </Button>
        <div className="w-full">
          <label className="mb-1 block text-sm text-neutral-300">
            {t.status}
          </label>
          <Select
            uiLocale={locale}
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as ConsumerFinanceDebtStatus)
            }
          >
            <option value="OPEN">🟢 {t.openDebts}</option>
            <option value="SETTLED">✅ {t.settledDebts}</option>
          </Select>
        </div>
      </div>
      {debts.isLoading ? (
        <LoadingState text={t.loadingDebts} />
      ) : debts.isError ? (
        <div className="space-y-3">
          <ErrorState text={t.debtLoadError} />
          <Button onClick={() => debts.refetch()}>{t.retry}</Button>
        </div>
      ) : items.length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {items.map((debt) => (
            <DebtCard
              key={debt.id}
              debt={debt}
              locale={locale}
              onEdit={() => setEditing(debt)}
              settlementBlocked={Boolean(command.pending)}
              pendingThisDebt={command.pending?.id === debt.id}
              onSettle={() => setSettling(debt)}
              onDelete={() => setDeleting(debt)}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          text={status === "OPEN" ? t.noOpenDebts : t.noSettledDebts}
        />
      )}
      {targetMalformed || (target && targetedDebt.isSuccess && !targetedDebt.data.items[0]) ? (
        <ErrorState text={t.debtLoadError} />
      ) : null}
      {debts.hasNextPage ? (
        <Button
          className="w-full"
          variant="secondary"
          disabled={debts.isFetchingNextPage}
          onClick={() => debts.fetchNextPage()}
        >
          {debts.isFetchingNextPage ? t.loading : t.loadMore}
        </Button>
      ) : null}
    </div>
  );
  return (
    <>
      {debtList}
      {editing ? (
        <FinanceDebtEditor
          key={editing === "create" ? "create" : editing.id}
          botId={botId}
          editing={editing === "create" ? null : editing}
          locale={locale}
          timezone={timezone}
          onClose={() => {
            setEditing(null);
            onQuickCreateClose?.();
          }}
          onSaved={saveDebt}
        />
      ) : null}
      {creating ? (
        <FinanceDebtCreateModal
          debts={items.filter((debt) => debt.status === "OPEN" && !command.pending)}
          locale={locale}
          onChooseSettlement={() => setRequestedOpenDebts(true)}
          loading={debts.isLoading}
          loadError={debts.isError}
          onRetry={() => void debts.refetch()}
          onLoadMore={debts.hasNextPage ? () => void debts.fetchNextPage() : undefined}
          loadingMore={debts.isFetchingNextPage}
          pendingSettlement={command.pending}
          pendingMessage={pendingMessage}
          retryingSettlement={command.busy}
          onRetrySettlement={() => void retrySettlement()}
          onClose={closeCreate}
          onCreateNew={() => {
            setCreating(false);
            setEditing("create");
          }}
          onSettle={(debt) => {
            setCreating(false);
            setSettling(debt);
          }}
        />
      ) : null}
      {settling ? (
        <FinanceDebtSettlementModal
          key={settling.id}
          debt={settling}
          locale={locale}
          onClose={() => {
            if (target?.debtId === settling.id) setDismissedTargetId(settling.id);
            setSettling(null);
            onQuickCreateClose?.();
          }}
          botId={botId}
          openDebts={items.filter((debt) => debt.status === "OPEN")}
          command={command.pending}
          pendingMessage={pendingMessage}
          pending={command.busy}
          onCreate={(intent) => command.submit(intent, settle.mutateAsync)}
        />
      ) : null}
      <FinanceConfirmModal
        key={deleting?.id ?? "delete-debt"}
        open={Boolean(deleting)}
        locale={locale}
        entityName={deleting?.name ?? ""}
        actionLabel={t.deleteDebt}
        description={t.deleteDebtDescription}
        onClose={() => setDeleting(null)}
        onConfirm={() => (deleting ? remove.mutateAsync(deleting) : undefined)}
      />
      {!onQuickCreateClose && remove.isError ? <ErrorState text={t.debtDeleteError} /> : null}
    </>
  );
}

function DebtCard({
  debt,
  locale,
  onEdit,
  onSettle,
  onDelete,
  settlementBlocked,
  pendingThisDebt,
}: {
  debt: ConsumerFinanceDebt;
  locale: FinanceLocale;
  onEdit: () => void;
  onSettle: () => void;
  onDelete: () => void;
  settlementBlocked: boolean;
  pendingThisDebt: boolean;
}) {
  const t = financeDebtsCopy(locale);
  return (
    <Card className={debt.isOverdue ? "border-rose-700" : ""}>
      <div className="relative flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-3 pr-12 sm:pr-0">
          <IconAvatar
            icon={debt.account.iconPresentation}
            label={debt.account.name}
            size="sm"
            bordered={false}
          />
          <div className="min-w-0">
            <h2 className="truncate font-medium">{debt.name}</h2>
            <p className="text-xs text-neutral-400">
              {debt.direction === "I_OWE" ? t.iOwe : t.owedToMe} ·{" "}
              {debt.account.name}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <strong className="shrink-0 tabular-nums">
            {formatMoney(debt.amount, debt.currency, "symbol")}
          </strong>
          {!debt.hasSettlementHistory && !pendingThisDebt ? <div className="absolute right-0 top-0 sm:static">
            <FinanceCardActionsMenu
              label={t.actions}
              actions={[
                ...(debt.status === "OPEN"
                  ? [
                      {
                        label: t.edit,
                        icon: <Pencil size={16} />,
                        onSelect: onEdit,
                      },
                    ]
                  : []),
                {
                  label: t.deleteDebt,
                  icon: <Trash2 size={16} />,
                  onSelect: onDelete,
                  danger: true,
                },
              ]}
            />
          </div> : null}
        </div>
      </div>
      <p
        className={`mt-3 text-sm ${debt.isOverdue ? "font-medium text-rose-300" : "text-neutral-400"}`}
      >
        {debt.isOverdue ? `${t.overdue} · ` : ""}
        {new Intl.DateTimeFormat(financeIntlLocale(locale), {
          timeZone: debt.scheduleTimezone,
        }).format(new Date(debt.dueAt))}
        {debt.status === "SETTLED" ? ` · ${t.settled}` : ""}
      </p>
      {debt.hasSettlementHistory ? <p className="mt-2 text-xs text-neutral-400">{t.settlementHistoryProtected}</p> : null}
      {debt.note ? (
        <p className="mt-2 text-sm text-neutral-400">{debt.note}</p>
      ) : null}
      {debt.status === "OPEN" ? (
        <div className="mt-4 flex gap-2">
          <Button disabled={settlementBlocked} onClick={onSettle}>{t.settle}</Button>
        </div>
      ) : null}
    </Card>
  );
}
