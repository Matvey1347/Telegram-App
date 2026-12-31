import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as renderRaw, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { I18nProvider } from "@/providers/i18n-provider";
import ru from "@/i18n/locales/ru/ad-sales/common";
import { PromoFormModal } from "./promo-form-modal";
import { promoLibraryFilter } from "./promo-library-tabs";

const mocks = vi.hoisted(() => ({ leadTypes: vi.fn(), searchAdvertisers: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    promosApi: { ...actual.promosApi, leadTypes: mocks.leadTypes, leadTypeCatalog: vi.fn().mockResolvedValue([]) },
    telegramAdSalesApi: {
      ...actual.telegramAdSalesApi,
      searchAdvertisers: mocks.searchAdvertisers,
    },
    telegramSystemBotApi: {
      connection: vi.fn().mockResolvedValue({ connected: false }),
    },
  };
});
vi.mock("@/components/features/workspace/member-select", async () => {
  const { Select } = await import("@/components/ui/select");
  return { MemberSelect: ({ unassignedLabel = "Unassigned" }: { unassignedLabel?: string }) => <Select value="" onChange={() => undefined}><option value="">{unassignedLabel}</option></Select> };
});
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ buttonLabel }: { buttonLabel: string }) => <button type="button">{buttonLabel}</button>,
}));
const look = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: look.design, theme: "light" } }),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { permissionKeys: [] } } }) }));

const form = (props: Partial<Parameters<typeof PromoFormModal>[0]> = {}) => {
  const onSubmit = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PromoFormModal
        open
        title="Promo"
        channels={[]}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        {...props}
      />
    </QueryClientProvider>,
  );
  return onSubmit;
};
const save = () => screen.getByRole("button", { name: "Create promo" });

beforeEach(() => {
  window.localStorage.clear();
  look.design = "v2";
  mocks.searchAdvertisers.mockReset();
  mocks.leadTypes.mockResolvedValue(["Кулинария", "Спорт"]);
});

describe("a leads creative", () => {
  it.each(["v2", "classic"])("localizes the promo title fields in Russian (%s)", (design) => {
    look.design = design;
    renderRaw(<I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": ru }}>
      <QueryClientProvider client={new QueryClient()}>
        <PromoFormModal open title="Промо" channels={[]} onClose={vi.fn()} onSubmit={vi.fn()} defaultIsLeads />
      </QueryClientProvider>
    </I18nProvider>);
    expect(screen.getByText("Внутреннее название")).toBeVisible();
    if (design === "v2") expect(screen.getByRole("textbox", { name: /Внутреннее название/ })).toBeVisible();
    else {
      expect(screen.getByPlaceholderText("Название промо")).toBeVisible();
      expect(screen.getByText("Эмодзи")).toBeVisible();
    }
    expect(screen.getByRole("button", { name: "Добавить эмодзи" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Участник: Не назначен" })).toBeVisible();
  });
  it("announces the field and value for member and category", () => {
    form({ defaultIsLeads: true });
    expect(screen.getByRole("button", { name: "Member: Unassigned" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Category: Leads" })).toBeVisible();
  });
  it("does not mark types as required when no client is selected", () => {
    form({ defaultIsLeads: true });
    expect(screen.getAllByText("Types")[0].parentElement).not.toHaveTextContent("*");
  });

  it("names the client selector by its visible label and selection", () => {
    form({ defaultIsLeads: true });
    expect(screen.getByRole("button", { name: "Only for one client: No client" })).toBeVisible();
  });

  it("searches the type list", async () => {
    const user = userEvent.setup();
    form({ defaultIsLeads: true });
    await user.click(screen.getByRole("button", { name: "Types: Types" }));
    await user.type(screen.getByRole("textbox", { name: "Search..." }), "Спорт");
    expect(await screen.findByRole("button", { name: "Спорт" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Кулинария" })).not.toBeInTheDocument();
  });

  it("saves with a client and no types", async () => {
    const user = userEvent.setup();
    mocks.searchAdvertisers.mockResolvedValue([{ id: "lead", displayName: "Lead client" }]);
    const onSubmit = form({ defaultIsLeads: true });
    await user.type(screen.getByRole("textbox", { name: /Internal title/ }), "Залив");
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Only for one client: No client" }));
    await user.click(await screen.findByRole("button", { name: /Lead client/ }));
    await user.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      advertiserId: "lead", leadTypes: [], isLeads: true,
    })));
  });

  it("starts with CRM LEADS, searches other statuses, and can clear the selected client", async () => {
    const user = userEvent.setup();
    mocks.searchAdvertisers.mockImplementation(async ({ manualSalesStatus }) =>
      manualSalesStatus === "LEADS"
        ? [{ id: "lead", displayName: "Lead client" }]
        : [{ id: "vip", displayName: "VIP client" }],
    );
    const onSubmit = form({
      initial: {
        id: "promo",
        title: "Залив",
        status: "draft",
        isLeads: true,
        leadTypes: ["Кулинария"],
        advertiser: { id: "saved", displayName: "Saved client" },
        advertiserId: "saved",
      } as never,
    });
    expect(mocks.searchAdvertisers).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Saved client/ }));
    expect(await screen.findByRole("button", { name: /Lead client/ })).toBeVisible();
    expect(mocks.searchAdvertisers).toHaveBeenCalledWith({ q: "", limit: 20, manualSalesStatus: "LEADS" });
    await user.type(screen.getByPlaceholderText("Search clients"), "VIP");
    await user.click(await screen.findByRole("button", { name: /VIP client/ }));
    expect(mocks.searchAdvertisers).toHaveBeenLastCalledWith({ q: "VIP", limit: 20 });
    await user.click(screen.getByRole("button", { name: /VIP client/ }));
    expect(await screen.findByRole("button", { name: /Lead client/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "No client" }));
    await user.click(screen.getByRole("button", { name: "Save promo" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ advertiserId: null }));
  });

  it("is saved with multiple types picked from the list", async () => {
    const user = userEvent.setup();
    const onSubmit = form({ defaultIsLeads: true });
    await user.type(screen.getByRole("textbox", { name: /Internal title/ }), "Залив");
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Types: Types" }));
    await user.click(await screen.findByRole("button", { name: "Кулинария" }));
    await user.click(screen.getByRole("button", { name: "Спорт" }));
    await user.click(screen.getByRole("button", { name: "Close select" }));
    await user.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      isLeads: true,
      isClient: false,
      leadTypes: ["Кулинария", "Спорт"],
    });
  });

  it("leaves the other promos exactly as they were", async () => {
    const user = userEvent.setup();
    const onSubmit = form();
    await user.type(screen.getByRole("textbox", { name: /Internal title/ }), "Usual");
    await user.click(save());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("isLeads");
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty("leadTypes");
  });

  it("has its own tab, read from the server", () => {
    expect(promoLibraryFilter("leads")).toEqual({ archived: false, isLeads: true });
    expect(promoLibraryFilter("active")).toEqual({ archived: false, isClient: false });
  });
});
