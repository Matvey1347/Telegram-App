import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { SystemBrandLogo } from "@/components/layout/system-brand-logo";
import accountEn from "@/i18n/locales/en/account";
import { SYSTEM_BRAND } from "@/lib/app-brand";
import { APPEARANCE_COOKIE } from "@/lib/appearance";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { AppearanceSettings } from "./appearance-settings";

const root = document.documentElement;
const show = () =>
  render(
    <AppearanceProvider>
      <I18nProvider initialLocale="en" preloadedCatalogs={{ account: accountEn }}>
        <div data-testid="logo"><SystemBrandLogo /></div>
        <AppearanceSettings />
      </I18nProvider>
    </AppearanceProvider>,
  );
const logo = () => screen.getByTestId("logo").querySelector("img")?.getAttribute("src");

describe("AppearanceSettings", () => {
  beforeEach(() => {
    document.cookie = `${APPEARANCE_COOKIE}=; Path=/; Max-Age=0`;
  });

  it("starts on the current design and leaves the page untouched", () => {
    show();
    expect(screen.getByRole("button", { name: /Current design/ })).toHaveAttribute("aria-pressed", "true");
    expect(root.hasAttribute("data-design")).toBe(false);
    expect(logo()).toBe(SYSTEM_BRAND.developmentLogo);
    expect(screen.queryByRole("group", { name: "New design theme" })).not.toBeInTheDocument();
  });

  it("switches to the new design with its logo, remembers it, and switches back", () => {
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: /New design/ }));
    expect(root.dataset).toMatchObject({ design: "v2", theme: "light" });
    expect(logo()).toBe(SYSTEM_BRAND.v2Mark);
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(root.dataset.theme).toBe("dark");
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=v2.dark`);

    fireEvent.click(screen.getByRole("button", { name: /Current design/ }));
    expect(root.hasAttribute("data-design")).toBe(false);
    expect(logo()).toBe(SYSTEM_BRAND.developmentLogo);
    expect(document.cookie).toContain(`${APPEARANCE_COOKIE}=classic.dark`);

    fireEvent.click(screen.getByRole("button", { name: /New design/ }));
    view.unmount();
    expect(root.hasAttribute("data-design")).toBe(false);
  });
});
