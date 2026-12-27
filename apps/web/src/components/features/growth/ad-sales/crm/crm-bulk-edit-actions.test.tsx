import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CrmInboxConversationItem } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCrmConversationTags, setCrmConversationArchive } from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmBulkEditActions } from "./crm-bulk-edit-actions";

vi.mock("@/lib/features/growth/crm-inbox-api", () => ({ setCrmConversationArchive: vi.fn(), addCrmConversationTags: vi.fn() }));

const chats = [{ id: "a" }, { id: "b" }] as CrmInboxConversationItem[];
const tags = [{ id: "tag-one", name: "внеш", color: null }];

const onBusy = vi.fn();

function mount(props: Partial<Parameters<typeof CrmBulkEditActions>[0]> = {}, locale: "ru" | "en" = "ru") {
  const onApplied = vi.fn();
  onBusy.mockClear();
  render(<I18nProvider initialLocale={locale}><QueryClientProvider client={new QueryClient()}>
    <CrmBulkEditActions chats={chats} archived={false} tags={tags} onApplied={onApplied} onBusy={onBusy} {...props} />
  </QueryClientProvider></I18nProvider>);
  return onApplied;
}

describe("bulk status, tag and archive", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.mocked(setCrmConversationArchive).mockResolvedValue({ state: "ARCHIVED" });
    vi.mocked(addCrmConversationTags).mockResolvedValue([]);
  });

  it.each([["ru", "Статус", "ВП", "Тег", "В архив", "Внешний"], ["en", "Status", "Mutual promotion", "Tag", "Archive", "External"]] as const)(
    "moves every chosen chat to a status, tags it and archives it (%s)", async (locale, status, vp, tag, archive, external) => {
      const setStatus = vi.spyOn(crmSalesWorkflowApi, "setStatus").mockResolvedValue({} as never);
      const onApplied = mount({}, locale);
      fireEvent.click(screen.getByRole("button", { name: status }));
      fireEvent.click(screen.getByRole("menuitem", { name: vp }));
      await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
      expect(onApplied).toHaveBeenLastCalledWith(["a", "b"]);
      expect(onBusy.mock.calls).toEqual([[true], [false]]);
      expect(setStatus.mock.calls).toEqual([["a", { manualStatus: "VP" }], ["b", { manualStatus: "VP" }]]);
      fireEvent.click(screen.getByRole("button", { name: tag }));
      fireEvent.click(screen.getByRole("menuitem", { name: external }));
      await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(2));
      expect(vi.mocked(addCrmConversationTags).mock.calls).toEqual([["a", ["tag-one"]], ["b", ["tag-one"]]]);
      fireEvent.click(screen.getByRole("button", { name: archive }));
      await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(3));
      expect(vi.mocked(setCrmConversationArchive).mock.calls).toEqual([["a", true], ["b", true]]);
    });

  it("does not offer «Заливы» until the server is known to count it", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Статус" }));
    expect(screen.queryByRole("menuitem", { name: "VIP" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Заливы" })).toBeNull();
  });

  it("reports the chats that did not change and hands back only the changed ones", async () => {
    vi.mocked(setCrmConversationArchive).mockRejectedValueOnce(new Error("no"));
    const onApplied = mount();
    fireEvent.click(screen.getByRole("button", { name: "В архив" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось изменить чатов: 1.");
    expect(setCrmConversationArchive).toHaveBeenCalledTimes(2);
    expect(onApplied).toHaveBeenCalledWith(["b"]);
  });

  it("in the Archive only returns chats and tags them: an archived chat has no status", async () => {
    const onApplied = mount({ archived: true });
    expect(screen.queryByRole("button", { name: "Статус" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Вернуть из архива" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(vi.mocked(setCrmConversationArchive).mock.calls).toEqual([["a", false], ["b", false]]);
  });

  it("does nothing until a chat is chosen", () => {
    mount({ chats: [] });
    expect(screen.getByRole("button", { name: "В архив" })).toBeDisabled();
  });
});
