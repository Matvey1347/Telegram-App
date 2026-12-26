import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { PromoFormModal } from "./promo-form-modal";
import { promoLibraryFilter } from "./promo-library-tabs";

const mocks = vi.hoisted(() => ({ leadTypes: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    promosApi: { ...actual.promosApi, leadTypes: mocks.leadTypes },
    telegramSystemBotApi: {
      connection: vi.fn().mockResolvedValue({ connected: false }),
    },
  };
});
vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => <button type="button">Select member</button>,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({
    startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }),
  }),
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: () => <button type="button">Add emoji</button>,
}));
const look = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: look.design, theme: "light" } }),
}));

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
  mocks.leadTypes.mockResolvedValue(["Кулинария"]);
});

describe("a leads creative", () => {
  it("is saved with the types picked from the list and written in", async () => {
    const user = userEvent.setup();
    const onSubmit = form({ defaultIsLeads: true });
    await user.type(screen.getByRole("textbox", { name: "Internal title" }), "Залив");
    expect(save()).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: "Кулинария" }));
    await user.type(screen.getByRole("textbox", { name: /new type/i }), "Спорт{Enter}");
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
    await user.type(screen.getByRole("textbox", { name: "Internal title" }), "Usual");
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
