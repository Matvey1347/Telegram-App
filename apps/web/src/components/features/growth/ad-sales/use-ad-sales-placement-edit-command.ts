"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isAxiosError } from "axios";
import type { QueryClient } from "@tanstack/react-query";
import type { TelegramAdSale, TelegramAdSalePlacementEditReceipt } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";
import {
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import { readScopedAdSale, reconcileScopedAdSale } from "./use-scoped-ad-sale-detail";
import {
  assertSalePlacementEditReady,
  clearPlacementEdit,
  parsePlacementEdit,
  persistPlacementEdit,
  placementEditSnapshot,
  readPlacementEdit,
  samePendingPlacementEdit,
  subscribePlacementEdit,
  type PendingPlacementEdit,
} from "./ad-sales-placement-edit-command";

type Verification =
  | { kind: "checking" }
  | { kind: "unknown" }
  | { kind: "missing" }
  | { kind: "obsolete" }
  | { kind: "accepted"; receipt: TelegramAdSalePlacementEditReceipt; refreshed: boolean };

const notFound = (error: unknown) => isAxiosError(error) && error.response?.status === 404;

function assertReceipt(
  receipt: TelegramAdSalePlacementEditReceipt,
  saleId: string,
  pending: PendingPlacementEdit,
) {
  if (typeof receipt.id !== "string" || !receipt.id || receipt.status !== "SUCCESS" || receipt.saleId !== saleId ||
    receipt.placementId !== pending.placementId ||
    receipt.clientCommandId !== pending.payload.clientCommandId ||
    !Number.isFinite(Date.parse(receipt.expectedUpdatedAt)) ||
    Date.parse(receipt.expectedUpdatedAt) !== Date.parse(pending.payload.edit.expectedUpdatedAt) ||
    !Number.isFinite(Date.parse(receipt.resultUpdatedAt)) ||
    Date.parse(receipt.resultUpdatedAt) < Date.parse(receipt.expectedUpdatedAt) ||
    !Number.isFinite(Date.parse(receipt.acceptedAt))) {
    throw new Error("Placement edit receipt does not match the command.");
  }
  const edit = pending.payload.edit;
  if (edit.scheduledAt !== undefined) {
    const evidence = receipt.publicationReschedule;
    if (!evidence || evidence.managedPostId !== edit.expectedManagedPostId ||
      Date.parse(evidence.expectedRevision) !== Date.parse(edit.expectedManagedPostUpdatedAt) ||
      Date.parse(evidence.originalScheduledAt) !== Date.parse(edit.originalManagedScheduledAt) ||
      Date.parse(evidence.scheduledAt) !== Date.parse(edit.scheduledAt) ||
      !Number.isFinite(Date.parse(evidence.resultRevision)) || Date.parse(evidence.resultRevision) <= Date.parse(evidence.expectedRevision))
      throw new Error("Placement schedule receipt does not match the command.");
  }
}

/** One persisted command per scoped deal. No polling and no automatic POST retry. */
export function useAdSalesPlacementEditCommand(scope: ApiRequestScope, saleId: string, client: QueryClient) {
  const { actorId, workspaceId } = scope;
  const request = { actorId, workspaceId };
  const raw = useSyncExternalStore(
    subscribePlacementEdit,
    () => placementEditSnapshot(request, saleId),
    () => undefined,
  );
  let pending: PendingPlacementEdit | null = null;
  let storageUnavailable = false;
  try { pending = parsePlacementEdit(raw); } catch { storageUnavailable = true; }
  const [verification, setVerification] = useState<Verification>({ kind: "checking" });
  const busy = useRef(false);

  const assertPending = useCallback((command: PendingPlacementEdit) => {
    const currentScope = { actorId, workspaceId };
    assertActiveRequestScope(currentScope);
    if (!samePendingPlacementEdit(readPlacementEdit(currentScope, saleId), command))
      throw new Error("Pending placement edit changed.");
  }, [actorId, workspaceId, saleId]);

  const getReceipt = useCallback(async (command: PendingPlacementEdit) => {
    assertPending(command);
    const receipt = await telegramAdSalesApi.getPlacementEditReceipt(
      { actorId, workspaceId }, saleId, command.placementId, command.payload.clientCommandId,
    );
    assertPending(command);
    assertReceipt(receipt, saleId, command);
    return receipt;
  }, [actorId, workspaceId, saleId, assertPending]);

  const freshSale = useCallback(async (command: PendingPlacementEdit): Promise<TelegramAdSale> => {
    assertPending(command);
    await client.cancelQueries({ queryKey: telegramAdSalesKeys.detail(saleId) });
    assertPending(command);
    const sale = await readScopedAdSale({ actorId, workspaceId }, saleId);
    assertPending(command);
    return sale;
  }, [actorId, workspaceId, saleId, assertPending, client]);

  const accept = useCallback(async (command: PendingPlacementEdit, receipt: TelegramAdSalePlacementEditReceipt) => {
    assertPending(command);
    assertReceipt(receipt, saleId, command);
    setVerification({ kind: "accepted", receipt, refreshed: false });
    try {
      const sale = await freshSale(command);
      const current = sale.placements.find((p) => p.id === command.placementId);
      if (!current || !Number.isFinite(Date.parse(current.updatedAt)) ||
        Date.parse(current.updatedAt) < Date.parse(receipt.resultUpdatedAt))
        throw new Error("Could not load the accepted placement version.");
      const evidence = receipt.publicationReschedule;
      if (evidence && Date.parse(current.updatedAt) === Date.parse(receipt.resultUpdatedAt) &&
        (Date.parse(current.scheduledAt) !== Date.parse(evidence.scheduledAt) ||
          current.managedPostId !== evidence.managedPostId ||
          Date.parse(current.managedPost?.scheduledAt ?? '') !== Date.parse(evidence.scheduledAt)))
        throw new Error("Could not load the accepted publication schedule.");
      reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
      await invalidateTelegramAdSalesDerivedQueries(client, {
        analytics: true, recognition: true, channelSummaries: true,
        availability: true, crmContacts: true, publicationCalendar: true,
        channelIds: [current.telegramChannelId],
      });
      assertPending(command);
      setVerification({ kind: "accepted", receipt, refreshed: true });
    } catch {
      // Receipt is already authoritative. Keep the pointer until refresh succeeds.
      setVerification({ kind: "accepted", receipt, refreshed: false });
    }
  }, [assertPending, saleId, freshSale, client, actorId, workspaceId]);

  const verify = useCallback(async (command: PendingPlacementEdit) => {
    setVerification({ kind: "checking" });
    try {
      await accept(command, await getReceipt(command));
    } catch (error) {
      if (!notFound(error)) { setVerification({ kind: "unknown" }); return; }
      try {
        const sale = await freshSale(command);
        const placement = sale.placements.find((p) => p.id === command.placementId);
        if (placement && Number.isFinite(Date.parse(placement.updatedAt))) {
          if (Date.parse(placement.updatedAt) === Date.parse(command.payload.edit.expectedUpdatedAt)) {
            // Even a deterministic POST 400 with no receipt is not a success
            // or abandonment proof. Keep the exact command for explicit retry.
            reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
            setVerification({ kind: "missing" });
            return;
          }
          if (Date.parse(placement.updatedAt) < Date.parse(command.payload.edit.expectedUpdatedAt)) {
            setVerification({ kind: "unknown" });
            return;
          }
          // Version advanced: check again AFTER the authoritative read, so a
          // late committed receipt cannot be dismissed as obsolete.
          try { await accept(command, await getReceipt(command)); }
          catch (secondError) {
            if (notFound(secondError)) {
              assertPending(command);
              reconcileScopedAdSale(client, { actorId, workspaceId }, sale);
              setVerification({ kind: "obsolete" });
            } else setVerification({ kind: "unknown" });
          }
          return;
        }
      } catch { /* A missing or inaccessible sale is not proof of obsolescence. */ }
      setVerification({ kind: "unknown" });
    }
  }, [accept, getReceipt, freshSale, assertPending, client, actorId, workspaceId]);

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try { await operation(); } finally { busy.current = false; }
  }, []);

  const check = useCallback((command: PendingPlacementEdit) => run(() => verify(command)), [run, verify]);

  // On open/reopen, check exact stored identity once; no per-row or idle fetch.
  useEffect(() => {
    const stored = (() => {
      try { return readPlacementEdit({ actorId, workspaceId }, saleId); }
      catch { return null; }
    })();
    if (stored) void check(stored);
  }, [actorId, workspaceId, saleId, check]);

  const post = async (command: PendingPlacementEdit) => {
    setVerification({ kind: "checking" });
    try {
      assertPending(command);
      const receipt = await telegramAdSalesApi.editPlacementWithReceipt(request, saleId, command.placementId, command.payload);
      assertPending(command);
      await accept(command, receipt);
    } catch {
      // A timeout or rejection does not prove a failed mutation.
      await verify(command);
    }
  };
  const ensureReady = () => {
    assertSalePlacementEditReady(request, saleId);
  };

  return {
    pending, storageUnavailable, verification, ensureReady,
    async submit(edit: { placementId: string; edit: PendingPlacementEdit["payload"]["edit"] }) {
      ensureReady();
      if (busy.current) throw new Error("Placement edit verification is in progress.");
      await run(async () => {
        const command = { placementId: edit.placementId, payload: { clientCommandId: crypto.randomUUID(), edit: edit.edit } };
        persistPlacementEdit(request, saleId, command);
        await post(command);
      });
    },
    check: () => pending && (verification.kind === "accepted"
      ? run(() => accept(pending, verification.receipt))
      : check(pending)),
    retry: () => {
      if (pending && verification.kind === "missing") void run(() => post(pending));
    },
    finish: () => {
      if (!pending || (verification.kind !== "obsolete" && !(verification.kind === "accepted" && verification.refreshed))) return;
      assertPending(pending);
      clearPlacementEdit(request, saleId, pending);
      setVerification({ kind: "checking" });
    },
  };
}
