import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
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
    expect(screen.getByText("2", { selector: "strong" }).parentElement).toHaveTextContent("Участников: 2");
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
          description: "Investment from Анна", systemDescription: true, category: "Investment",
          categoryRef: { id: "c1", name: "Investment", isSystem: true, type: "income" } } as never} />
        <DisplayMoneyAmount money={{ amount: "1", currency: "UAH", rateUnavailable: true }} />
      </>,
    );
    expect(screen.getByText("Инвестиция: Анна")).toBeInTheDocument();
    expect(screen.getByText("Инвестиция")).toBeInTheDocument();
    expect(screen.getByText("11.09.2026")).toBeInTheDocument();
    expect(screen.getByText("Курс недоступен")).toBeInTheDocument();
  });

  const editor = (props: Partial<React.ComponentProps<typeof RoleEditor>>) => {
    const onSave = vi.fn();
    inRussian(<RoleEditor open role={null} features={WORKSPACE_FEATURE_REGISTRY} saving={false} onClose={vi.fn()} onSave={onSave} {...props} />);
    return onSave;
  };
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Сохранить роль" }));

  it("saves a preset under its stored name while showing the Russian one", () => {
    const onSave = editor({});
    fireEvent.click(screen.getByRole("button", { name: "Шаблон: Инвестор" }));
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("Инвестор");
    save();
    expect(onSave.mock.calls[0][0].name).toBe("Investor");
  });

  it("shows an untouched default role in Russian and keeps what is stored", () => {
    const role = { id: "r", name: "Admin", description: "Full workspace access", mode: "DENYLIST", permissionKeys: [], version: 1 } as never;
    const onSave = editor({ role });
    const [name, about] = screen.getAllByRole("textbox");
    expect(name).toHaveValue("Администратор");
    expect(about).toHaveValue("Полный доступ к пространству");
    save();
    expect(onSave.mock.calls[0][0]).toMatchObject({ name: "Admin", description: "Full workspace access" });
  });

  it("leaves a typed name alone, even one that matches a default role", () => {
    const onSave = editor({});
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Member" } });
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("Member");
    save();
    expect(onSave.mock.calls[0][0].name).toBe("Member");
  });

  it.each(["constructor", "toString"])("shows a role named %s as written", async (name) => {
    vi.spyOn(workspaceRolesApi, "list").mockResolvedValue([
      { id: "r1", name, description: "", systemKey: null, mode: "ALLOWLIST", membersCount: 0, permissionKeys: [], summaries: [] },
    ] as never);
    vi.spyOn(workspaceRolesApi, "registry").mockResolvedValue({ access: { isOwner: true }, features: [] } as never);
    inRussian(<RolesWorkspace />);
    expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
  });

  it("keeps the counts as a highlighted number before the word in English", async () => {
    vi.spyOn(workspaceRolesApi, "list").mockResolvedValue([
      { id: "r1", name: "Editor", description: "", systemKey: null, mode: "ALLOWLIST", membersCount: 2, permissionKeys: [], summaries: [] },
    ] as never);
    vi.spyOn(workspaceRolesApi, "registry").mockResolvedValue({ access: { isOwner: true }, features: [] } as never);
    render(<QueryClientProvider client={new QueryClient()}><ToastProvider><RolesWorkspace /></ToastProvider></QueryClientProvider>);
    const count = await screen.findByText("2", { selector: "strong" });
    expect(count.parentElement).toHaveTextContent("2 members");
  });
});
