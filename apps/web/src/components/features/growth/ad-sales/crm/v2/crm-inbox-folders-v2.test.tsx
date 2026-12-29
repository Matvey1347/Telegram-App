import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrmInboxFoldersV2, crmInboxFolders } from "./crm-inbox-folders-v2";

const counts = { UNCLASSIFIED: 178, INTERESTED: 2, CLOSED: 1, HUMAN_REVIEW: 0, NO_REPLY: 319, SCHEDULED: 7, VP: 12 };

describe("v2 chat list folders", () => {
  it("calls the unsorted chats All, with their own count, and has no separate unsorted folder", () => {
    const folders = crmInboxFolders("Все", counts);
    expect(folders[0]).toMatchObject({ key: "UNCLASSIFIED", label: "Все", count: 178 });
    expect(folders.map(({ label }) => label)).not.toContain("Без статуса");
    expect(folders[1]).toMatchObject({ key: "VP", count: 12 });
    expect(folders.map(({ key }) => key)).not.toContain("VIP");
  });

  it("opens the VIP folder while an older API still reports it", () => {
    const onSelect = vi.fn();
    const folders = crmInboxFolders("Все", { ...counts, VIP: 15 });
    render(<CrmInboxFoldersV2 label="Статусы чатов" folders={folders} active="UNCLASSIFIED" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "VIP 15" }));
    expect(onSelect).toHaveBeenCalledWith("VIP");
  });

  it("shows a status the server starts counting without a change in the web code", () => {
    const folders = crmInboxFolders("Все", { ...counts, FLOODS: 4 });
    expect(folders.at(-1)).toMatchObject({ key: "FLOODS", label: "FLOODS", count: 4 });
  });

  it("shows an icon, the name and the count of every folder and reports the chosen one", () => {
    const onSelect = vi.fn();
    render(<I18nProvider initialLocale="ru"><CrmInboxFoldersV2 label="Статусы чатов" folders={crmInboxFolders("Все", counts)} active="UNCLASSIFIED" onSelect={onSelect} /></I18nProvider>);
    const nav = screen.getByRole("navigation", { name: "Статусы чатов" });
    expect(within(nav).getByRole("button", { name: "Все 178" })).toHaveAttribute("aria-pressed", "true");
    const waiting = within(nav).getByRole("button", { name: "Подвешенное состояние 0" });
    expect(waiting).toHaveAttribute("title", "Подвешенное состояние");
    expect(waiting.querySelector("svg")).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "ВП 12" }));
    expect(onSelect).toHaveBeenCalledWith("VP");
  });
});

it("offers «Заливы» only when the server counts it", () => {
  const keys = (counts?: Record<string, number>) => crmInboxFolders("All", counts).map((folder) => folder.key);
  expect(keys()).not.toContain("VIP");
  expect(keys()).not.toContain("LEADS");
  expect(keys({ VIP: 0 })).not.toContain("LEADS");
  expect(keys({ LEADS: 0 })).toContain("LEADS");
});
