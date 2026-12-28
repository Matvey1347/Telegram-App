"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { IconButton } from "@/components/ui/buttons";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import type { TelegramAdProduct } from "@telegram-system/shared";
import type { CurrencySettings, TelegramChannel } from "@/lib/api";
import { telegramAdSalesApi, telegramChannelsApi } from "@/lib/api";
import {
  ErrorState,
  Button,
  ConfirmDeleteModal,
  FormField,
  Input,
  Modal,
  Skeleton,
  ToggleRow,
} from "@/components/ui/primitives";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { networkKeys, telegramChannelKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { channelMoneyCurrency, type ChannelSettingsDraft } from "./channel-settings-draft";
import { useWindowText, type WindowText } from "./use-window-text";
import { useUiText } from "@/i18n/ui-text";

const standardFormats = new Set([
  "1/24",
  "1/48",
  "1/72",
  "1/permanent",
  "No auto-delete",
]);

// These two are one hour on top by definition; the server reads the old names as them.
const oneHourFormats = new Set(["1/48", "1/72", "2/48", "3/72"]);

function draftTopHours(draft: Pick<FormatDraft, "name" | "topHours">) {
  return oneHourFormats.has(draft.name.trim()) ? "1" : draft.topHours;
}

type FormatDraft = {
  productId?: string;
  name: string;
  topHours: string;
  feedHours: string;
  permanent: boolean;
  active: boolean;
  position: number;
};

function displayName(product: Pick<TelegramAdProduct, "name" | "isPermanent">, { say }: WindowText) {
  return product.isPermanent && ["1/permanent", "No auto-delete"].includes(product.name.trim())
    ? say("channelWindows.noAutoDelete")
    : product.name;
}

function formatDraft(product?: TelegramAdProduct, position = 0): FormatDraft {
  return {
    productId: product?.id,
    name: product?.name ?? "",
    topHours: String(
      product?.topDurationMinutes
        ? Math.max(1, Math.round(product.topDurationMinutes / 60))
        : 1,
    ),
    feedHours: String(
      product?.feedDurationHours ?? product?.deleteAfterHours ?? 24,
    ),
    permanent: product?.isPermanent ?? false,
    active: product?.isActive ?? true,
    position: product?.position ?? position,
  };
}

function delivery(product: TelegramAdProduct, { say }: WindowText) {
  const topHours = product.topDurationMinutes
    ? Math.max(1, Math.round(product.topDurationMinutes / 60))
    : 1;
  return product.isPermanent
    ? say("channelWindows.deliveryPermanent", { hours: topHours })
    : say("channelWindows.delivery", { hours: topHours, feed: product.feedDurationHours ?? product.deleteAfterHours ?? 24 });
}

export function ChannelEconomicsEditor({
  channel,
  currencySettings,
  onClose,
  embedded = false,
  draft,
  onDraftChange,
}: {
  channel: TelegramChannel;
  currencySettings?: CurrencySettings | null;
  onClose: () => void;
  embedded?: boolean;
  draft?: ChannelSettingsDraft;
  onDraftChange?: (patch: Partial<ChannelSettingsDraft>) => void;
}) {
  const tx = useUiText();
  const text = useWindowText();
  const { say } = text;
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const [localCpm, setLocalCpm] = useState(
    channel.adBaseCpm == null ? "" : String(channel.adBaseCpm),
  );
  const [localInternalCpm, setLocalInternalCpm] = useState(
    channel.internalCpm == null ? "" : String(channel.internalCpm),
  );
  const displayCurrency = useFinanceValuationCurrency();
  const [localCurrency, setLocalCurrency] = useState(() =>
    channelMoneyCurrency(channel, displayCurrency),
  );
  const [localTargetCpa, setLocalTargetCpa] = useState(
    channel.targetCpa == null ? "" : String(channel.targetCpa),
  );
  const [localNormalCpa, setLocalNormalCpa] = useState(
    channel.stopCpaFrom == null ? "" : String(channel.stopCpaFrom),
  );
  const cpm = draft?.adBaseCpm ?? localCpm;
  const internalCpm = draft?.internalCpm ?? localInternalCpm;
  const currency = draft?.adBaseCurrency ?? localCurrency;
  const targetCpa = draft?.targetCpa ?? localTargetCpa;
  const normalCpa = draft?.stopCpaFrom ?? localNormalCpa;
  const setCpm = (value: string) =>
    onDraftChange ? onDraftChange({ adBaseCpm: value }) : setLocalCpm(value);
  const setInternalCpm = (value: string) =>
    onDraftChange
      ? onDraftChange({ internalCpm: value })
      : setLocalInternalCpm(value);
  const setCurrency = (value: string) =>
    onDraftChange
      ? onDraftChange({ adBaseCurrency: value, adBaseCurrencyChosen: true })
      : setLocalCurrency(value);
  const setTargetCpa = (value: string) =>
    onDraftChange
      ? onDraftChange({ targetCpa: value })
      : setLocalTargetCpa(value);
  const setNormalCpa = (value: string) =>
    onDraftChange
      ? onDraftChange({ stopCpaFrom: value })
      : setLocalNormalCpa(value);
  const [editing, setEditing] = useState<FormatDraft | null>(null);
  const [deleting, setDeleting] = useState<TelegramAdProduct | null>(null);
  const economics = channel.preview?.financialSummary.assetEconomics;
  const currencies = useMemo(
    () =>
      Array.from(
        new Set(
          [
            economics?.currency,
            displayCurrency,
            channel.adBaseCurrency,
            channel.kpiCurrency,
            currencySettings?.primaryCurrency,
            ...(currencySettings?.supportedCurrencies ?? []),
          ].filter((value): value is string => Boolean(value)),
        ),
      ).sort(),
    [
      channel.adBaseCurrency,
      channel.kpiCurrency,
      displayCurrency,
      currencySettings,
      economics?.currency,
    ],
  );
  const setupQuery = useQuery({
    queryKey: telegramAdSalesKeys.channelSetup(channel.id),
    queryFn: () => telegramAdSalesApi.getChannelSetup(channel.id),
    staleTime: 60_000,
  });
  const products = setupQuery.data?.products ?? [];

  const economicsMutation = useMutation({
    mutationFn: () =>
      telegramChannelsApi.updateQuiet(channel.id, {
        adBaseCpm: cpm.trim() ? Number(cpm) : null,
        internalCpm: internalCpm.trim() ? Number(internalCpm) : null,
        adBaseCurrency: currency,
        kpiCurrency: currency,
        targetCpa: targetCpa.trim() ? Number(targetCpa) : null,
        stopCpaFrom: normalCpa.trim() ? Number(normalCpa) : null,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.lists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.cardLists(),
        }),
        queryClient.invalidateQueries({ queryKey: networkKeys.list() }),
      ]);
      pushToast(say("channelWindows.economicsUpdated"), "success");
      onClose();
    },
    onError: () => pushToast(say("channelWindows.economicsFailed"), "error"),
  });
  const formatMutation = useMutation({
    mutationFn: async (
      operation:
        | { kind: "save"; draft: FormatDraft }
        | { kind: "toggle"; product: TelegramAdProduct }
        | { kind: "delete"; product: TelegramAdProduct },
    ) => {
      if (operation.kind === "delete")
        return telegramAdSalesApi.deactivateProduct(operation.product.id);
      if (operation.kind === "toggle")
        return telegramAdSalesApi.updateProduct(operation.product.id, {
          isActive: !operation.product.isActive,
        });
      const draft = operation.draft;
      const feedHours = Math.max(1, Number(draft.feedHours));
      const payload = {
        name: draft.name.trim(),
        defaultPricingMode: "CPM",
        minimumPrice: 0,
        currency,
        isActive: draft.active,
        position: draft.position,
        topDurationMinutes: Math.max(1, Number(draftTopHours(draft))) * 60,
        feedDurationHours: draft.permanent ? null : feedHours,
        deleteAfterHours: draft.permanent ? null : feedHours,
        isPermanent: draft.permanent,
      };
      return draft.productId
        ? telegramAdSalesApi.updateProduct(draft.productId, payload)
        : telegramAdSalesApi.createProduct(channel.id, payload);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramAdSalesKeys.channelSetup(channel.id),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramAdSalesKeys.channelProducts(channel.id),
        }),
      ]);
      setEditing(null);
      setDeleting(null);
      pushToast(say("channelWindows.formatsUpdated"), "success");
    },
    onError: () => pushToast(say("channelWindows.formatsUpdateFailed"), "error"),
  });
  const invalidNumber = [cpm, internalCpm, targetCpa, normalCpa].some(
    (value) =>
      value.trim() && (!Number.isFinite(Number(value)) || Number(value) < 0),
  );
  const invalidKpi =
    targetCpa.trim() &&
    normalCpa.trim() &&
    Number(targetCpa) >= Number(normalCpa);
  const invalidFormat =
    editing &&
    (!editing.name.trim() ||
      Number(draftTopHours(editing)) <= 0 ||
      (!editing.permanent && Number(editing.feedHours) <= 0));

  const content = (
    <div className="space-y-5">
      <p className="text-sm text-neutral-400">
        {say("channelWindows.economicsHint")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={say("channelWindows.externalCpm")}>
          <CurrencyAmountInput
            currency={currency}
            currencies={currencies}
            currencyLabel={say("channelWindows.currency")}
            onCurrencyChange={setCurrency}
            inputMode="decimal"
            value={cpm}
            onChange={(event) => setCpm(event.target.value)}
            placeholder={say("channelWindows.notSet")}
          />
        </FormField>
        <FormField label={say("channelWindows.internalCpm")}>
          <CurrencyAmountInput
            currency={currency}
            inputMode="decimal"
            value={internalCpm}
            onChange={(event) => setInternalCpm(event.target.value)}
            placeholder={say("channelWindows.notSet")}
          />
        </FormField>
      </div>
      <div className="rounded-md border border-neutral-800 bg-neutral-950/50 p-3">
        <p className="text-sm font-medium text-white">{say("channelWindows.kpiLimits")}</p>
        <p className="mt-1 text-xs text-neutral-400">
          {say("channelWindows.kpiHint")}
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <FormField label={say("channelWindows.goodCpa")}>
            <CurrencyAmountInput
              currency={currency}
              inputMode="decimal"
              value={targetCpa}
              onChange={(event) => setTargetCpa(event.target.value)}
              placeholder={say("channelWindows.optional")}
            />
          </FormField>
          <FormField label={say("channelWindows.normalCpa")}>
            <CurrencyAmountInput
              currency={currency}
              inputMode="decimal"
              value={normalCpa}
              onChange={(event) => setNormalCpa(event.target.value)}
              placeholder={say("channelWindows.optional")}
            />
          </FormField>
        </div>
      </div>

      <section className="rounded-md border border-neutral-800 bg-neutral-950/50 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-white">
              {say("channelWindows.formats")}
            </h3>
            <p className="text-xs text-neutral-400">
              {say("channelWindows.formatsHint")}
            </p>
          </div>
          <Button
            variant="secondary"
            className="inline-flex items-center gap-2"
            onClick={() => setEditing(formatDraft(undefined, products.length))}
          >
            <Plus size={15} /> {say("channelWindows.newFormat")}
          </Button>
        </div>
        {setupQuery.isLoading ? (
          <div
            className="mt-3 space-y-2"
            aria-label={say("channelWindows.loadingFormats")}
          >
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : setupQuery.isError ? (
          <ErrorState text={say("channelWindows.formatsLoadFailed")} onRetry={() => void setupQuery.refetch()} />
        ) : products.length ? (
          <div className="mt-3 divide-y divide-neutral-800 overflow-hidden rounded-md border border-neutral-800">
            {products.map((product) => (
              <div
                key={product.id}
                className="flex items-center gap-2 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {displayName(product, text)}
                  </p>
                  <p className="truncate text-xs text-neutral-500">
                    {delivery(product, text)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={formatMutation.isPending}
                  onClick={() =>
                    formatMutation.mutate({ kind: "toggle", product })
                  }
                  aria-label={say(product.isActive ? "channelWindows.disableFormat" : "channelWindows.enableFormat", { name: displayName(product, text) })}
                  className={`rounded-full px-2 py-1 text-xs ${product.isActive ? "bg-emerald-500/15 text-emerald-300" : "bg-neutral-800 text-neutral-400"}`}
                >
                  {product.isActive ? say("channelWindows.active") : say("channelWindows.disabled")}
                </button>
                <IconButton
                  size="sm"
                  onClick={() => setEditing(formatDraft(product))}
                  aria-label={say("channelWindows.editFormat", { name: displayName(product, text) })}
                />
                {!standardFormats.has(product.name.trim()) ? (
                  <IconButton
                    kind="delete"
                    size="sm"
                    onClick={() => setDeleting(product)}
                    aria-label={say("channelWindows.deleteFormat", { name: displayName(product, text) })}
                  />
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-md border border-dashed border-neutral-800 p-3 text-sm text-neutral-500">
            {say("channelWindows.noFormats")}
          </p>
        )}

        {editing ? (
          <div className="mt-3 space-y-3 rounded-md border border-blue-900/60 bg-blue-950/10 p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField label={say("channelWindows.formatName")} required>
                <Input
                  value={editing.name}
                  onChange={(event) =>
                    setEditing({ ...editing, name: event.target.value })
                  }
                />
              </FormField>
              <FormField label={say("channelWindows.hoursFirst")}>
                <Input
                  inputMode="numeric"
                  disabled={oneHourFormats.has(editing.name.trim())}
                  value={draftTopHours(editing)}
                  onChange={(event) =>
                    setEditing({ ...editing, topHours: event.target.value })
                  }
                />
              </FormField>
              <FormField label={say("channelWindows.hoursInFeed")}>
                <Input
                  inputMode="numeric"
                  disabled={editing.permanent}
                  value={editing.feedHours}
                  onChange={(event) =>
                    setEditing({ ...editing, feedHours: event.target.value })
                  }
                />
              </FormField>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <ToggleRow
                checked={editing.active}
                onChange={(active) => setEditing({ ...editing, active })}
                label={say("channelWindows.active")}
              />
              <ToggleRow
                checked={editing.permanent}
                onChange={(permanent) => setEditing({ ...editing, permanent })}
                label={say("channelWindows.noAutoDelete")}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>
                {say("channelWindows.cancel")}
              </Button>
              <Button
                disabled={formatMutation.isPending || Boolean(invalidFormat)}
                onClick={() =>
                  formatMutation.mutate({ kind: "save", draft: editing })
                }
              >
                {say("channelWindows.saveFormat")}
              </Button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
  const footer = (
    <div className="flex justify-end gap-2">
      <Button
        variant="secondary"
        onClick={onClose}
        disabled={economicsMutation.isPending}
      >
        {say("channelWindows.cancel")}
      </Button>
      <Button
        loading={economicsMutation.isPending}
        onClick={() => economicsMutation.mutate()}
        disabled={
          economicsMutation.isPending ||
          Boolean(invalidNumber) ||
          Boolean(invalidKpi)
        }
      >
        {say("channelWindows.saveEconomics")}
      </Button>
    </div>
  );
  return (
    <>
      {embedded ? (
        content
      ) : (
        <Modal
          open
          onClose={onClose}
          title={tx("Economics · {title}", { title: channel.title })}
          size="xl"
          loading={economicsMutation.isPending}
          footer={footer}
        >
          {content}
        </Modal>
      )}
      <ConfirmDeleteModal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        entityName={deleting ? displayName(deleting, text) : ""}
        description={tx("This custom format will stop appearing in new ad bookings.")}
        onConfirm={() =>
          deleting
            ? formatMutation.mutateAsync({ kind: "delete", product: deleting })
            : undefined
        }
      />
    </>
  );
}
