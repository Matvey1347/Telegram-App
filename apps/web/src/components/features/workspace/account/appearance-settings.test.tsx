import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SystemBrandLogo } from "@/components/layout/system-brand-logo";
import accountEn from "@/i18n/locales/en/account";
import { SYSTEM_BRAND } from "@/lib/app-brand";
import { type Appearance, APPEARANCE_COOKIE } from "@/lib/appearance";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { AppearanceSettings } from "./appearance-settings";

vi.mock("@/lib/api", () => ({ accountApi: { updateAppearance: vi.fn(async (appearance: string) => ({ appearance })) } }));

const root = document.documentElement;
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const show = (initial?: Appearance) =>
  render(
    <AppearanceProvider initialAppearance={initial}>
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider initialLocale="en" preloadedCatalogs={{ account: accountEn }}>
          <div data-testid="logo"><SystemBrandLogo /></div>
          <AppearanceSettings />
        </I18nProvider>
      </QueryClientProvider>
    </AppearanceProvider>,
  );
const logo = () => screen.getByTestId("logo").querySelector("img")?.getAttribute("src");

describe("AppearanceSettings", () => {
  beforeEach(() => {
    document.cookie = `${APPEARANCE_COOKIE}=; Path=/; Max-Age=0`;
  });

  it("starts on the new design, which comes first", () => {
    show();
    expect(screen.getAllByRole("button")[0]).toHaveTextContent("New design");
    expect(screen.getByRole("button", { name: /New design/ })).toHaveAttribute("aria-pressed", "true");
    expect(root.dataset).toMatchObject({ design: "v2", theme: "light" });
  });

  it("leaves the page untouched for a member who chose the old design", () => {
    show({ design: "classic", theme: "light" });
    expect(screen.getByRole("button", { name: /Old design/ })).toHaveAttribute("aria-pressed", "true");
    expect(root.hasAttribute("data-design")).toBe(false);
    expect(logo()).toBe(SYSTEM_BRAND.developmentLogo);
    expect(screen.queryByRole("group", { name: "New design theme" })).not.toBeInTheDocument();
  });

  it("switches to the new design with its logo, remembers it, and switches back", async () => {
    const view = show({ design: "classic", theme: "light" });
    await click(/New design/);
    expect(root.dataset).toMatchObject({ design: "v2", theme: "light" });
    expect(logo()).toBe(SYSTEM_BRAND.v2Mark);
    await click("Dark");
    expect(root.dataset.theme).toBe("dark");
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=v2.dark`);

    await click(/Old design/);
    expect(root.hasAttribute("data-design")).toBe(false);
    expect(logo()).toBe(SYSTEM_BRAND.developmentLogo);
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=classic.dark`);

    await click(/New design/);
    view.unmount();
    expect(root.hasAttribute("data-design")).toBe(false);
  });
});
