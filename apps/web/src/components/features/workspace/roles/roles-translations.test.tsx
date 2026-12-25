import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WORKSPACE_FEATURE_REGISTRY } from "@telegram-system/shared";
import { FinanceTransactionRow } from "@/components/features/finance/internal/finance-overview-list-rows";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { workspaceRolesApi } from "@/lib/features/workspace/workspace-roles-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { RoleEditor } from "./role-editor";
import { RolesWorkspace } from "./roles-workspace";

vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));

const inRussian = (node: React.ReactNode) =>
  render(
    <I18nProvider initialLocale="ru">
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>{node}</ToastProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("roles and investment rows in Russian", () => {
  it("shows the role cards, with the default roles by their Russian names", async () => {
    vi.spyOn(workspaceRolesApi, "list").mockResolvedValue([
      { id: "r1", name: "Admin", description: "Full workspace access", systemKey: null, mode: "DENYLIST", membersCount: 2, permissionKeys: [], summaries: [] },
    ] as never);
    vi.spyOn(workspaceRolesApi, "registry").mockResolvedValue({ access: { isOwner: true }, features: [] } as never);
    inRussian(<RolesWorkspace />);
    expect(await screen.findByRole("heading", { name: "Администратор" })).toBeInTheDocument();
    expect(screen.getByText("Полный доступ к пространству")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Роли и доступ" })).toBeInTheDocument();
    expect(screen.getByText("Участников: 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Создать роль" })).toBeInTheDocument();
  });

  it("leaves no English in the role editor over the whole feature registry", () => {
    inRussian(<RoleEditor open role={null} features={WORKSPACE_FEATURE_REGISTRY} saving={false} onClose={vi.fn()} onSave={vi.fn()} />);
    screen.getAllByRole("button", { name: "Показать чувствительные действия" });
    const latin = (screen.getByRole("dialog").textContent ?? "").replace(/CRM|AI|Telegram/g, "").match(/[A-Za-z]{2,}/g);
    expect(latin).toBeNull();
  });

  it("shows an investment row and a missing rate in Russian", () => {
    inRussian(
      <>
        <FinanceTransactionRow readOnly transaction={{ id: "t1", type: "income", amount: 5, currency: "UAH", date: "2026-09-11T10:00:00.000Z",
          description: "", category: "" } as never} />
        <DisplayMoneyAmount money={{ amount: "1", currency: "UAH", rateUnavailable: true }} />
      </>,
    );
    expect(screen.getByText("Операция")).toBeInTheDocument();
    expect(screen.getByText("11.09.2026")).toBeInTheDocument();
    expect(screen.getByText("Курс недоступен")).toBeInTheDocument();
  });
});
