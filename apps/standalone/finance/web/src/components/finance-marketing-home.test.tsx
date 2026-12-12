import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FinanceMarketingHome } from "./finance-marketing-home";

vi.mock("@consumer-finance/web/lib/api/consumer-finance-auth-api", () => ({
  consumerFinanceAuthApi: { session: vi.fn() },
}));

describe("FinanceMarketingHome", () => {
  it("redirects a signed-in browser without a hint to /app and writes the hint", async () => {
    const { consumerFinanceAuthApi } = await import("@consumer-finance/web/lib/api/consumer-finance-auth-api");
    vi.mocked(consumerFinanceAuthApi.session).mockResolvedValue({ authenticated: true } as never);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ financeBotId: "bot-x" }) })));
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, replace });
    render(<FinanceMarketingHome initialLocale="en" initialTheme="light" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/app"));
    expect(document.cookie).toContain("groshly-session-hint=1");
    vi.unstubAllGlobals();
  });

  it("keeps the landing when the session check fails", async () => {
    const { consumerFinanceAuthApi } = await import("@consumer-finance/web/lib/api/consumer-finance-auth-api");
    vi.mocked(consumerFinanceAuthApi.session).mockRejectedValue(new Error("down"));
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ financeBotId: "bot-x" }) })));
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, replace });
    render(<FinanceMarketingHome initialLocale="en" initialTheme="light" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("renders marketing content and login link immediately without waiting for the session check", () => {
    const fetch = vi.fn(() => new Promise<Response>(() => undefined));
    vi.stubGlobal("fetch", fetch);
    render(<FinanceMarketingHome initialLocale="en" initialTheme="dark" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Know where your money goes.");
    expect(screen.getAllByRole("link", { name: /Sign in or sign up/ })[0]).toHaveAttribute("href", "/login");
    expect(document.querySelector(".groshly-landing")).toHaveAttribute("data-theme", "dark");
    vi.unstubAllGlobals();
  });

  it("changes language and theme within the same page", () => {
    render(<FinanceMarketingHome initialLocale="uk" initialTheme="light" />);
    fireEvent.click(screen.getByRole("button", { name: /English/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Know where your money goes.");
    fireEvent.click(screen.getByRole("button", { name: "Dark theme" }));
    expect(document.querySelector(".groshly-landing")).toHaveAttribute("data-theme", "dark");
  });
});
