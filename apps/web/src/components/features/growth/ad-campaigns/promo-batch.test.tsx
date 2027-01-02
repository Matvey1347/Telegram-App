import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { PromoFormModal } from "./promo-form-modal";

const mocks = vi.hoisted(() => ({
  start: vi.fn(), read: vi.fn(), cancel: vi.fn(), pushToast: vi.fn(), design: "v2",
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    promosApi: { ...actual.promosApi, leadTypes: vi.fn().mockResolvedValue([]), leadTypeCatalog: vi.fn().mockResolvedValue([]) },
    telegramSystemBotApi: {
      connection: vi.fn().mockResolvedValue({ connected: true, botUsername: "nexeloq_bot", currentWorkspaceId: "workspace-1" }),
      startPostImport: mocks.start, readPostImport: mocks.read, cancelPostImport: mocks.cancel,
    },
  };
});
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => <button type="button">Member</button> }));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => <button type="button">Add emoji</button> }));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: mocks.pushToast, startOperation: () => ({ succeed: vi.fn(), fail: vi.fn() }) }),
}));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: mocks.design, theme: "light" } }),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { permissionKeys: [] } } }) }));

const KEY = "Several promos with these settings";
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const modal = (queryClient: QueryClient, props: Partial<Parameters<typeof PromoFormModal>[0]> = {}) => (
  <QueryClientProvider client={queryClient}>
    <PromoFormModal open title="Promo" channels={[]} onClose={vi.fn()} onSubmit={vi.fn()} {...props} />
  </QueryClientProvider>
);
const begin = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("switch", { name: KEY }));
  const title = mocks.design === "v2" ? screen.getByRole("textbox", { name: /Internal title/ }) : screen.getByPlaceholderText("Promo title");
  await user.type(title, "Dima");
  const start = screen.getByRole("button", { name: "Forward posts to the bot" });
  await waitFor(() => expect(start).toBeEnabled());
  await user.click(start);
};
const completed = { ready: true, mode: "multiple", status: "COMPLETED", drafts: ["Dima 1", "Dima 2"].map((title) => ({ title, text: "", imageUrls: [], buttonRows: [] })) };

beforeEach(() => {
  window.localStorage.clear();
  mocks.design = "v2";
  mocks.start.mockReset().mockResolvedValue({ workflowId: "batch-1", mode: "multiple" });
  mocks.read.mockReset().mockResolvedValue({ ready: false, mode: "multiple", status: "ACTIVE" });
  mocks.cancel.mockReset().mockResolvedValue({});
  mocks.pushToast.mockReset();
});

describe("a batch of promos", () => {
  it.each(["v2", "classic"])("hands the settings to the bot and shows what it created (%s)", async (design) => {
    mocks.design = design;
    const user = userEvent.setup(), onSubmit = vi.fn(), queryClient = client();
    const refresh = vi.spyOn(queryClient, "invalidateQueries");
    render(modal(queryClient, { onSubmit, defaultIsClient: true }));
    await begin(user);
    expect(await screen.findByText("Waiting for the posts in the bot")).toBeVisible();
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({
      mode: "multiple",
      promoBatch: expect.objectContaining({ title: "Dima", isClient: true }),
    }));
    expect(screen.getByRole("link", { name: /Open bot/ })).toHaveAttribute("href", "https://t.me/nexeloq_bot");
    mocks.read.mockResolvedValue(completed);
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Promos created: 2")).toBeVisible();
    expect(screen.getByText("Dima 2")).toBeVisible();
    expect(refresh).toHaveBeenCalledWith({ queryKey: ["promos"] });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("goes on after the window is closed", async () => {
    const user = userEvent.setup(), queryClient = client();
    const { rerender } = render(modal(queryClient));
    await begin(user);
    await screen.findByText("Waiting for the posts in the bot");
    rerender(modal(queryClient, { open: false }));
    expect(mocks.cancel).not.toHaveBeenCalled();
    mocks.read.mockResolvedValue(completed);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledWith("Promos created: 2", "success"));
  });

  it("returns to the form with its fields when the batch is cancelled", async () => {
    const user = userEvent.setup();
    render(modal(client()));
    await begin(user);
    await screen.findByText("Waiting for the posts in the bot");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("switch", { name: KEY })).toBeChecked();
    expect(mocks.cancel).toHaveBeenCalledWith("batch-1");
  });

  it("is not offered for a saved promo or a promo of a bot", () => {
    render(modal(client(), { botAdsScope: "bot-1" }));
    expect(screen.queryByRole("switch", { name: KEY })).not.toBeInTheDocument();
  });
});
