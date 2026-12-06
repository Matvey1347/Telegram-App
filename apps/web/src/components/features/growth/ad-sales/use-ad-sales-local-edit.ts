"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isAxiosError } from "axios";
import type { QueryClient } from "@tanstack/react-query";
import type {
  TelegramAdSaleLocalEditReceipt,
  TelegramAdSaleLocalEditReceiptRequest,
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
import { accountKeys } from "@/lib/query-keys";
import { readScopedAdSale, reconcileScopedAdSale } from "./use-scoped-ad-sale-detail";
import { assertSalePlacementEditReady } from "./ad-sales-placement-edit-command";
import {
  compareAndStoreLocalEdit,
  localEditSnapshot,
  parseLocalEdit,
  readLocalEdit,
  subscribeLocalEdit,
} from "./ad-sales-local-edit-command";
import { localEditBaseline, type LocalEditInput } from "./ad-sales-local-edit-input";
import { assertFreshLocalEdit, assertLocalEditReceipt } from "./ad-sales-local-edit-result";

type State =
  | { kind: "checking" | "unknown" | "missing" | "obsolete" | "disabled" }
  | { kind: "accepted"; receipt: TelegramAdSaleLocalEditReceipt; refreshed: boolean };
const notFound = (error: unknown) => isAxiosError(error) && error.response?.status === 404;
const assertVisible = () => {
  if (document.visibilityState === "hidden") throw new Error("The deal dialog is hidden.");
};

/** One user-initiated scoped receipt. No jobs, polling or automatic POST replay. */
export function useAdSalesLocalEdit(
  scope: ApiRequestScope,
  saleId: string,
  client: QueryClient,
  recoveryEnabled: boolean,
) {
  const { actorId, workspaceId } = scope,
    visible = useDocumentVisibility();
  const raw = useSyncExternalStore(
    subscribeLocalEdit,
    () => localEditSnapshot(scope, saleId),
    () => undefined,
  );
  let pending: TelegramAdSaleLocalEditReceiptRequest | null = null,
    storageUnavailable = false;
  try {
    pending = parseLocalEdit(raw);
  } catch {
    storageUnavailable = true;
  }
  const [state, setState] = useState<State>({ kind: "checking" });
  const [running, setRunning] = useState(false);
  const busy = useRef(false),
    lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const assertCurrent = useCallback(
    (command: TelegramAdSaleLocalEditReceiptRequest) => {
      const request = { actorId, workspaceId };
      assertActiveRequestScope(request);
      if (!lifetime.current || lifetime.current.signal.aborted)
        throw new Error("The deal dialog closed.");
      if (localEditSnapshot(request, saleId) !== JSON.stringify(command))
        throw new Error("Pending deal note command changed.");
    },
    [actorId, workspaceId, saleId],
  );
  const getReceipt = useCallback(
    async (command: TelegramAdSaleLocalEditReceiptRequest) => {
      assertCurrent(command);
      assertVisible();
      const signal = lifetime.current?.signal;
      const receipt = await telegramAdSalesApi.getLocalEditReceipt(
        { actorId, workspaceId },
        saleId,
        command.clientCommandId,
        signal,
      );
      if (signal?.aborted) throw new Error("The receipt check was cancelled.");
      assertCurrent(command);
      assertLocalEditReceipt(receipt, saleId, command);
      return receipt;
    },
    [actorId, workspaceId, saleId, assertCurrent],
  );
  const freshSale = useCallback(
    async (command: TelegramAdSaleLocalEditReceiptRequest) => {
      assertCurrent(command);
      assertVisible();
      const signal = lifetime.current?.signal;
      await Promise.all([
        client.cancelQueries({ queryKey: telegramAdSalesKeys.detail(saleId), exact: true }),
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
    [actorId, workspaceId, saleId, client, assertCurrent],
  );
  const accept = useCallback(
    async (
      command: TelegramAdSaleLocalEditReceiptRequest,
      receipt: TelegramAdSaleLocalEditReceipt,
    ) => {
      assertCurrent(command);
      assertLocalEditReceipt(receipt, saleId, command);
      setState({ kind: "accepted", receipt, refreshed: false });
      try {
        const sale = await freshSale(command);
        assertFreshLocalEdit(sale, receipt, command);
        await withFreshApiReads(async () => {
          assertCurrent(command);
          reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
          await Promise.all([
            ...(command.metadata
              ? [
                  invalidateTelegramAdSalesDerivedQueries(client, {
                    analytics: true,
                    crmContacts: true,
                  }),
                ]
              : []),
            ...(command.paymentNotes.length
              ? [client.invalidateQueries({ queryKey: accountKeys.transactions() })]
              : []),
          ]);
        });
        assertCurrent(command);
        setState({ kind: "accepted", receipt, refreshed: true });
      } catch {
        setState({ kind: "accepted", receipt, refreshed: false });
      }
    },
    [assertCurrent, saleId, freshSale, client, actorId, workspaceId],
  );
  const lookup = useCallback(
    async (command: TelegramAdSaleLocalEditReceiptRequest) => {
      try {
        await accept(command, await getReceipt(command));
        return;
      } catch (error) {
        if (!notFound(error)) {
          setState({ kind: "unknown" });
          return;
        }
      }
      try {
        const sale = await freshSale(command),
          baseline = localEditBaseline(sale, command);
        if (baseline === "same") {
          setState({ kind: "missing" });
          return;
        }
        if (baseline === "newer") {
          try {
            await accept(command, await getReceipt(command));
          } catch (error) {
            if (!notFound(error)) throw error;
            assertCurrent(command);
            reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
            setState({ kind: "obsolete" });
          }
          return;
        }
      } catch {
        /* No authoritative proof means no replay or dismissal. */
      }
      setState({ kind: "unknown" });
    },
    [accept, getReceipt, freshSale, assertCurrent, client, actorId, workspaceId],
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
    let stored: TelegramAdSaleLocalEditReceiptRequest | null;
    try {
      stored = readLocalEdit({ actorId, workspaceId }, saleId);
    } catch {
      return;
    }
    let stopped = false;
    if (stored)
      void Promise.resolve().then(() => {
        if (!stopped && stored) void run(() => lookup(stored));
      });
    return () => {
      stopped = true;
    };
  }, [recoveryEnabled, visible, state.kind, running, actorId, workspaceId, saleId, run, lookup]);
  const enabled = async () => {
    assertActiveRequestScope(scope);
    assertVisible();
    if (!lifetime.current || lifetime.current.signal.aborted)
      throw new Error("The deal dialog closed.");
    const settings = await telegramAdSalesApi.getWorkspaceSettings(scope);
    assertActiveRequestScope(scope);
    assertVisible();
    if (!lifetime.current || lifetime.current.signal.aborted)
      throw new Error("The deal dialog closed.");
    return settings.localEditReceiptEnabled === true;
  };
  const post = async (command: TelegramAdSaleLocalEditReceiptRequest) => {
    setState({ kind: "checking" });
    try {
      assertCurrent(command);
      assertVisible();
      await accept(
        command,
        await telegramAdSalesApi.editLocalSaleWithReceipt(scope, saleId, command),
      );
    } catch {
      if (document.visibilityState !== "hidden") await lookup(command);
    }
  };
  return {
    pending,
    state,
    storageUnavailable,
    running,
    async submitIfEnabled(candidate: () => LocalEditInput) {
      assertSalePlacementEditReady(scope, saleId);
      if (!(await enabled())) return false;
      assertSalePlacementEditReady(scope, saleId);
      const command = { clientCommandId: crypto.randomUUID(), ...candidate() };
      await run(async () => {
        compareAndStoreLocalEdit(scope, saleId, null, command);
        await post(command);
      });
      return true;
    },
    refresh() {
      if (!pending) return;
      void run(async () => {
        if (state.kind === "accepted") await accept(pending, state.receipt);
        else await lookup(pending);
      });
    },
    retry() {
      if (!pending || (state.kind !== "missing" && state.kind !== "disabled")) return;
      void run(async () => {
        try {
          assertCurrent(pending);
          if (!(await enabled())) {
            setState({ kind: "disabled" });
            return;
          }
          try {
            await accept(pending, await getReceipt(pending));
            return;
          } catch (error) {
            if (!notFound(error)) throw error;
          }
          if (localEditBaseline(await freshSale(pending), pending) !== "same") {
            await lookup(pending);
            return;
          }
          await post(pending);
        } catch {
          setState({ kind: "unknown" });
        }
      });
    },
    finish() {
      if (
        !pending ||
        (state.kind !== "obsolete" && !(state.kind === "accepted" && state.refreshed))
      )
        return;
      assertCurrent(pending);
      compareAndStoreLocalEdit(scope, saleId, pending, null);
      setState({ kind: "checking" });
    },
  };
}
