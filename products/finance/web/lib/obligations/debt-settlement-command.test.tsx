import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError, type AxiosResponse } from "axios";
import { useDebtSettlementCommand } from "./debt-settlement-command";

const intent = {
  id: "debt",
  accountId: "cash",
  amount: "300",
  settlementDate: "2026-12-06",
};

function httpError(status: number, message: string, code?: string) {
  return new AxiosError(message, undefined, undefined, undefined, {
    status,
    data: { message, code },
  } as AxiosResponse);
}

describe("debt settlement command lifecycle", () => {
  beforeEach(() => localStorage.clear());

  it("prevents duplicate same-frame submissions and scopes unresolved commands by authenticated profile", async () => {
    const { result, unmount } = renderHook(() =>
      useDebtSettlementCommand("bot", "profile-a"),
    );
    let reject!: (error: unknown) => void;
    const execute = vi.fn(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    let first!: Promise<unknown>;
    await act(async () => {
      first = result.current.submit(intent, execute);
      await expect(result.current.submit(intent, execute)).rejects.toThrow(
        "already in progress",
      );
    });
    expect(execute).toHaveBeenCalledOnce();
    await act(async () => {
      reject(new Error("connection closed"));
      await expect(first).rejects.toThrow("connection closed");
    });
    const unresolved = result.current.pending;
    unmount();
    const other = renderHook(() =>
      useDebtSettlementCommand("bot", "profile-b"),
    );
    expect(other.result.current.pending).toBeNull();
    other.unmount();
    const original = renderHook(() =>
      useDebtSettlementCommand("bot", "profile-a"),
    );
    expect(original.result.current.pending).toEqual(unresolved);
    const retry = vi.fn().mockResolvedValue({ ok: true });
    await act(async () => {
      await original.result.current.submit(null, retry);
    });
    expect(retry).toHaveBeenCalledWith(unresolved);
    expect(original.result.current.pending).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("keeps transient conflicts but retires a definitive already-settled rejection", async () => {
    const { result } = renderHook(() =>
      useDebtSettlementCommand("bot", "profile"),
    );
    const conflict = vi
      .fn()
      .mockRejectedValueOnce(
        httpError(409, "Finance debt changed concurrently"),
      )
      .mockRejectedValueOnce(
        httpError(
          409,
          "Debt is already settled",
          "FINANCE_DEBT_ALREADY_SETTLED",
        ),
      );
    await act(async () => {
      await expect(result.current.submit(intent, conflict)).rejects.toThrow();
    });
    const pending = result.current.pending;
    expect(pending).not.toBeNull();
    await act(async () => {
      await expect(result.current.submit(null, conflict)).rejects.toThrow();
    });
    expect(conflict.mock.calls[1][0]).toEqual(pending);
    expect(result.current.pending).toBeNull();
  });
});
