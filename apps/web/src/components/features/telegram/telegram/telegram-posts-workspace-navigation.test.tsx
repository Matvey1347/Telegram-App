import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import commonEn from "@/i18n/locales/en/telegram/posts/common";
import { I18nProvider } from "@/providers/i18n-provider";
import { TelegramPostsViewNavigation } from "./telegram-posts-workspace-navigation";

const appearance = vi.hoisted(() => ({ design: "classic" }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance }) }));

describe("publication navigation", () => {
  it.each(["classic", "v2"])("announces the navigation in English in %s design", (design) => {
    appearance.design = design;
    render(<I18nProvider initialLocale="en" preloadedCatalogs={{ "telegram/posts/common": commonEn }}>
      <TelegramPostsViewNavigation view="editor" labels={{ "ai-posting": "AI Posting", calendar: "Calendar", editor: "Editor" }} onViewChange={vi.fn()} />
    </I18nProvider>);
    expect(screen.getByRole(design === "v2" ? "navigation" : "tablist", { name: "Channel posts" })).toBeVisible();
    appearance.design = "classic";
  });
  it("shows AI Posting, Calendar and Editor as the only tabs", async () => {
    const change = vi.fn();
    render(<TelegramPostsViewNavigation
      view="ai-posting"
      labels={{ "ai-posting": "AI Posting", calendar: "Calendar", editor: "Editor" }}
      onViewChange={change}
    />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "AI Posting", "Calendar", "Editor",
    ]);
    expect(screen.getByRole("tab", { name: "AI Posting", selected: true })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Editor" }));
    expect(change).toHaveBeenCalledWith("editor");
  });

  it("offers the summary first in the new design and opens its address", () => {
    appearance.design = "v2";
    render(<TelegramPostsViewNavigation
      view="ai-posting"
      labels={{ "ai-posting": "AI Posting", calendar: "Calendar", editor: "Editor", summary: "Summary" }}
      onViewChange={vi.fn()}
    />);
    const navigation = screen.getByRole("navigation", { name: "Channel publications" });
    expect(navigation.firstElementChild).toHaveTextContent("Summary");
    expect(screen.getByRole("link", { name: "Summary" })).toHaveAttribute("href", "/telegram-posts/summary");
    appearance.design = "classic";
  });
});
