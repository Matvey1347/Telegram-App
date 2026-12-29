"use client";

import { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { consumerFinanceRequestId } from "@consumer-finance/web/lib/assets/consumer-finance-assets";

export type DebtSettlementIntent = {
  id: string;
  /** Account the money moves through; absent for an offset. */
  accountId?: string;
  /** Settle against an opposite debt instead of an account. */
  offset?: {
    counterDebtId: string;
    debtVersion: number;
    counterDebtVersion: number;
  };
  amount: string;
  settlementDate: string;
};

export type DebtSettlementCommand = DebtSettlementIntent & {
  clientCommandId: string;
};

function storagePrefix(botId: string, profileId: string) {
  return `finance:pending-debt-settlement:${encodeURIComponent(botId)}:${encodeURIComponent(profileId)}:`;
}

function readPending(prefix: string): DebtSettlementCommand | null {
  try {
    // Separate keys avoid overwriting a command submitted in another tab.
    const keys = Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix))
      .sort();
    for (const key of keys) {
      const value = JSON.parse(
        localStorage.getItem(key) ?? "null",
      ) as DebtSettlementCommand | null;
      if (
        value &&
        [
          value.id,
          value.accountId ?? value.offset?.counterDebtId,
          value.amount,
          value.settlementDate,
          value.clientCommandId,
        ].every((part) => typeof part === "string" && part.length > 0) &&
        key === prefix + value.clientCommandId
      )
        return value;
    }
  } catch {
    // Storage may be unavailable in embedded/private browsers.
  }
  return null;
}

// Explicit validation rejections permit correcting the request. Transport
// errors, failed reconciliation, auth expiry and conflicts preserve it.
export function isSettledDebtRejection(error: unknown) {
  return (
    isAxiosError<{ code?: unknown }>(error) &&
    error.response?.status === 409 &&
    ["FINANCE_DEBT_ALREADY_SETTLED", "FINANCE_DEBT_CHANGED"].includes(
      String(error.response.data?.code),
    )
  );
}

function definitivelyRejected(error: unknown) {
  return (
    isSettledDebtRejection(error) ||
    (isAxiosError(error) &&
      [400, 404, 422].includes(error.response?.status ?? 0))
  );
}

/**
 * A submitted command, not an editable form draft. Immutable input is retained
 * per authenticated profile through close, reload and browser restart, then
 * removed on confirmation or definitive validation rejection. Never replace
 * another tab's unresolved command.
 */
export function useDebtSettlementCommand(botId: string, profileId: string) {
  const prefix = storagePrefix(botId, profileId);
  const [session, setSession] = useState(() => ({
    prefix,
    command: readPending(prefix),
  }));
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pending =
    session.prefix === prefix ? session.command : readPending(prefix);

  useEffect(() => {
    const refresh = () => {
      if (!lock.current) setSession({ prefix, command: readPending(prefix) });
    };
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(prefix)) refresh();
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [prefix]);

  async function submit<T>(
    intent: DebtSettlementIntent | null,
    execute: (command: DebtSettlementCommand) => Promise<T>,
  ): Promise<T> {
    if (lock.current) throw new Error("Debt settlement already in progress");
    const existing = readPending(prefix);
    if (existing && intent) {
      setSession({ prefix, command: existing });
      throw new Error("Resolve the existing debt settlement first");
    }
    // A retry must target the command actually shown, even if another tab
    // changes the list. It is always safe to replay an already retired ID.
    const command = intent
      ? {
          ...intent,
          clientCommandId: consumerFinanceRequestId("debt-settlement"),
        }
      : pending;
    if (!command) throw new Error("No pending debt settlement");

    const key = prefix + command.clientCommandId;
    // Persist before sending. If the browser cannot retain this command, do
    // not start a monetary operation that could be lost on restart.
    localStorage.setItem(key, JSON.stringify(command));
    setSession({ prefix, command });
    lock.current = true;
    setBusy(true);
    try {
      const result = await execute(command);
      localStorage.removeItem(key);
      return result;
    } catch (error) {
      if (definitivelyRejected(error)) localStorage.removeItem(key);
      throw error;
    } finally {
      lock.current = false;
      setBusy(false);
      setSession({ prefix, command: readPending(prefix) });
    }
  }

  return { pending, busy, submit };
}
