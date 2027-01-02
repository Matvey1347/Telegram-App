import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdsSectionTabs } from "@/components/features/growth/ad-campaigns/ads-section-tabs";
import { SectionTabs } from "./section-tabs";
import { TelegramPostsViewNavigation } from "@/components/features/telegram/telegram/telegram-posts-workspace-navigation";

const mocks = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-campaigns", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: mocks.design, theme: "light" } }) }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }), useOptionalI18n: () => ({ t: (key: string) => key }) }));

const v2Tabs = () => document.querySelector("[data-v2-section-tabs]");

describe("section tabs", () => {
  beforeEach(() => { mocks.design = "v2"; });

  it("keeps promo out of the v2 advertising tabs", () => {
    const addresses = () => screen.getAllByRole(mocks.design === "v2" ? "link" : "tab").map((tab) => tab.getAttribute("href"));
    const { unmount } = render(<AdsSectionTabs value="own-promotion" />);
    expect(v2Tabs()).not.toBeNull();
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent("ads.section_mutual");
    const inV2 = addresses();
    unmount();
    mocks.design = "classic";
    render(<AdsSectionTabs value="own-promotion" />);
    expect(v2Tabs()).toBeNull();
    expect(inV2).toHaveLength(3);
    expect(inV2).not.toContain("/ad-campaigns?section=promo");
    expect(addresses()).toHaveLength(4);
  });

  it("switches a tab that has no address of its own", () => {
    const change = vi.fn();
    render(<TelegramPostsViewNavigation view="calendar" onViewChange={change} labels={{ "ai-posting": "AI", calendar: "Calendar", editor: "Editor" }} />);
    expect(screen.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Editor" }));
    expect(change).toHaveBeenCalledWith("editor");
  });

  it("keeps the main button of the page at the end of the tabs row, outside the scrolling tabs", () => {
    const tabs = [{ id: "a", label: "Channels", active: true }, { id: "b", label: "Networks", active: false }];
    const { rerender } = render(<SectionTabs label="Resources" tabs={tabs} action={<button type="button">Add</button>} />);
    const add = screen.getByRole("button", { name: "Add" });
    expect(add.closest("[data-v2-section-tabs]")).toHaveAttribute("data-action");
    expect(add.closest("nav")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Resources" }).nextElementSibling).toContainElement(add);
    // The tabs give way and scroll, so the button never drops to a line of its own.
    const css = readFileSync(resolve(__dirname, "section-tabs.module.css"), "utf8");
    expect(css).toMatch(/\.wrap\[data-action\] \.row \{ flex-basis: 0; \}/);
    expect(css).toMatch(/\.action \{[^}]*flex: none;/);
    rerender(<SectionTabs label="Resources" tabs={tabs} />);
    expect(v2Tabs()).not.toHaveAttribute("data-action");
  });

  it("draws the baseline on the content-width tab group inside the scrolling navigation", () => {
    render(<SectionTabs label="Resources" tabs={[{ id: "channels", label: "Channels", active: true }]} />);
    const navigation = screen.getByRole("navigation", { name: "Resources" });
    const currentTab = screen.getByRole("button", { current: "page" });
    expect(currentTab.parentElement).not.toBe(navigation);
    expect(currentTab.parentElement?.parentElement).toBe(navigation);
    const css = readFileSync(resolve(__dirname, "section-tabs.module.css"), "utf8");
    expect(css).toMatch(/\.track \{[^}]*width: max-content;[^}]*box-shadow: inset 0 -1px var\(--nx-line\);/);
    expect(css).not.toMatch(/\.row \{[^}]*box-shadow:/);
  });

  it("keeps channel tab spacing and padding on the tabs rather than the baseline", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync(resolve(__dirname, "../../features/telegram/telegram/v2/channels-v2.module.css"), "utf8");
    document.head.appendChild(style);
    try {
      render(<div className="page"><SectionTabs label="Channels" tabs={[{ id: "channels", label: "Channels", active: true }, { id: "networks", label: "Networks", active: false }]} /></div>);
      const tab = screen.getByRole("button", { name: "Channels" });
      const track = tab.parentElement!;
      expect(getComputedStyle(track).gap).toBe("4px");
      expect(getComputedStyle(track).paddingInline).not.toBe("12px");
      expect(getComputedStyle(tab).paddingInline).toBe("12px");
    } finally {
      style.remove();
    }
  });

  it("brings the current tab back into view when the loaded font makes the tabs wider", () => {
    let grow = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { grow = callback; }
      observe() {}
      disconnect = disconnect;
    });
    let offset = 100;
    const size = (name: string, get: (this: HTMLElement) => number) => vi.spyOn(HTMLElement.prototype, name as "offsetLeft", "get").mockImplementation(get as () => number);
    const spies = [size("offsetLeft", () => offset), size("offsetWidth", () => 40)];
    try {
      const { unmount } = render(<SectionTabs label="Panel" tabs={[{ id: "a", label: "First", active: false }, { id: "b", label: "Last", active: true }]} />);
      const row = screen.getByRole("navigation", { name: "Panel" });
      expect(row.scrollLeft).toBe(120);
      offset = 300;
      grow();
      expect(row.scrollLeft).toBe(320);
      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
      vi.unstubAllGlobals();
    }
  });
});
