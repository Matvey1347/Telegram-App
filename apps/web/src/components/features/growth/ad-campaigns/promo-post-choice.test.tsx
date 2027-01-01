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
const form = (initial?: Promo, open = true, design: "v2" | "classic" = "v2", botAdsScope?: string) => <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale="en">
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PromoFormModal botAdsScope={botAdsScope} open={open} title="Promo" initial={initial} channels={[]} onClose={() => undefined} onSubmit={onSubmit} />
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
  await screen.findByRole("button", { name: "Get the post from the bot" });
  // The flow looks for a stored wait right after the bot is known; no person presses the button before that.
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Get the post from the bot" }));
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
  expect(sources()).toEqual(named("From the bot", "Write here", "Add later", "No post"));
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

it("creates a promo without a post when explicitly selected", async () => {
  render(form());
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "My promo" } });
  pick(/^Write here/);
  write("Kept draft");
  pick(/^No post/);
  await submit(/^Create promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: "My promo", text: "", postPlan: "NONE" }));
  pick(/^Write here/);
  expect(text()).toHaveValue("Kept draft");
});

it("opens a promo saved without a post on that answer, and changes it only when asked", async () => {
  render(form({ ...promo(""), postPlan: "NONE" }));
  expect(screen.getByRole("radio", { name: /^No post/ })).toBeChecked();
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ postPlan: "NONE" }));
  pick(/^Add later/);
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ postPlan: "LATER" }));
  // Nothing written is a post still to come, not "no post".
  pick(/^Write here/);
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ postPlan: "LATER" }));
  write("Written after all");
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Written after all" }));
  expect(onSubmit).toHaveBeenLastCalledWith(expect.not.objectContaining({ postPlan: expect.anything() }));
});

it("the classic window never answers for the post", async () => {
  render(form({ ...promo(""), postPlan: "NONE" }, true, "classic"));
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.not.objectContaining({ postPlan: expect.anything() }));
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
  fireEvent.click(screen.getByRole("button", { name: "Send to bot" }));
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

it("uses the full promo window for post choices and puts preview actions below", () => {
  render(form(promo("Old text")));
  const choice = screen.getByRole("radio", { name: /^From the bot/ });
  expect(choice.closest(".max-w-2xl")).toBeNull();
  const preview = screen.getByText("Old text").closest(".telegram-preview-wallpaper") as HTMLElement | null;
  const edit = screen.getByRole("button", { name: "Edit" });
  expect(preview).not.toBeNull();
  const group = edit.parentElement?.parentElement;
  expect(group).toContainElement(preview);
  expect(group).not.toHaveClass("sm:flex-row");
});

it("refuses to erase a saved post with an empty one", async () => {
  render(form(promo("Old text")));
  pick(/^Write here/);
  await submit(/^Save promo/);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(screen.getByText("Add text, a photo or a video.")).toBeInTheDocument();
  pick(/^From the bot/);
  await submit(/^Save promo/);
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ text: "Old text" }));
});

it("does not offer a promo of a bot to be saved without a post: the server refuses it", async () => {
  render(form(undefined, true, "v2", "bot-1"));
  expect(sources()).toEqual(named("From the bot", "Write here"));
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "My promo" } });
  await submit(/^Create promo/);
  expect(onSubmit).not.toHaveBeenCalled();
});

it("gives a promo saved without a post the one asked for before a reload", async () => {
  // Reads of one import are shared, and one of an earlier test may still be open.
  api.startPostImport.mockResolvedValue({ workflowId: "first" });
  const view = render(form(promo("")));
  pick(/^From the bot/);
  await ask();
  // Unlike a closed form, a reload ends nothing: the wait stays in the browser. The import is another one, this page has cancelled its own.
  const stored = Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)!.replace(/^first$/, "reloaded")]));
  view.unmount();
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
  let come!: () => void;
  api.readPostImport.mockReset().mockImplementation(() => new Promise(resolve => { come = () => resolve({ status: "COMPLETED", ready: true, drafts: [{ title: "x", text: "Asked for", imageUrls: [], buttonRows: [] }] }); }));
  render(form(promo("")));
  await waitFor(() => expect(screen.getByRole("radio", { name: /^From the bot/ })).toBeChecked());
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalled(), { timeout: 3_000 });
  await act(async () => come());
  expect(screen.getByText("Asked for")).toBeInTheDocument();
}, 10_000);

it("keeps an otherwise empty new promo while the bot is asked for its post, and only then", async () => {
  api.startPostImport.mockResolvedValue({ workflowId: "blank" });
  const drafts = () => Object.entries(localStorage).filter(([key, value]) => key.includes("promo:draft") && String(value).includes('"asked":true'));
  const view = render(form());
  await ask();
  await waitFor(() => expect(drafts()).toHaveLength(1));
  const stored = Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)!.replace(/^blank$/, "blank-reloaded")]));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(drafts()).toHaveLength(0);
  view.unmount();
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
  render(form());
  fireEvent.click(await screen.findByRole("button", { name: /Continue|Untitled promo/ }));
  expect(await screen.findByRole("button", { name: "Stop waiting" })).toBeInTheDocument();
}, 10_000);

it("does not take buttons alone for a post", async () => {
  render(form({ ...promo("Old text"), buttonRows: [[{ text: "Go", url: "https://example.com" }]] } as unknown as Promo));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  write("");
  await submit(/^Save promo/);
  expect(onSubmit).not.toHaveBeenCalled();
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
