import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Promo } from "@/lib/api";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { PromoFormModal } from "./promo-form-modal";

const api = vi.hoisted(() => ({ connection: vi.fn(), startPostImport: vi.fn(), readPostImport: vi.fn(), cancelPostImport: vi.fn(), sendPostPreview: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramSystemBotApi: api }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u" }, workspace: { id: "w", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/providers/telegram-system-bot-import-conflict-provider", () => ({ useTelegramSystemBotImportConflict: () => vi.fn() }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));

const onSubmit = vi.fn(async () => undefined);
const form = (initial?: Promo, open = true, design: "v2" | "classic" = "v2") => <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en">
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PromoFormModal open={open} title="Promo" initial={initial} channels={[]} onClose={() => undefined} onSubmit={onSubmit} />
  </QueryClientProvider></I18nProvider></AppearanceProvider>;
const promo = (text: string) => ({ id: "p1", title: "Saved", text, imageUrls: [], buttonRows: [] }) as unknown as Promo;
const pick = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const text = () => screen.getByRole("textbox", { name: "Text" });
const write = (value: string) => fireEvent.change(text(), { target: { value } });
const sources = () => screen.getAllByRole("radio").map(item => item.textContent);
const named = (...names: string[]) => names.map(name => expect.stringContaining(name));
const submit = (name: RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
/** Asks the bot; what it returns makes the post come. */
const ask = async () => {
  let come!: (value: string) => void;
  api.readPostImport.mockReset().mockImplementation(() => new Promise(resolve => { come = value => resolve({ status: "COMPLETED", ready: true, drafts: [{ title: "Forwarded", text: value, imageUrls: [], buttonRows: [] }] }); }));
  fireEvent.click(await screen.findByRole("button", { name: "Get the post from the bot" }));
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalled(), { timeout: 3_000 });
  return (value: string) => act(async () => come(value));
};
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  api.connection.mockResolvedValue({ connected: true, botUsername: "bot", currentWorkspaceId: "w" });
  api.startPostImport.mockResolvedValue({ workflowId: "import" });
  api.cancelPostImport.mockResolvedValue({}); api.sendPostPreview.mockResolvedValue({});
});

it("asks where the post is as everywhere, and keeps the text while the answer changes", async () => {
  render(form());
  expect(sources()).toEqual(named("From the bot", "Write here", "Add later"));
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "My promo" } });
  pick(/^Write here/);
  write("Hello");
  pick(/^Add later/);
  expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
  pick(/^Write here/);
  expect(text()).toHaveValue("Hello");
  await submit(/^Create promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: "My promo", text: "Hello" }));
});

it("saves a promo without its post when it comes later", async () => {
  render(form());
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "My promo" } });
  pick(/^Write here/);
  write("Hello");
  pick(/^Add later/);
  await submit(/^Create promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: "My promo", text: "" }));
});

it("takes the post and an empty title from the bot, and shows the sent one", async () => {
  render(form());
  await (await ask())("From Telegram");
  expect(screen.getAllByRole("textbox")[0]).toHaveValue("Forwarded");
  fireEvent.click(screen.getByRole("button", { name: "Send to my bot chat" }));
  await waitFor(() => expect(api.sendPostPreview).toHaveBeenCalledWith(expect.objectContaining({ title: "Forwarded", text: "From Telegram" })));
  await submit(/^Create promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ text: "From Telegram" }));
});

it("gives up the wait when another answer is chosen or the form is closed", async () => {
  const view = render(form());
  const come = await ask();
  pick(/^Write here/);
  write("Mine");
  await come("Late");
  expect(text()).toHaveValue("Mine");
  pick(/^From the bot/);
  api.cancelPostImport.mockClear();
  await ask();
  view.rerender(form(undefined, false));
  await waitFor(() => expect(api.cancelPostImport).toHaveBeenCalledWith("import"));
}, 10_000);

it("opens a saved post with its preview and does not offer to erase it", async () => {
  render(form(promo("Old text")));
  expect(sources()).toEqual(named("From the bot", "Write here"));
  expect(screen.getByText("Old text")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  write("New text");
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ text: "New text" }));
});

it("shows a promo saved without a post as one that still waits for it", () => {
  render(form(promo("")));
  expect(screen.getByRole("radio", { name: /^Add later/ })).toBeChecked();
});

it("leaves the classic form as it was", () => {
  render(form(undefined, true, "classic"));
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.getByRole("button", { name: /Import from bot/ })).toBeInTheDocument();
});
