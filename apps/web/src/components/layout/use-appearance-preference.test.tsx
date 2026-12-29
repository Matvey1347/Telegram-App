import type { AccountShell } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountApi } from "@/lib/api";
import { type Appearance, APPEARANCE_COOKIE, DESIGN_OVERRIDE_COOKIE } from "@/lib/appearance";
import { accountKeys } from "@/lib/query-keys";
import { AppearanceProvider, useAppearance } from "@/providers/appearance-provider";
import { useAccountAppearanceSync, useAppearancePreference } from "./use-appearance-preference";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));
vi.mock("@/lib/api", () => ({ accountApi: { updateAppearance: vi.fn() } }));
const CLASSIC: Appearance = { design: "classic", theme: "light" };
const save = vi.mocked(accountApi.updateAppearance);

function mount(saved: "v2.dark" | null, updatedAt = Date.now(), initial?: Appearance) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(accountKeys.shell(), { appearance: saved }, { updatedAt });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: PropsWithChildren) => (
    <AppearanceProvider initialAppearance={initial}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </AppearanceProvider>
  );
  const view = renderHook(
    ({ account }) => {
      useAccountAppearanceSync({ appearance: account } as AccountShell);
      return { ...useAppearance(), ...useAppearancePreference() };
    },
    { wrapper, initialProps: { account: saved } as { account: "v2.dark" | null } },
  );
  return { ...view, invalidate, stored: () => client.getQueryData<{ appearance: string | null }>(accountKeys.shell())?.appearance };
}

describe("appearance saved in the account", () => {
  beforeEach(() => {
    document.cookie = `${APPEARANCE_COOKIE}=; Path=/; Max-Age=0`;
    document.cookie = `${DESIGN_OVERRIDE_COOKIE}=; Path=/; Max-Age=0`;
    save.mockReset();
    pathname.current = "/";
  });

  it("on /new/... saves the theme and leaves the design of plain addresses alone", async () => {
    pathname.current = "/new/account";
    save.mockImplementation(async (appearance) => ({ appearance }));
    const view = mount(null, undefined, CLASSIC);
    expect(view.result.current.appearance).toEqual({ design: "v2", theme: "light" });
    act(() => view.result.current.choose({ design: "v2", theme: "dark" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("classic.dark"));
    expect(view.result.current.appearance).toEqual({ design: "v2", theme: "dark" });
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=classic.dark`);
  });

  it("applies the account choice on a browser that never made one", () => {
    const view = mount("v2.dark");
    expect(view.result.current.appearance).toEqual({ design: "v2", theme: "dark" });
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=v2.dark`);
  });

  it("keeps the design opened by /old over the account choice until a new choice is made", async () => {
    save.mockImplementation(async (appearance) => ({ appearance }));
    document.cookie = `${DESIGN_OVERRIDE_COOKIE}=classic; Path=/`;
    const view = mount("v2.dark");
    expect(view.result.current.appearance).toEqual({ design: "classic", theme: "dark" });
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=v2.dark`);
    expect(document.cookie).toContain(`${DESIGN_OVERRIDE_COOKIE}=classic`);
    act(() => view.result.current.choose({ design: "v2", theme: "dark" }));
    await waitFor(() => expect(view.result.current.appearance.design).toBe("v2"));
    expect(document.cookie).not.toContain(DESIGN_OVERRIDE_COOKIE);
  });

  it("shows the new design to an account without a choice", () => {
    const view = mount(null);
    expect(view.result.current.appearance).toEqual({ design: "v2", theme: "light" });
    expect(document.cookie).not.toContain(APPEARANCE_COOKIE);
  });

  it("re-reads only a shell kept from an earlier page load, which may miss another device's choice", () => {
    expect(mount(null).invalidate).not.toHaveBeenCalled();
    expect(mount(null, 1).invalidate).toHaveBeenCalledWith({ queryKey: accountKeys.shell() }, { cancelRefetch: false });
  });

  it("saves a new choice and keeps it over the previously loaded one", async () => {
    save.mockResolvedValue({ appearance: "classic.dark" });
    const view = mount("v2.dark");
    act(() => view.result.current.choose({ design: "classic", theme: "dark" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("classic.dark"));
    // The other design mounts its own shell, which syncs from the cache again.
    view.rerender({ account: view.stored() as "v2.dark" });
    expect(view.result.current.appearance.design).toBe("classic");
    expect(view.stored()).toBe("classic.dark");
  });

  it("rolls the choice back when saving fails", async () => {
    save.mockRejectedValue(new Error("offline"));
    const view = mount(null, undefined, CLASSIC);
    act(() => view.result.current.choose({ design: "v2", theme: "light" }));
    await waitFor(() => expect(view.result.current.appearance.design).toBe("classic"));
    expect(save).toHaveBeenCalledWith("v2.light");
    expect(view.stored()).toBeNull();
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=classic.light`);
  });

  it("ignores an early failure when a later choice of the same value is saved", async () => {
    save.mockRejectedValueOnce(new Error("offline"));
    save.mockImplementation(async (appearance) => ({ appearance }));
    const view = mount(null);
    await act(async () => {
      view.result.current.choose({ design: "v2", theme: "dark" });
      view.result.current.choose({ design: "v2", theme: "light" });
      view.result.current.choose({ design: "v2", theme: "dark" });
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(view.result.current.appearance).toEqual({ design: "v2", theme: "dark" });
    expect(view.stored()).toBe("v2.dark");
  });

  it("returns to what the server confirmed when several saves fail in a row", async () => {
    save.mockRejectedValue(new Error("offline"));
    const view = mount(null, undefined, CLASSIC);
    await act(async () => {
      view.result.current.choose({ design: "v2", theme: "dark" });
    });
    await waitFor(() => expect(view.result.current.appearance.design).toBe("classic"));
    await act(async () => {
      view.result.current.choose({ design: "v2", theme: "dark" });
      view.result.current.choose({ design: "v2", theme: "system" });
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(view.result.current.appearance.design).toBe("classic"));
    expect(view.stored()).toBeNull();
  });

  it("restores the saved choice after a re-read during the save returned the old one", async () => {
    let finish = () => {};
    save.mockImplementation((appearance) => new Promise((resolve) => (finish = () => resolve({ appearance }))));
    const view = mount("v2.dark");
    await act(async () => view.result.current.choose({ design: "classic", theme: "dark" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    // A profile save elsewhere re-reads the shell before the server has the new choice.
    view.rerender({ account: view.stored() as "v2.dark" });
    view.rerender({ account: "v2.dark" });
    expect(view.result.current.appearance.design).toBe("v2");
    await act(async () => finish());
    await waitFor(() => expect(view.result.current.appearance.design).toBe("classic"));
    expect(view.stored()).toBe("classic.dark");
  });
});
