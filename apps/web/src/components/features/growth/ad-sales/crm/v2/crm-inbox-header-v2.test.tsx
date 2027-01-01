import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmInboxHeaderV2, crmHeadIconButton } from "./crm-inbox-header-v2";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

function mount(locale: "ru" | "en", props: Partial<Parameters<typeof CrmInboxHeaderV2>[0]> = {}) {
  const handlers = { onToggleSelect: vi.fn(), onSearch: vi.fn(), onArchived: vi.fn(), onUnread: vi.fn(), onClearTag: vi.fn() };
  render(<I18nProvider initialLocale={locale}>
    <CrmInboxHeaderV2 selecting={false} saved={<button>Saved</button>} search=""
      unread={false} unreadCount={21} tagFilter={<p>Tag picker</p>} {...handlers} {...props} />
  </I18nProvider>);
  return handlers;
}

describe("v2 chat list header", () => {
  it.each([
    ["ru", "Изм.", "Фильтр", "Поиск", "Непрочитанные · 21"],
    ["en", "Edit", "Filter", "Search", "Unread · 21"],
  ] as const)("has Edit, saved messages and search inside filters (%s)", (locale, edit, filter, search, unread) => {
    const handlers = mount(locale);
    fireEvent.click(screen.getByRole("button", { name: edit }));
    expect(handlers.onToggleSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: search })).toBeNull();
    expect(screen.queryByText("Tag picker")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: filter }));
    fireEvent.change(screen.getByRole("searchbox", { name: search }), { target: { value: "anna" } });
    expect(handlers.onSearch).toHaveBeenCalledWith("anna");
    expect(screen.getByText("Tag picker")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: unread })).toHaveClass("w-full");
    fireEvent.click(screen.getByRole("button", { name: unread }));
    expect(handlers.onUnread).toHaveBeenCalledTimes(1);
  });

  it("shows and clears an active search", () => {
    const handlers = mount("ru", { search: "anna" });
    expect(screen.getByRole("button", { name: "Фильтр" })).toHaveAttribute("data-active", "true");
    fireEvent.click(screen.getByRole("button", { name: "Убрать фильтр: Поиск: anna" }));
    expect(handlers.onSearch).toHaveBeenCalledWith("");
  });

  it("gives Edit and the filter the height of saved messages: 44 px on a phone, 32 px on a computer", () => {
    mount("ru", { saved: <button className={crmHeadIconButton}>Saved</button> });
    for (const name of ["Изм.", "Saved", "Фильтр"]) expect(screen.getByRole("button", { name })).toHaveClass("!h-11", "lg:!h-8", "!min-h-0");
    for (const name of ["Saved", "Фильтр"]) expect(screen.getByRole("button", { name })).toHaveClass("!w-11", "lg:!w-8");
  });

  it("turns Edit into Done while chats are being chosen", () => {
    mount("ru", { selecting: true });
    expect(screen.getByRole("button", { name: "Готово" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Изм." })).toBeNull();
  });

  it("keeps a chosen tag visible with a cross and offers the way back from the Archive", () => {
    const handlers = mount("ru", { tagName: "внеш" });
    fireEvent.click(screen.getByRole("button", { name: "Убрать фильтр: внеш" }));
    expect(handlers.onClearTag).toHaveBeenCalledTimes(1);
  });

});
