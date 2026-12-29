import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { WORKSPACE_ROLE_PRESETS } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDealListAccess } from "./use-deal-access";

const auth = vi.hoisted(() => ({ access: undefined as { isOwner: boolean; permissionKeys: readonly string[] } | undefined }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: auth.access } }) }));
const select = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ workspaceMembersApi: { select } }));

const read = () => renderHook(() => useDealListAccess(), {
  wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
}).result;
const preset = (id: string) => ({ isOwner: false, permissionKeys: WORKSPACE_ROLE_PRESETS.find((item) => item.id === id)!.permissionKeys });

describe("useDealListAccess", () => {
  beforeEach(() => { select.mockReset().mockResolvedValue([{ id: "me", isCurrentUser: true }]); });

  it("gives the investor nothing to change, also while the rights load", () => {
    for (const access of [preset("investor"), undefined]) {
      auth.access = access;
      const can = read().current;
      expect({ create: can.create, pay: can.pay, sale: can.forSale({ assignedMemberId: "me" }) })
        .toEqual({ create: false, pay: false, sale: { edit: false, pay: false, remove: false } });
    }
    expect(select).not.toHaveBeenCalled();
  });

  it("lets the seller sell and delete only their own deals", async () => {
    auth.access = preset("seller");
    const result = read();
    expect(result.current.create).toBe(true);
    await waitFor(() => expect(result.current.forSale({ assignedMemberId: "me" }).remove).toBe(true));
    expect(result.current.forSale({ assignedMemberId: "other" }).remove).toBe(false);
  });

  it("gives the owner everything", () => {
    auth.access = { isOwner: true, permissionKeys: [] };
    const can = read().current;
    expect([can.create, can.pay, can.forSale({ assignedMemberId: null }).remove]).toEqual([true, true, true]);
  });
});
