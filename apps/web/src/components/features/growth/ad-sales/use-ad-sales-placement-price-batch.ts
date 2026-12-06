"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isAxiosError } from "axios";
import type { QueryClient } from "@tanstack/react-query";
import type {
  TelegramAdSalePriceBatchOperation,
  TelegramAdSalePriceBatchRequest,
} from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { telegramAdSalesApi } from "@/lib/api";
import {
  assertActiveRequestScope,
  withFreshApiReads,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import {
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { assertSalePlacementEditReady } from "./ad-sales-placement-edit-command";
import {
  compareAndStorePlacementPriceBatch,
  parsePlacementPriceBatch,
  placementPriceBatchSnapshot,
  readPlacementPriceBatch,
  subscribePlacementPriceBatch,
  type PriceBatchInput,
} from "./ad-sales-placement-price-batch-command";
import {
  assertFreshPriceBatchSale,
  assertPriceBatchReceipt,
  assertPriceBatchProgress,
  priceBatchBaseline,
  priceBatchIsActive,
  priceBatchIsTerminal,
} from "./ad-sales-placement-price-batch-result";
import { readScopedAdSale, reconcileScopedAdSale } from "./use-scoped-ad-sale-detail";

const STATUS_DELAY_MS = 2500;
const MAX_AUTOMATIC_READS = 24;
function assertVisible() {
  if (document.visibilityState === "hidden") throw new Error("The price batch dialog is hidden.");
}
const notFound = (error: unknown) => isAxiosError(error) && error.response?.status === 404;
type BatchState =
  | { kind: "checking" | "unknown" | "missing" | "obsolete" | "disabled" }
  | {
      kind: "operation";
      receipt: TelegramAdSalePriceBatchOperation;
      refreshed: boolean;
      issue?: "read" | "cancel" | "refresh";
    };

/** Same-tab admission and receipt recovery; progress reads are visible/active only. */
export function useAdSalesPlacementPriceBatch(
  scope: ApiRequestScope,
  saleId: string,
  client: QueryClient,
  recoveryEnabled = true,
) {
  const { actorId, workspaceId } = scope;
  const visible = useDocumentVisibility();
  const raw = useSyncExternalStore(
    subscribePlacementPriceBatch,
    () => placementPriceBatchSnapshot(scope, saleId),
    () => undefined,
  );
  let pending: TelegramAdSalePriceBatchRequest | null = null;
  let storageUnavailable = false;
  try {
    pending = parsePlacementPriceBatch(raw);
  } catch {
    storageUnavailable = true;
  }
  const [state, setState] = useState<BatchState>({ kind: "checking" });
  const [running, setRunning] = useState(false);
  const busy = useRef(false);
  const automaticReads = useRef(0);
  const readLifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    readLifetime.current = controller;
    return () => controller.abort();
  }, []);
  const assertCurrent = useCallback(
    (command: TelegramAdSalePriceBatchRequest) => {
      const request = { actorId, workspaceId };
      assertActiveRequestScope(request);
      if (readLifetime.current?.signal.aborted) throw new Error("The price batch dialog closed.");
      if (placementPriceBatchSnapshot(request, saleId) !== JSON.stringify(command))
        throw new Error("The pending price batch command changed.");
    },
    [actorId, workspaceId, saleId],
  );
  const readReceipt = useCallback(
    async (command: TelegramAdSalePriceBatchRequest) => {
      assertCurrent(command);
      assertVisible();
      const signal = readLifetime.current?.signal;
      const receipt = await telegramAdSalesApi.getPlacementPriceBatch(
        { actorId, workspaceId },
        saleId,
        command.clientCommandId,
        signal,
      );
      if (signal?.aborted) throw new Error("The price batch read was cancelled.");
      assertCurrent(command);
      assertPriceBatchReceipt(receipt, saleId, command);
      return receipt;
    },
    [actorId, workspaceId, saleId, assertCurrent],
  );
  const readSale = useCallback(
    async (command: TelegramAdSalePriceBatchRequest) => {
      assertCurrent(command);
      assertVisible();
      const signal = readLifetime.current?.signal;
      await Promise.all([
        client.cancelQueries({
          queryKey: telegramAdSalesKeys.detail(saleId),
          exact: true,
        }),
        client.cancelQueries({
          queryKey: telegramAdSalesKeys.scopedDetail(workspaceId, actorId, saleId),
          exact: true,
        }),
      ]);
      assertCurrent(command);
      assertVisible();
      if (signal?.aborted) throw new Error("The deal read was cancelled.");
      const sale = await readScopedAdSale({ actorId, workspaceId }, saleId, signal);
      if (signal?.aborted) throw new Error("The deal read was cancelled.");
      assertCurrent(command);
      return sale;
    },
    [actorId, workspaceId, saleId, assertCurrent, client],
  );
  const accept = useCallback(
    async (
      command: TelegramAdSalePriceBatchRequest,
      receipt: TelegramAdSalePriceBatchOperation,
      previous?: TelegramAdSalePriceBatchOperation,
    ) => {
      assertCurrent(command);
      assertPriceBatchReceipt(receipt, saleId, command);
      assertPriceBatchProgress(previous, receipt);
      setState({ kind: "operation", receipt, refreshed: false });
      if (!priceBatchIsTerminal(receipt)) return;
      try {
        const sale = await readSale(command);
        assertFreshPriceBatchSale(sale, receipt);
        reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
        const successfulChannels = [
          ...new Set(
            receipt.items.filter((item) => item.status === "SUCCESS").map((item) => item.channelId),
          ),
        ];
        if (successfulChannels.length)
          await withFreshApiReads(async () => {
            assertCurrent(command);
            await invalidateTelegramAdSalesDerivedQueries(client, {
              analytics: true,
              recognition: true,
              channelSummaries: true,
              availability: true,
              crmContacts: true,
              publicationCalendar: true,
              channelIds: successfulChannels,
            });
          });
        assertCurrent(command);
        setState({ kind: "operation", receipt, refreshed: true });
      } catch {
        // Keep terminal result visible until an authoritative refresh succeeds.
        setState({
          kind: "operation",
          receipt,
          refreshed: false,
          issue: "refresh",
        });
      }
    },
    [actorId, workspaceId, saleId, assertCurrent, readSale, client],
  );
  const lookup = useCallback(
    async (
      command: TelegramAdSalePriceBatchRequest,
      previous?: TelegramAdSalePriceBatchOperation,
      issue: "read" | "cancel" = "read",
    ) => {
      try {
        await accept(command, await readReceipt(command), previous);
        return;
      } catch (error) {
        if (!notFound(error) || previous) {
          setState(
            previous
              ? {
                  kind: "operation",
                  receipt: previous,
                  refreshed: false,
                  issue,
                }
              : { kind: "unknown" },
          );
          return;
        }
      }
      try {
        const sale = await readSale(command);
        const baseline = priceBatchBaseline(sale, command);
        if (baseline === "same") {
          setState({ kind: "missing" });
          return;
        }
        if (baseline === "newer") {
          // A receipt can be committed after the first exact 404.
          try {
            await accept(command, await readReceipt(command));
          } catch (error) {
            if (!notFound(error)) throw error;
            assertCurrent(command);
            reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
            setState({ kind: "obsolete" });
          }
          return;
        }
      } catch {
        /* No fresh matching deal means no proof that retry/dismissal is safe. */
      }
      setState({ kind: "unknown" });
    },
    [accept, readReceipt, readSale, assertCurrent, actorId, workspaceId, client],
  );
  const run = useCallback(async (operation: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    try {
      await operation();
    } finally {
      busy.current = false;
      setRunning(false);
    }
  }, []);
  useEffect(() => {
    if (!recoveryEnabled || !visible || state.kind !== "checking" || running) return;
    let stored: TelegramAdSalePriceBatchRequest | null;
    try {
      stored = readPlacementPriceBatch({ actorId, workspaceId }, saleId);
    } catch {
      return;
    }
    // React StrictMode probes effect setup/cleanup in development. Defer the
    // first read until the surviving mounted effect owns its abort signal.
    let stopped = false;
    if (stored)
      void Promise.resolve().then(() => {
        if (!stopped && stored) void run(() => lookup(stored));
      });
    return () => {
      stopped = true;
    };
  }, [actorId, workspaceId, saleId, state.kind, visible, running, lookup, run, recoveryEnabled]);
  const receipt = state.kind === "operation" ? state.receipt : undefined;
  const issue = state.kind === "operation" ? state.issue : undefined;
  useEffect(() => {
    if (
      !recoveryEnabled ||
      !visible ||
      running ||
      issue ||
      !raw ||
      !priceBatchIsActive(receipt) ||
      automaticReads.current >= MAX_AUTOMATIC_READS
    )
      return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "hidden") return;
      try {
        const command = parsePlacementPriceBatch(raw);
        if (command) {
          automaticReads.current++;
          void run(() => lookup(command, receipt));
        }
      } catch {
        /* Storage failure blocks writes. */
      }
    }, STATUS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [visible, running, issue, raw, receipt, state, lookup, run, recoveryEnabled]);
  const enabled = async () => {
    assertActiveRequestScope(scope);
    assertVisible();
    if (!readLifetime.current || readLifetime.current.signal.aborted)
      throw new Error("The price batch dialog closed.");
    const settings = await telegramAdSalesApi.getWorkspaceSettings(scope);
    assertActiveRequestScope(scope);
    assertVisible();
    if (!readLifetime.current || readLifetime.current.signal.aborted)
      throw new Error("The price batch dialog closed.");
    return settings.placementPriceBatchEnabled === true;
  };
  const post = async (command: TelegramAdSalePriceBatchRequest) => {
    setState({ kind: "checking" });
    try {
      assertCurrent(command);
      assertVisible();
      await accept(
        command,
        await telegramAdSalesApi.admitPlacementPriceBatch(scope, saleId, command),
      );
    } catch {
      if (document.visibilityState !== "hidden") await lookup(command);
    }
  };
  return {
    pending,
    storageUnavailable,
    state,
    running,
    async submitIfEnabled(candidate: () => PriceBatchInput) {
      assertSalePlacementEditReady(scope, saleId);
      if (!(await enabled())) return false;
      assertSalePlacementEditReady(scope, saleId);
      const command = { clientCommandId: crypto.randomUUID(), ...candidate() };
      automaticReads.current = 0;
      await run(async () => {
        compareAndStorePlacementPriceBatch(scope, saleId, null, command);
        await post(command);
      });
      return true;
    },
    canRetry: Boolean(pending && (state.kind === "missing" || state.kind === "disabled")),
    retry() {
      if (!pending || (state.kind !== "missing" && state.kind !== "disabled")) return;
      void run(async () => {
        try {
          assertCurrent(pending);
          if (!(await enabled())) {
            setState({ kind: "disabled" });
            return;
          }
          // The same receipt may have appeared since the operator saw a 404.
          // Re-check exact identity + unchanged fresh versions before replay.
          try {
            await accept(pending, await readReceipt(pending));
            return;
          } catch (error) {
            if (!notFound(error)) throw error;
          }
          if (priceBatchBaseline(await readSale(pending), pending) !== "same") {
            await lookup(pending);
            return;
          }
          await post(pending);
        } catch {
          setState({ kind: "unknown" });
        }
      });
    },
    refresh() {
      if (!pending) return;
      automaticReads.current = 0;
      void run(async () => {
        if (issue === "refresh" && receipt) {
          await accept(pending, receipt);
          return;
        }
        await lookup(pending, receipt);
      });
    },
    cancel() {
      if (!pending || !receipt?.canCancel || !priceBatchIsActive(receipt)) return;
      void run(async () => {
        try {
          assertCurrent(pending);
          assertVisible();
          await accept(
            pending,
            await telegramAdSalesApi.cancelPlacementPriceBatch(
              scope,
              saleId,
              pending.clientCommandId,
            ),
            receipt,
          );
        } catch {
          await lookup(pending, receipt, "cancel");
        }
      });
    },
    finish() {
      if (
        !pending ||
        (state.kind !== "obsolete" &&
          !(state.kind === "operation" && priceBatchIsTerminal(state.receipt) && state.refreshed))
      )
        return;
      assertCurrent(pending);
      compareAndStorePlacementPriceBatch(scope, saleId, pending, null);
      setState({ kind: "checking" });
    },
  };
}
