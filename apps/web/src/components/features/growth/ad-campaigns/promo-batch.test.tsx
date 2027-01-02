import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import { TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE } from "@telegram-system/shared";
import { AxiosError, type AxiosResponse } from "axios";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { postImportStorageKey } from "@/hooks/telegram-post-import-poll-coordinator";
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
  it.each(["v2", "classic"])("shows the switch without its description (%s)", (design) => {
    mocks.design = design;
    render(modal(client()));
    expect(screen.getByRole("switch", { name: KEY })).toBeVisible();
    expect(screen.queryByText(/Forward 5, 6 or 8 posts/)).not.toBeInTheDocument();
  });

  it.each(["v2", "classic"])("asks for no title and no emoji: they come from each post (%s)", async (design) => {
    mocks.design = design;
    const user = userEvent.setup();
    const title = () => design === "v2" ? screen.queryByRole("textbox", { name: /Internal title/ }) : screen.queryByPlaceholderText("Promo title");
    render(modal(client()));
    expect(title()).toBeVisible();
    expect(screen.getByRole("button", { name: "Add emoji" })).toBeVisible();
    await user.type(title()!, "Typed before");
    await user.click(screen.getByRole("switch", { name: KEY }));
    expect(title()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add emoji" })).not.toBeInTheDocument();
    expect(screen.getByText(/first line of its post/)).toBeVisible();
    const start = screen.getByRole("button", { name: "Forward posts to the bot" });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);
    const { promoBatch } = mocks.start.mock.calls[0][0];
    expect(promoBatch).not.toHaveProperty("title");
    expect(promoBatch).not.toHaveProperty("iconId");
  });

  it("still needs a title for one promo", async () => {
    const user = userEvent.setup();
    render(modal(client()));
    expect(screen.getByRole("button", { name: "Create promo" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /Internal title/ }), "Dima");
    expect(screen.getByRole("button", { name: "Create promo" })).toBeEnabled();
  });

  it.each(["v2", "classic"])("hands the settings to the bot and shows what it created (%s)", async (design) => {
    mocks.design = design;
    const user = userEvent.setup(), onSubmit = vi.fn(), queryClient = client();
    const refresh = vi.spyOn(queryClient, "invalidateQueries");
    render(modal(queryClient, { onSubmit, defaultIsClient: true }));
    await begin(user);
    expect(await screen.findByText("Waiting for the posts in the bot")).toBeVisible();
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({
      mode: "multiple",
      promoBatch: expect.objectContaining({ isClient: true }),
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
    await user.click(screen.getByRole("button", { name: "Cancel the batch" }));
    expect(await screen.findByRole("switch", { name: KEY })).toBeChecked();
    expect(mocks.cancel).toHaveBeenCalledWith("batch-1");
  });

  it("lets one promo be made while the batch is waited for", async () => {
    const user = userEvent.setup(), onSubmit = vi.fn();
    render(modal(client(), { onSubmit }));
    await begin(user);
    await user.click(await screen.findByRole("button", { name: "One promo" }));
    expect(screen.queryByRole("switch", { name: KEY })).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: /Internal title/ }), "Dima");
    await user.click(screen.getByRole("button", { name: "Create promo" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: "Dima" }));
    await user.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("button", { name: "Cancel the batch" })).toBeVisible();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("keeps the draft of a cancelled batch", async () => {
    const user = userEvent.setup(), queryClient = client();
    const { rerender } = render(modal(queryClient));
    await begin(user);
    await user.click(await screen.findByRole("button", { name: "Cancel the batch" }));
    await user.click(await screen.findByRole("switch", { name: KEY }));
    await user.type(await screen.findByRole("textbox", { name: /Internal title/ }), "Dima two");
    rerender(modal(queryClient, { open: false }));
    await waitFor(() => expect(window.localStorage.getItem("ads:promo:draft:default")).toContain("Dima two"));
  });

  it("finds a finished batch after a reload without the window", async () => {
    localStorage.setItem("selected-workspace-id", "workspace-1");
    const base = postImportStorageKey("workspace-1", "multiple", "promo-batch");
    localStorage.setItem(base, "batch-1");
    localStorage.setItem(`${base}:owner`, "promo-batch");
    mocks.read.mockResolvedValue(completed);
    render(modal(client(), { open: false }));
    await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledWith("Promos created: 2", "success"), { timeout: 4000 });
  });

  it.each(["finished", "shown again"])("keeps what was typed for one promo when the batch is %s", async (how) => {
    const user = userEvent.setup(), onClose = vi.fn();
    render(modal(client(), { onClose }));
    await begin(user);
    await user.click(await screen.findByRole("button", { name: "One promo" }));
    await user.type(screen.getByRole("textbox", { name: /Internal title/ }), "Dima two");
    if (how === "finished") {
      mocks.read.mockResolvedValue(completed);
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledWith("Promos created: 2", "success"));
      expect(screen.getByRole("textbox", { name: /Internal title/ })).toHaveValue("Dima two");
    } else await user.click(screen.getByRole("button", { name: "Show" }));
    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(window.localStorage.getItem("ads:promo:draft:default")).toContain("Dima two"));
  });

  it("says once that the batch has expired, also without the switch", async () => {
    const user = userEvent.setup(), queryClient = client();
    const { rerender } = render(modal(queryClient));
    await begin(user);
    await screen.findByText("Waiting for the posts in the bot");
    rerender(modal(queryClient, { open: false }));
    mocks.read.mockResolvedValue({ ready: false, mode: "multiple", status: "EXPIRED" });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(window.localStorage.getItem(postImportStorageKey("workspace-1", "multiple", "promo-batch"))).toBeNull());
    const reopen = async () => {
      rerender(modal(queryClient));
      expect(await screen.findByRole("switch", { name: KEY })).not.toBeChecked();
    };
    await reopen();
    expect(screen.getByText(/Time is up/)).toBeVisible();
    rerender(modal(queryClient, { open: false }));
    await reopen();
    expect(screen.queryByText(/Time is up/)).not.toBeInTheDocument();
  });

  it("says when the server does not hear the bot", async () => {
    mocks.start.mockRejectedValue(new AxiosError("refused", undefined, undefined, undefined, {
      status: 503, data: { code: TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE },
    } as AxiosResponse));
    render(modal(client()));
    await begin(userEvent.setup());
    expect(await screen.findByText(/does not get messages sent to the bot/)).toBeVisible();
  });

  it("is not offered for a saved promo or a promo of a bot", () => {
    render(modal(client(), { botAdsScope: "bot-1" }));
    expect(screen.queryByRole("switch", { name: KEY })).not.toBeInTheDocument();
  });
});
