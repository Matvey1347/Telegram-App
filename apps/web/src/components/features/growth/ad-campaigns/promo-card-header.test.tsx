import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ruAdSales from "@/i18n/locales/ru/ad-sales/common";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { Promo } from "@/lib/api";
import { PromoCard } from "./promo-card";
import { PromosSection } from "./ads-workspace-promos";
import { PromoLibraryTabs } from "./promo-library-tabs";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));

const look = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: look.design, theme: "light" } }),
}));

const longTitle =
  "Очень длинное название креатива для новостных каналов, которое не помещается в одну строку";
const promo = {
  id: "promo-1",
  title: "Крео 1",
  previewText: "Текст креатива",
  status: "active",
  iconPresentation: { type: "unicode", value: "✨" },
  telegramChannel: {
    id: "channel-1",
    title: "Новости Варшавы",
    photoUrl: "https://cdn.test/channel.jpg",
  },
  createdByUser: { id: "user-1", name: "Матвей" },
} as unknown as Promo;
const zone = () =>
  document.querySelector(".telegram-preview-wallpaper") as HTMLElement;
const ru = (node: React.ReactNode) =>
  render(
    <I18nProvider
      initialLocale="ru"
      preloadedCatalogs={{ "ad-sales/common": ruAdSales } as never}
    >
      {node}
    </I18nProvider>,
  );

describe("promo card header", () => {
  it("shows the channel avatar, the promo emoji and the promo title, with the menu beside them in the preview zone", () => {
    const onEdit = vi.fn();
    renderWithI18n(<PromoCard promo={promo} onEdit={onEdit} />);
    const title = screen.getByText("Крео 1");
    expect(zone()).toContainElement(title);
    expect(zone()).toContainElement(screen.getByText("✨"));
    const trigger = screen.getByRole("button", { name: "Actions for Крео 1" });
    expect(title.closest(".telegram-preview-header")).toContainElement(trigger);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const avatar = screen.getByRole("img", { name: "Новости Варшавы" });
    expect(avatar).toHaveAttribute("src", "https://cdn.test/channel.jpg");
    expect(avatar.closest("[title]")).toHaveAttribute(
      "title",
      "Новости Варшавы",
    );
    // The channel is recognised by its avatar: neither its name nor the
    // "channel" caption nor the author take a line of the card.
    expect(screen.queryByText("Новости Варшавы")).not.toBeInTheDocument();
    expect(screen.queryByText("channel")).not.toBeInTheDocument();
    expect(screen.queryByText(/Created by/)).not.toBeInTheDocument();
    expect(screen.queryByText("Матвей")).not.toBeInTheDocument();
  });

  it("shows no emoji when the promo has none", () => {
    renderWithI18n(
      <PromoCard promo={{ ...promo, iconPresentation: null }} />,
    );
    expect(screen.getByText("Крео 1")).toBeInTheDocument();
    expect(screen.queryByText("✨")).not.toBeInTheDocument();
  });

  it("keeps a long title to two lines and gives it in full as a hint", () => {
    renderWithI18n(<PromoCard promo={{ ...promo, title: longTitle }} />);
    const title = screen.getByText(longTitle);
    expect(title).toHaveClass("line-clamp-2", "break-words");
    expect(title).toHaveAttribute("title", longTitle);
    expect(title.parentElement).toHaveClass("min-w-0");
  });

  it("shows the client avatar instead of a channel on a client promo", () => {
    renderWithI18n(
      <PromoCard
        promo={{
          ...promo,
          isClient: true,
          telegramChannel: null,
          advertiser: {
            id: "client-1",
            displayName: "Дима",
            photoUrl: "https://cdn.test/dima.jpg",
          },
        }}
      />,
    );
    expect(screen.getByRole("img", { name: "Дима" })).toHaveAttribute(
      "src",
      "https://cdn.test/dima.jpg",
    );
    expect(screen.queryByText("Дима")).not.toBeInTheDocument();
  });

  it("shows no avatar on a client promo without a client and without a channel", () => {
    renderWithI18n(
      <PromoCard
        promo={{ ...promo, isClient: true, telegramChannel: null }}
      />,
    );
    expect(zone().querySelector("img")).toBeNull();
    expect(screen.getByText("Крео 1")).toBeInTheDocument();
  });
});

describe("promo library in Russian", () => {
  it("names the tabs, the menu and the empty state in Russian", () => {
    ru(<PromoLibraryTabs value="active" onChange={vi.fn()} />);
    expect(
      screen.getAllByRole("tab").map((tab) => tab.textContent),
    ).toEqual(["Активные", "Клиенты", "Заливы", "Архив"]);
    ru(
      <PromosSection
        promos={[]}
        loading={false}
        error={null}
        access={{ isOwner: true, permissionKeys: [] }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleArchive={vi.fn()}
        onToggleClient={vi.fn()}
      />,
    );
    expect(screen.getByText("Промо пока нет.")).toBeInTheDocument();
    ru(<PromoCard promo={promo} onEdit={vi.fn()} />);
    expect(
      screen.getByRole("button", { name: "Действия: Крео 1" }),
    ).toBeInTheDocument();
  });

  it("puts at most three cards in a row at the usual content width, four only on a very wide one", () => {
    const { container } = renderWithI18n(
      <PromosSection
        promos={[promo]}
        loading={false}
        error={null}
        access={{ isOwner: false, permissionKeys: [] }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleArchive={vi.fn()}
        onToggleClient={vi.fn()}
      />,
    );
    const grid = container.querySelector(".grid") as HTMLElement;
    // Columns follow the width of the content, not of the window: 1 on a
    // phone, 2 from 42rem, 3 from 56rem (896 px) and 4 only from 100rem.
    expect(grid.parentElement).toHaveClass("@container");
    expect(grid).toHaveClass(
      "grid-cols-1",
      "@2xl:grid-cols-2",
      "@4xl:grid-cols-3",
      "@[100rem]:grid-cols-4",
    );
    expect(grid.className).not.toMatch(/(^|\s)(md|lg|xl):grid-cols-/);
  });
});

describe("outside the new promo section", () => {
  afterEach(() => {
    look.design = "v2";
  });
  const section = () =>
    renderWithI18n(
      <PromosSection
        promos={[promo]}
        loading={false}
        error={null}
        access={{ isOwner: true, permissionKeys: [] }}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleArchive={vi.fn()}
        onToggleClient={vi.fn()}
      />,
    );

  it("keeps the classic card and grid, with tabs in the interface language", () => {
    look.design = "classic";
    const { container } = section();
    expect(screen.getByTitle("Created by Матвей")).toBeInTheDocument();
    expect(container.querySelector(".grid")).toHaveClass("xl:grid-cols-4");
    expect(container.querySelector(".grid")?.className).not.toContain("@4xl");
    ru(<PromoLibraryTabs value="active" onChange={vi.fn()} />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Активные",
      "Клиенты",
      "Архив",
    ]);
  });

  it("leaves the bot-ad card as it was, also in the new design", () => {
    renderWithI18n(
      <PromoCard
        promo={promo}
        botActions={{ onAnalytics: vi.fn() }}
        canSend={false}
      />,
    );
    // Its title has its own row above the post, not the pill inside the preview.
    expect(zone()).not.toContainElement(screen.getByText("Крео 1"));
  });
});
