import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memberFinanceApi, workspaceMembersApi } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { WorkspaceMemberModal } from "./workspace-member-modal";
import { WorkspaceMembersSection } from "./workspace-members-section";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { name: "Бизнес", role: "owner" } }),
}));

const inRussian = (node: React.ReactNode) =>
  render(
    <I18nProvider initialLocale="ru">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        {node}
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("workspace members in Russian", () => {
  beforeEach(() => {
    vi.spyOn(workspaceMembersApi, "list").mockResolvedValue([
      {
        id: "m1", role: "owner", isCurrentUser: true, isHidden: false,
        roleDefinition: { id: "r1", name: "Owner", systemKey: "OWNER" },
        user: { name: "Анна", email: "anna@example.com" },
        assignedTelegramUserAccounts: [{ id: "a1" }],
      },
    ] as never);
    vi.spyOn(memberFinanceApi, "summaries").mockResolvedValue([]);
  });

  it("shows the section and a member card without English", async () => {
    inRussian(<WorkspaceMembersSection embedded />);
    fireEvent.click(await screen.findByRole("tab", { name: /Остальные участники/ }));
    expect(await screen.findByText("Владелец")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Участники пространства" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Настроить роли" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Добавить участника" })).toBeInTheDocument();
    expect(screen.getByText("Вы")).toBeInTheDocument();
    // Without a photo the card shows the initial only; the picker's name is not drawn over it.
    expect(await screen.findByRole("button", { name: "Загрузить аватар" })).toHaveTextContent("");
    expect(screen.getByText("Telegram-аккаунтов: 1")).toBeInTheDocument();
  });

  it("shows the add member window in Russian", () => {
    inRussian(
      <WorkspaceMemberModal open mode="create" onClose={vi.fn()} onSubmit={vi.fn()} currentRole="owner"
        telegramAccounts={[]} accountOwnerById={new Map()} roles={[]} rolesLoading={false} rolesError={false} />,
    );
    expect(screen.getByRole("button", { name: "Добавить" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отмена" })).toBeInTheDocument();
    expect(screen.getByText("Пароль (необязательно)")).toBeInTheDocument();
    expect(screen.getByText("Сначала создайте роль на странице ролей.")).toBeInTheDocument();
  });
});
