"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { isAxiosError } from "axios";
import type { QueryClient } from "@tanstack/react-query";
import type { TelegramAdSalePlacementDraftScheduleOperation } from "@telegram-system/shared";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { telegramAdSalesApi } from "@/lib/api";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import {
  invalidateTelegramAdSalesDerivedQueries,
  telegramAdSalesKeys,
} from "@/lib/features/growth/telegram-ad-sales-query";
import {
  assertDraftScheduleContent,
  compareAndStoreDraftSchedule,
  parsePlacementDraftSchedule,
  placementDraftScheduleSnapshot,
  readPlacementDraftSchedule,
  subscribePlacementDraftSchedule,
  type PlacementDraftScheduleInput,
  type PlacementDraftSchedulePointer,
} from "./ad-sales-placement-draft-schedule-command";
import { assertSalePlacementEditReady } from "./ad-sales-placement-edit-command";
import {
  readScopedAdSale,
  reconcileScopedAdSale,
} from "./use-scoped-ad-sale-detail";

const STATUS_DELAY_MS = 2500;
const MAX_AUTOMATIC_READS = 24;
const notFound = (error: unknown) =>
  isAxiosError(error) && error.response?.status === 404;

type ScheduleState =
  | { kind: "checking" | "unknown" | "missing" | "obsolete" | "disabled" }
  | {
      kind: "operation";
      receipt: TelegramAdSalePlacementDraftScheduleOperation;
      refreshed: boolean;
      issue?: "read" | "check" | "refresh";
    };

export function draftScheduleIsActive(
  receipt?: TelegramAdSalePlacementDraftScheduleOperation,
) {
  return receipt?.status === "DRAFT" || receipt?.status === "SCHEDULE";
}
function isTerminal(receipt: TelegramAdSalePlacementDraftScheduleOperation) {
  return receipt.status === "SCHEDULED" || receipt.status === "FAILED";
}
function sameInstant(first: string, second: string) {
  return (
    Number.isFinite(Date.parse(first)) &&
    Date.parse(first) === Date.parse(second)
  );
}

function assertReceipt(
  receipt: TelegramAdSalePlacementDraftScheduleOperation,
  saleId: string,
  pending: PlacementDraftSchedulePointer,
) {
  const { payload } = pending;
  if (
    !receipt.id ||
    receipt.saleId !== saleId ||
    receipt.placementId !== pending.placementId ||
    receipt.clientCommandId !== payload.clientCommandId ||
    receipt.channelId !== payload.expectedChannelId ||
    !sameInstant(receipt.bookedAt, payload.expectedBookedAt) ||
    !sameInstant(receipt.expectedUpdatedAt, payload.expectedUpdatedAt) ||
    !["DRAFT", "SCHEDULE", "SCHEDULED", "VERIFY", "FAILED"].includes(
      receipt.status,
    ) ||
    (receipt.status === "SCHEDULED" &&
      (!receipt.managedPostId ||
        !receipt.resultPlacementUpdatedAt ||
        !Number.isFinite(Date.parse(receipt.resultPlacementUpdatedAt))))
  ) {
    throw new Error(
      "The operation receipt did not match the placement draft command.",
    );
  }
}

export function useAdSalesPlacementDraftSchedule(
  scope: ApiRequestScope,
  saleId: string,
  client: QueryClient,
) {
  const { actorId, workspaceId } = scope;
  const visible = useDocumentVisibility();
  const raw = useSyncExternalStore(
    subscribePlacementDraftSchedule,
    () => placementDraftScheduleSnapshot(scope, saleId),
    () => undefined,
  );
  let pending: PlacementDraftSchedulePointer | null = null;
  let storageUnavailable = false;
  try {
    pending = parsePlacementDraftSchedule(raw);
  } catch {
    storageUnavailable = true;
  }
  const [state, setState] = useState<ScheduleState>({ kind: "checking" });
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
    (command: PlacementDraftSchedulePointer) => {
      const request = { actorId, workspaceId };
      assertActiveRequestScope(request);
      if (readLifetime.current?.signal.aborted)
        throw new Error("The draft and schedule dialog closed.");
      if (
        JSON.stringify(readPlacementDraftSchedule(request, saleId)) !==
        JSON.stringify(command)
      )
        throw new Error("The pending placement draft command changed.");
    },
    [actorId, workspaceId, saleId],
  );

  const readReceipt = useCallback(
    async (command: PlacementDraftSchedulePointer) => {
      assertCurrent(command);
      const signal = readLifetime.current?.signal;
      const receipt = await telegramAdSalesApi.getPlacementDraftSchedule(
        { actorId, workspaceId },
        saleId,
        command.placementId,
        command.payload.clientCommandId,
        signal,
      );
      if (signal?.aborted)
        throw new Error("The exact operation read was cancelled.");
      assertCurrent(command);
      assertReceipt(receipt, saleId, command);
      return receipt;
    },
    [actorId, workspaceId, saleId, assertCurrent],
  );

  const readSale = useCallback(
    async (command: PlacementDraftSchedulePointer) => {
      assertCurrent(command);
      await client.cancelQueries({
        queryKey: telegramAdSalesKeys.detail(saleId),
      });
      assertCurrent(command);
      const sale = await readScopedAdSale({ actorId, workspaceId }, saleId);
      assertCurrent(command);
      return sale;
    },
    [actorId, workspaceId, saleId, assertCurrent, client],
  );

  const accept = useCallback(
    async (
      command: PlacementDraftSchedulePointer,
      receipt: TelegramAdSalePlacementDraftScheduleOperation,
    ) => {
      assertReceipt(receipt, saleId, command);
      assertCurrent(command);
      const request = { actorId, workspaceId };
      if (!command.admitted) {
        // Only a valid receipt removes content. The exact identity stays until
        // terminal status and fresh version are acknowledged by the operator.
        const {
          clientCommandId,
          expectedUpdatedAt,
          expectedBookedAt,
          expectedChannelId,
        } = command.payload;
        const admitted: PlacementDraftSchedulePointer = {
          placementId: command.placementId,
          payload: {
            clientCommandId,
            expectedUpdatedAt,
            expectedBookedAt,
            expectedChannelId,
          },
          admitted: true,
        };
        compareAndStoreDraftSchedule(request, saleId, command, admitted);
        command = admitted;
      }
      setState({ kind: "operation", receipt, refreshed: false });
      if (!isTerminal(receipt)) return;
      try {
        const sale = await readSale(command);
        const placement = sale.placements.find(
          ({ id }) => id === command.placementId,
        );
        const minimumVersion =
          receipt.resultPlacementUpdatedAt ??
          receipt.attachedPlacementUpdatedAt ??
          receipt.expectedUpdatedAt;
        if (
          !placement ||
          !Number.isFinite(Date.parse(placement.updatedAt)) ||
          Date.parse(placement.updatedAt) < Date.parse(minimumVersion)
        )
          throw new Error("The latest placement version is unavailable.");
        reconcileScopedAdSale(client, request, sale);
        await invalidateTelegramAdSalesDerivedQueries(client, {
          availability: true,
          managedPosts: true,
          channelSummaries: true,
          publicationCalendar: true,
          channelIds: [receipt.channelId],
        });
        assertCurrent(command);
        setState({ kind: "operation", receipt, refreshed: true });
      } catch {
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
      command: PlacementDraftSchedulePointer,
      previous?: TelegramAdSalePlacementDraftScheduleOperation,
    ) => {
      try {
        await accept(command, await readReceipt(command));
        return;
      } catch (error) {
        if (!notFound(error) || command.admitted) {
          setState(
            previous
              ? {
                  kind: "operation",
                  receipt: previous,
                  refreshed: false,
                  issue: "read",
                }
              : { kind: "unknown" },
          );
          return;
        }
      }

      try {
        const sale = await readSale(command);
        const placement = sale.placements.find(
          ({ id }) => id === command.placementId,
        );
        const liveVersion = placement && Date.parse(placement.updatedAt);
        const expectedVersion = Date.parse(command.payload.expectedUpdatedAt);
        if (
          placement &&
          liveVersion === expectedVersion &&
          placement.telegramChannelId === command.payload.expectedChannelId &&
          sameInstant(placement.scheduledAt, command.payload.expectedBookedAt)
        ) {
          setState({ kind: "missing" });
          return;
        }
        if (liveVersion && liveVersion > expectedVersion) {
          try {
            // A receipt could have landed between the first 404 and the newer
            // authoritative deal read. Check the same identity once more.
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
        // An inaccessible deal, missing placement, or failed read proves nothing.
      }
      setState({ kind: "unknown" });
    },
    [
      accept,
      readReceipt,
      readSale,
      assertCurrent,
      actorId,
      workspaceId,
      client,
    ],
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
    if (!visible || automaticReads.current !== 0) return;
    let stored: PlacementDraftSchedulePointer | null;
    try {
      stored = readPlacementDraftSchedule({ actorId, workspaceId }, saleId);
    } catch {
      return;
    }
    if (!stored || state.kind !== "checking") return;
    void run(() => lookup(stored));
  }, [actorId, workspaceId, saleId, lookup, run, state.kind, visible]);

  const receipt = state.kind === "operation" ? state.receipt : undefined;
  const issue = state.kind === "operation" ? state.issue : undefined;
  useEffect(() => {
    if (
      !visible ||
      running ||
      issue ||
      !raw ||
      !draftScheduleIsActive(receipt) ||
      automaticReads.current >= MAX_AUTOMATIC_READS
    )
      return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "hidden") return;
      try {
        const command = parsePlacementDraftSchedule(raw);
        if (!command) return;
        automaticReads.current += 1;
        void run(() => lookup(command, receipt));
      } catch {
        // Storage errors surface through the subscription and block writes.
      }
    }, STATUS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [visible, running, issue, raw, receipt, lookup, run]);

  const post = async (command: PlacementDraftSchedulePointer) => {
    if (command.admitted) return;
    setState({ kind: "checking" });
    try {
      assertCurrent(command);
      const receipt = await telegramAdSalesApi.admitPlacementDraftSchedule(
        scope,
        saleId,
        command.placementId,
        command.payload,
      );
      await accept(command, receipt);
    } catch {
      await lookup(command);
    }
  };
  const enabled = async () => {
    assertActiveRequestScope(scope);
    const settings = await telegramAdSalesApi.getWorkspaceSettings(scope);
    assertActiveRequestScope(scope);
    return settings.placementDraftScheduleEnabled === true;
  };
  const canRetry = Boolean(
    pending &&
    !pending.admitted &&
    (state.kind === "missing" || state.kind === "disabled"),
  );
  return {
    pending,
    storageUnavailable,
    state,
    running,
    async submitIfEnabled(candidate: PlacementDraftScheduleInput) {
      assertSalePlacementEditReady(scope, saleId);
      const allowed = await enabled();
      assertSalePlacementEditReady(scope, saleId);
      if (!allowed) return false;
      assertDraftScheduleContent(candidate.input);
      automaticReads.current = 0;
      const command: PlacementDraftSchedulePointer = {
        placementId: candidate.placementId,
        payload: { clientCommandId: crypto.randomUUID(), ...candidate.input },
        admitted: false,
      };
      compareAndStoreDraftSchedule(scope, saleId, null, command);
      await run(() => post(command));
      return true;
    },
    canRetry,
    retry() {
      if (!pending || !canRetry) return;
      void run(async () => {
        try {
          assertCurrent(pending);
          if (!(await enabled())) {
            setState({ kind: "disabled" });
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
          try {
            await accept(pending, receipt);
          } catch {
            setState({
              kind: "operation",
              receipt,
              refreshed: false,
              issue: "refresh",
            });
          }
        } else {
          await lookup(pending, receipt);
        }
      });
    },
    check() {
      if (!pending || receipt?.status !== "VERIFY") return;
      void run(async () => {
        try {
          assertCurrent(pending);
          const checked = await telegramAdSalesApi.checkPlacementDraftSchedule(
            scope,
            saleId,
            pending.placementId,
            pending.payload.clientCommandId,
          );
          await accept(pending, checked);
        } catch {
          setState({
            kind: "operation",
            receipt,
            refreshed: false,
            issue: "check",
          });
        }
      });
    },
    finish() {
      if (
        !pending ||
        (state.kind !== "obsolete" &&
          !(state.kind === "operation" && state.refreshed))
      )
        return;
      assertCurrent(pending);
      compareAndStoreDraftSchedule(scope, saleId, pending, null);
      setState({ kind: "checking" });
    },
  };
}
