import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import ru from "@/i18n/locales/ru/common";
import { crmChatActionsApi } from "@/lib/features/growth/crm-chat-actions-api";
import { CrmBlockedChatsPanel } from "./crm-blocked-chats-panel";

vi.mock("./crm-sales-copy", () => ({
  useCrmSalesCopy: () => (key: keyof typeof ru, values?: Record<string, string>) =>
    ru[key].replace(/\{(\w+)\}/g, (_match, name: string) => values?.[name] ?? ""),
}));

afterEach(() => vi.restoreAllMocks());

const chat = { id: "b1", title: "Ольга Реклама", username: "olga_ads", accountName: "Продажи", removedAt: "2026-12-24T10:00:00.000Z" };
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CrmBlockedChatsPanel /></QueryClientProvider>);

it("lists removed chats and allows one again", async () => {
  const list = vi.spyOn(crmChatActionsApi, "blockedChats").mockResolvedValueOnce([chat]).mockResolvedValue([]);
  const allow = vi.spyOn(crmChatActionsApi, "allowBlockedChat").mockResolvedValue({ id: "b1" });
  show();
  const section = within(screen.getByRole("region", { name: "Удалённые переписки" }));
  expect(section.getByText(/В Telegram они остались\. Старые сообщения не вернутся, новые начнут приходить\./)).toBeInTheDocument();
  const row = within((await section.findByText("Ольга Реклама")).closest("li")!);
  expect(row.getByText("@olga_ads")).toBeInTheDocument();
  expect(row.getByText(/^Продажи · Удалена /)).toBeInTheDocument();
  await userEvent.click(row.getByRole("button", { name: "Разрешить снова" }));
  expect(allow.mock.calls[0][0]).toBe("b1");
  expect(await section.findByText("Удалённых переписок нет.")).toBeInTheDocument();
  expect(list).toHaveBeenCalledTimes(2);
});

it("says so when allowing failed and keeps the chat in the list", async () => {
  vi.spyOn(crmChatActionsApi, "blockedChats").mockResolvedValue([chat]);
  vi.spyOn(crmChatActionsApi, "allowBlockedChat").mockRejectedValue(new Error("offline"));
  show();
  await userEvent.click(await screen.findByRole("button", { name: "Разрешить снова" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Не удалось разрешить переписку"));
  expect(screen.getByText("Ольга Реклама")).toBeInTheDocument();
});
