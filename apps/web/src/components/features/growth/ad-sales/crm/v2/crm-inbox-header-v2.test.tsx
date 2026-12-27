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
    <CrmInboxHeaderV2 selecting={false} saved={<button>Saved</button>} search="" collapsed={false} archived={false} archivedCount={9}
      unread={false} unreadCount={21} tagFilter={<p>Tag picker</p>} {...handlers} {...props} />
  </I18nProvider>);
  return handlers;
}

describe("v2 chat list header", () => {
  it.each([
    ["ru", "Изм.", "Фильтр", "Архив чатов 9", "Поиск", "Непрочитанные · 21"],
    ["en", "Edit", "Filter", "Archived chats 9", "Search", "Unread · 21"],
  ] as const)("has a short Edit, saved messages, a filter with tags, the search and an Archive row (%s)", (locale, edit, filter, archive, search, unread) => {
    const handlers = mount(locale);
    fireEvent.click(screen.getByRole("button", { name: edit }));
    expect(handlers.onToggleSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Saved" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: search }), { target: { value: "anna" } });
    expect(handlers.onSearch).toHaveBeenCalledWith("anna");
    fireEvent.click(screen.getByRole("button", { name: archive }));
    expect(handlers.onArchived).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Tag picker")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: filter }));
    expect(screen.getByText("Tag picker")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: unread }));
    expect(handlers.onUnread).toHaveBeenCalledTimes(1);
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
    const handlers = mount("ru", { tagName: "внеш", archived: true });
    fireEvent.click(screen.getByRole("button", { name: "Убрать фильтр: внеш" }));
    expect(handlers.onClearTag).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Вернуться к чатам" })).toHaveAttribute("aria-expanded", "true");
  });

  it("takes the search and the Archive row away while the list scrolls down, keeping Edit", () => {
    mount("ru", { collapsed: true });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Архив чатов/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Изм." })).toBeInTheDocument();
  });
});
