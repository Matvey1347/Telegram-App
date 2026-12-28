import "@/components/ui/v2/dialog-test";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";
import { PlacementPost } from "./placement-post";

const api = vi.hoisted(() => ({ startPostImport: vi.fn(), readPostImport: vi.fn(), cancelPostImport: vi.fn(), sendPostPreview: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramSystemBotApi: api }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/providers/telegram-system-bot-import-conflict-provider", () => ({ useTelegramSystemBotImportConflict: () => vi.fn() }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));

const onSave = vi.fn(async () => true as boolean), onPending = vi.fn();
const managedPost = { id: "m", title: "Sale", text: "Old text", imageUrls: [], buttonRows: [], telegramMessageUrls: [] };
const show = (extra = {}) => {
  const placement = { id: "p", telegramChannelId: "news", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", status: "RESERVED", managedPostId: null, ...extra } as unknown as TelegramAdSale["placements"][number];
  return renderWithI18n(<PlacementPost sale={{ id: "a", placements: [placement] } as TelegramAdSale} placement={placement} draft={{ id: "p" } as PlacementDraft} currency="USD" channelName="News" products={[]}
    channelPhotoUrl={null} onChange={vi.fn()} onLoadPosts={async () => []} onSave={onSave} onPending={onPending} saving={false} error="" workspaceId="w" systemBotConnected systemBotUsername="bot" />);
};
const pick = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const save = () => act(async () => press("Save changes"));
const write = (text: string) => fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: text } });
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); api.cancelPostImport.mockResolvedValue({}); });

it("asks for the post as the new sale does, with the published post as the only addition", () => {
  show();
  expect(screen.getAllByRole("radio").map(item => item.textContent)).toEqual(["From the bot", "Write here", "Published post", "Add later", "No post"].map(name => expect.stringContaining(name)));
});

it.each([[/^Add later/, "LATER"], [/^No post/, "NONE"]])("saves the answer %s, and shows it when opened again", async (name, postPlan) => {
  const { unmount } = show();
  pick(name);
  await save();
  expect(onSave).toHaveBeenCalledExactlyOnceWith(undefined, undefined, postPlan);
  unmount();
  show({ postPlan });
  expect(screen.getByRole("radio", { name })).toBeChecked();
});

it("does not answer for an older placement that nobody touched", async () => {
  show();
  await save();
  expect(onSave).toHaveBeenCalledExactlyOnceWith();
  expect(onPending).not.toHaveBeenCalledWith(true);
});

it("leaves the post for later when the bot was chosen and brought nothing", async () => {
  show({ postPlan: "NONE" });
  pick(/^From the bot/);
  await save();
  expect(onSave).toHaveBeenCalledExactlyOnceWith(undefined, undefined, "LATER");
});

it("keeps the written text while the sources change, and refuses an empty one", async () => {
  show();
  pick(/^Write here/);
  await save();
  expect(screen.getByRole("alert")).toHaveTextContent("Add text, a photo or a video");
  write("Hello");
  pick(/^No post/);
  pick(/^Write here/);
  expect(screen.getByRole("textbox", { name: "Text" })).toHaveValue("Hello");
  await save();
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "Hello", title: "Hello" }));
});

it("takes the post from the bot, but not after another answer", async () => {
  let come!: (text: string) => void;
  api.startPostImport.mockResolvedValue({ workflowId: "i" });
  api.readPostImport.mockImplementation(() => new Promise(resolve => { come = text => resolve({ status: "COMPLETED", ready: true, drafts: [{ title: "x", text, imageUrls: [], buttonRows: [] }] }); }));
  show();
  press("Get the post from the bot");
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalled(), { timeout: 3_000 });
  pick(/^No post/);
  await act(async () => come("Late"));
  await save();
  expect(onSave).toHaveBeenLastCalledWith(undefined, undefined, "NONE");
  pick(/^From the bot/);
  api.readPostImport.mockClear();
  press("Get the post from the bot");
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalled(), { timeout: 3_000 });
  await act(async () => come("In time"));
  press("Send to my bot chat");
  await waitFor(() => expect(api.sendPostPreview).toHaveBeenCalledWith(expect.objectContaining({ text: "In time" })));
  await save();
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ text: "In time" }));
}, 10_000);

it.each(["LATER", "NONE"])("gives a placement saved with %s the post asked for before the window was closed", async (postPlan) => {
  api.startPostImport.mockResolvedValue({ workflowId: "i" });
  api.readPostImport.mockResolvedValue({ status: "ACTIVE", ready: false, drafts: [] });
  const { unmount } = show({ postPlan });
  pick(/^From the bot/);
  press("Get the post from the bot");
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalled(), { timeout: 3_000 });
  unmount();
  let come!: () => void;
  api.readPostImport.mockReset().mockImplementation(() => new Promise(resolve => { come = () => resolve({ status: "COMPLETED", ready: true, drafts: [{ title: "x", text: "Asked for", imageUrls: [], buttonRows: [] }] }); }));
  show({ postPlan });
  await waitFor(() => expect(screen.getByRole("radio", { name: /^From the bot/ })).toBeChecked());
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalled(), { timeout: 3_000 });
  await act(async () => come());
  await save();
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "Asked for" }));
}, 10_000);

it("keeps the name given to a linked post by hand", async () => {
  show({ managedPostId: "m", managedPost: { ...managedPost, title: "For Ann" } });
  press("Edit");
  write("New text");
  await save();
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "For Ann", text: "New text" }));
});

it("edits a linked post in place and cannot leave its placement without one", async () => {
  show({ managedPostId: "m", managedPost });
  expect(screen.queryByRole("radio", { name: /^(Add later|No post)/ })).toBeNull();
  await save();
  expect(onSave).toHaveBeenLastCalledWith();
  press("Edit");
  write("New text");
  await save();
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ text: "New text" }));
});

it("shows the saved answer again once the wait for the bot has run out", async () => {
  api.startPostImport.mockResolvedValue({ workflowId: "i" });
  api.readPostImport.mockResolvedValue({ status: "EXPIRED", ready: false, drafts: [] });
  const { unmount } = show({ postPlan: "NONE" });
  pick(/^From the bot/);
  press("Get the post from the bot");
  expect(await screen.findByRole("alert", {}, { timeout: 3_000 })).toBeVisible();
  unmount();
  show({ postPlan: "NONE" });
  await act(async () => {});
  expect(screen.getByRole("radio", { name: /^No post/ })).toBeChecked();
}, 10_000);
