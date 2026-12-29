import { fireEvent, render, screen } from "@testing-library/react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppPathname } from "@/hooks/use-app-pathname";
import { AppearanceProvider, useAppearance } from "@/providers/appearance-provider";
import Link from "./link";

const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn() };

function Page() {
  const navigate = useRouter();
  return (
    <>
      <Link href="/finance?tab=a" prefetch={false}>Money</Link>
      <Link href="https://t.me/x" prefetch={false}>Telegram</Link>
      <button type="button" onClick={() => { navigate.push("/trash"); navigate.replace("/"); }}>Go</button>
      <output>{useAppPathname()} {useAppearance().appearance.design} {useAppearance().saved.design}</output>
    </>
  );
}

const open = (pathname: string) => render(
  <AppRouterContext.Provider value={router as unknown as ComponentProps<typeof AppRouterContext.Provider>["value"]}>
    <PathnameContext.Provider value={pathname}><AppearanceProvider initialAppearance={{ design: "classic", theme: "light" }}><Page /></AppearanceProvider></PathnameContext.Provider>
  </AppRouterContext.Provider>,
);

describe("navigation in the new design", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps /new on links and router calls and hides it from the page", () => {
    open("/new/ai/usage");
    expect(screen.getByRole("status")).toHaveTextContent("/ai/usage v2 classic");
    expect(document.documentElement.dataset.design).toBe("v2");
    expect(screen.getByRole("link", { name: "Money" })).toHaveAttribute("href", "/new/finance?tab=a");
    expect(screen.getByRole("link", { name: "Telegram" })).toHaveAttribute("href", "https://t.me/x");
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(router.push).toHaveBeenCalledWith("/new/trash", undefined);
    expect(router.replace).toHaveBeenCalledWith("/new", undefined);
  });

  it("changes nothing on plain addresses of a member who chose the old design", () => {
    open("/ai/usage");
    expect(screen.getByRole("status")).toHaveTextContent("/ai/usage classic classic");
    expect(document.documentElement).not.toHaveAttribute("data-design");
    expect(screen.getByRole("link", { name: "Money" })).toHaveAttribute("href", "/finance?tab=a");
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(router.push).toHaveBeenCalledWith("/trash");
  });
});
