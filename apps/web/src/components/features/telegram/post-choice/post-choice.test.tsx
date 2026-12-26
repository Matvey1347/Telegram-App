import "@/components/ui/v2/dialog-test";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE, type TelegramPostMediaItem } from "@telegram-system/shared";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PostChoice } from "./post-choice";
import { withBotPost, type PostSource, type PostValue } from "./post-value";
import { usePostChoiceBot } from "./use-post-choice-bot";

const api = vi.hoisted(() => ({ startPostImport: vi.fn(), readPostImport: vi.fn(), cancelPostImport: vi.fn(), upload: vi.fn() }));
const confirmReplace = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramSystemBotApi: api, telegramChannelsApi: { uploadManagedPostMedia: api.upload } }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/providers/telegram-system-bot-import-conflict-provider", () => ({ useTelegramSystemBotImportConflict: () => confirmReplace }));
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
  <textarea aria-label="Text" value={value} onChange={event => onChange(event.target.value)} /> }));
vi.mock("@/hooks/use-workspace-creative-options", () => ({ useWorkspaceCreativeOptions: () => ({ loading: false, failed: false, items: [
  { id: "cr1", title: "Best one", text: "", attachment: null, post: { text: "Join us", imageUrls: [], buttonRows: [] } },
  { id: "cr2", title: "Second one", text: "", attachment: null, post: { text: "Come in", imageUrls: [], buttonRows: [] } }] }) }));

const ALL: PostSource[] = ["bot", "write", "creative", "later", "none"];
let rows: Record<string, PostValue>;
const empty = (): PostValue => ({ source: "bot", draft: null });

/** Two rows of one window; a row can be closed, with its value kept, or deleted. */
function Rows({ scope = "draft-1", sources = ALL, wholeRow, initial }: { initial?: Record<string, PostValue>; scope?: string; sources?: PostSource[]; wholeRow?: string }) {
  const [values, setValues] = useState<Record<string, PostValue>>({ a: empty(), b: empty(), ...initial }), [closed, setClosed] = useState<string[]>([]);
  useEffect(() => { rows = values; });
  const change = (row: string, update: (current: PostValue) => PostValue) => setValues(all => all[row] ? { ...all, [row]: update(all[row]) } : all);
  const bot = usePostChoiceBot({ workspaceId: "w1", botUsername: "@sys_bot", connected: true, scope, wholeRow, onImported: (owner, draft) => change(owner, value => withBotPost(value, draft)) });
  return <>{Object.keys(values).map(row => <section key={row} aria-label={row}>
    <button type="button" onClick={() => setClosed(all => all.includes(row) ? all.filter(item => item !== row) : [...all, row])}>fold {row}</button>
    <button type="button" onClick={() => { bot.cancel(row); setValues(all => Object.fromEntries(Object.entries(all).filter(([name]) => name !== row))); }}>delete {row}</button>
    {!closed.includes(row) && <PostChoice owner={row} bot={bot} sources={sources} value={values[row]} channel={{ title: "City" }} onChange={update => change(row, update)}
      underPreview={<i>under {row}</i>} below={<i>below {row}</i>} />}
  </section>)}</>;
}
const row = (name: string) => within(screen.getByRole("region", { name }));
const pick = (name: string, source: RegExp) => fireEvent.click(row(name).getByRole("radio", { name: source }));
const write = (name: string, text: string) => fireEvent.change(row(name).getByRole("textbox", { name: "Text" }), { target: { value: text } });
const choose = async (name: string, creative: string) => {
  fireEvent.click(row(name).getByRole("button", { name: "Saved creative" }));
  fireEvent.click(await screen.findByRole("option", { name: creative }));
};
let asked = 0;
/** Asks the bot and returns what makes the post come. */
const ask = async (name: string, button = "Get the post from the bot") => {
  let come!: (text: string) => void;
  const workflowId = `import-${asked += 1}`;
  api.startPostImport.mockResolvedValueOnce({ workflowId });
  api.readPostImport.mockReturnValue(new Promise(resolve => { come = text => resolve({ status: "COMPLETED", ready: true, drafts: [{ title: "x", text, imageUrls: [], buttonRows: [] }] }); }));
  api.readPostImport.mockClear();
  fireEvent.click(row(name).getByRole("button", { name: button }));
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalledWith(workflowId), { timeout: 3_000 });
  return (text: string) => act(async () => come(text));
};
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); api.cancelPostImport.mockResolvedValue({}); });

it("shows only the sources of the place, and the post with its editor closed", async () => {
  const { unmount } = renderWithI18n(<Rows sources={["bot", "write", "later"]} />);
  expect(row("a").getAllByRole("radio").map(item => item.textContent)).toEqual([expect.stringContaining("From the bot"), expect.stringContaining("Write here"), expect.stringContaining("Add later")]);
  expect(row("a").queryByText("below a")).toBeNull();
  await (await ask("a"))("**Big sale**\nmore");
  expect(rows.a).toMatchObject({ source: "bot", draft: { text: "**Big sale**\nmore", title: "Big sale" } });
  expect(rows.b.draft).toBeNull();
  expect(row("a").getByText("Big sale")).toBeVisible();
  expect(row("a").getByText("under a")).toBeVisible();
  expect(row("a").getByText("below a")).toBeVisible();
  expect(row("a").getByRole("button", { name: "Get another post" })).toBeVisible();
  expect(row("a").queryByRole("textbox")).toBeNull();
  // The text and the media open one by one, and each is brought into view.
  const box = screen.getByRole("region", { name: "a" });
  box.style.overflowY = "auto";
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return (this.hasAttribute("data-editor-part") ? { top: 300, bottom: 500 } : { top: 0, bottom: 400 }) as DOMRect;
  });
  fireEvent.click(row("a").getByRole("button", { name: "Edit" }));
  expect(row("a").getByRole("textbox", { name: "Text" })).toBeVisible();
  expect(box.scrollTop).toBe(100);
  expect(row("a").queryByText("Choose files")).toBeNull();
  fireEvent.click(row("a").getByRole("button", { name: "Done" }));
  fireEvent.click(row("a").getByRole("button", { name: "Edit media" }));
  expect(row("a").queryByRole("textbox", { name: "Text" })).toBeNull();
  expect(row("a").getByRole("region", { name: /edia/ })).toBeVisible();
  expect(box.scrollTop).toBe(200);
  vi.restoreAllMocks();
  unmount();
});

it("keeps what every source had, and the chosen creative also in a closed row", async () => {
  renderWithI18n(<Rows />);
  pick("a", /Write here/);
  write("a", "My words");
  for (const source of [/Add later/, /No post/]) {
    pick("a", source);
    expect(rows.a.draft).toBeNull();
    expect(row("a").queryByText("My words")).toBeNull();
  }
  pick("a", /Saved creative/);
  await choose("a", "Second one");
  expect(rows.a).toMatchObject({ source: "creative", creativeId: "cr2", draft: { text: "Come in" } });
  fireEvent.click(screen.getByRole("button", { name: "fold a" }));
  fireEvent.click(screen.getByRole("button", { name: "fold a" }));
  expect(row("a").getByRole("button", { name: "Saved creative" })).toHaveTextContent("Second one");
  pick("a", /Write here/);
  expect(rows.a).toMatchObject({ source: "write", draft: { text: "My words" } });
  expect(rows.a.creativeId).toBeUndefined();
  pick("a", /Saved creative/);
  expect(rows.a).toMatchObject({ creativeId: "cr2", draft: { text: "Come in" } });
});

it.each([
  ["another source was chosen", async () => pick("a", /Add later/), "later"],
  ["the user writes", async () => { pick("a", /Write here/); write("a", "Mine"); }, "write"],
  ["a creative was chosen", async () => { pick("a", /Saved creative/); await choose("a", "Best one"); }, "creative"],
  ["the row was deleted", async () => { fireEvent.click(screen.getByRole("button", { name: "delete a" })); }, undefined],
  ["the user stopped waiting", async () => { fireEvent.click(row("a").getByRole("button", { name: "Stop waiting" })); }, "bot"],
])("ends the wait and ignores the late post when %s", async (_name, act_, source) => {
  renderWithI18n(<Rows />);
  const come = await ask("a");
  await act_();
  expect(api.cancelPostImport).toHaveBeenCalledExactlyOnceWith(`import-${asked}`);
  const before = JSON.stringify(rows);
  await come("Late post");
  expect(JSON.stringify(rows)).toBe(before);
  expect(rows.a?.source).toBe(source);
  expect(localStorage).toHaveLength(0);
});

it("does not put a late post into a row that has another answer, even when nobody ended the wait", () => {
  const late = { title: "", text: "Late", imageUrls: [], buttonRows: [] };
  for (const source of ["write", "later", "none", "creative"] as const) {
    const value: PostValue = { source, draft: null };
    expect(withBotPost(value, late)).toBe(value);
  }
});

it("waits for one post at a time, and asks before another row takes the wait over", async () => {
  renderWithI18n(<Rows />);
  await ask("a");
  confirmReplace.mockResolvedValueOnce(false);
  await act(async () => { fireEvent.click(row("b").getByRole("button", { name: "Get the post from the bot" })); });
  expect(api.startPostImport).toHaveBeenCalledOnce();
  expect(row("a").getByRole("status")).toHaveTextContent("Waiting for the post: forward it to @sys_bot");
  // Another answer of the row that does not wait changes nothing for the one that does.
  pick("b", /Add later/); pick("b", /From the bot/);
  expect(api.cancelPostImport).not.toHaveBeenCalled();
  confirmReplace.mockResolvedValueOnce(true);
  const come = await ask("b");
  expect(row("a").queryByRole("status")).toBeNull();
  await come("For b");
  expect([rows.a.draft, rows.b.draft?.text]).toEqual([null, "For b"]);
});

it("goes on waiting after a reload, for the same row and only in the same draft", async () => {
  const first = renderWithI18n(<Rows />);
  const come = await ask("b");
  first.unmount();
  const other = renderWithI18n(<Rows scope="draft-2" />);
  expect(screen.queryByRole("status")).toBeNull();
  other.unmount();
  renderWithI18n(<Rows />);
  expect(await row("b").findByRole("status")).toHaveTextContent("Waiting for the post");
  await come("After reload");
  await waitFor(() => expect(rows.b.draft?.text).toBe("After reload"), { timeout: 3_000 });
  expect(rows.a.draft).toBeNull();
  expect(localStorage).toHaveLength(0);
});

const BASE = "telegram-system-bot-post-import:w1:single:draft-1";
const result = (status: string, text?: string) => ({ status, ready: Boolean(text), drafts: text ? [{ title: "x", text, imageUrls: [], buttonRows: [] }] : [] });
const stored = (...rowsWaiting: string[]) => rowsWaiting.forEach(name => {
  localStorage.setItem(`${BASE}:${name}`, `old-${name}`); localStorage.setItem(`${BASE}:${name}:owner`, `draft-1:${name}`); });

it("gives a post asked for before the update to the row it was for", async () => {
  // One wait for the whole window had no row, a separate one had the row in its key.
  localStorage.setItem(BASE, "old-whole"); localStorage.setItem(`${BASE}:owner`, "draft-1");
  api.readPostImport.mockResolvedValue(result("COMPLETED", "For all"));
  const whole = renderWithI18n(<Rows wholeRow="a" />);
  await waitFor(() => expect(rows.a.draft?.text).toBe("For all"), { timeout: 3_000 });
  expect(localStorage).toHaveLength(0);
  whole.unmount();

  stored("a", "b");
  api.readPostImport.mockImplementation(async (id: string) => id === "old-a" ? result("COMPLETED", "For a") : result("ACTIVE"));
  renderWithI18n(<Rows wholeRow="all" />);
  await waitFor(() => expect(rows.a.draft?.text).toBe("For a"));
  expect(await row("b").findByRole("status")).toHaveTextContent("Waiting for the post");
  api.readPostImport.mockResolvedValue(result("COMPLETED", "For b"));
  await waitFor(() => expect(rows.b.draft?.text).toBe("For b"), { timeout: 3_000 });
  expect(rows.a.draft?.text).toBe("For a");
  expect(localStorage).toHaveLength(0);
});

it.each([
  ["an edit", () => write("a", "Mine"), "Mine"],
  ["another source", () => pick("a", /Add later/), undefined],
])("does not put a post asked for before the update over %s made while it was being read", async (_name, change, text) => {
  localStorage.setItem(`${BASE}:a`, "old-a"); localStorage.setItem(`${BASE}:a:owner`, "draft-1:a");
  let come!: (value: unknown) => void;
  api.readPostImport.mockReturnValue(new Promise(resolve => { come = resolve; }));
  renderWithI18n(<Rows initial={{ a: { source: "bot", draft: { title: "x", text: "From the bot", imageUrls: [], buttonRows: [] } } }} />);
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalledWith("old-a"));
  if (text) fireEvent.click(row("a").getByRole("button", { name: "Edit" }));
  change();
  expect(api.cancelPostImport).toHaveBeenCalledExactlyOnceWith("old-a");
  await act(async () => come(result("COMPLETED", "Old post")));
  expect(rows.a.draft?.text).toBe(text);
  expect(localStorage).toHaveLength(0);
});

it("does not take a post from the bot while it is not known whose it is, and keeps what it could not read", async () => {
  localStorage.setItem(BASE, "old-whole"); localStorage.setItem(`${BASE}:owner`, "draft-1");
  const unknown = renderWithI18n(<Rows />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1_500)); });
  expect(api.readPostImport).not.toHaveBeenCalled();
  expect(localStorage.getItem(BASE)).toBe("old-whole");
  unknown.unmount();
  localStorage.clear();

  stored("a");
  api.readPostImport.mockRejectedValue(new Error("offline"));
  renderWithI18n(<Rows />);
  await waitFor(() => expect(api.readPostImport).toHaveBeenCalledWith("old-a"));
  expect(localStorage.getItem(`${BASE}:a`)).toBe("old-a");
});

const photo = (url: string): TelegramPostMediaItem => ({ kind: "PHOTO", url });
const startUpload = (name: string) => {
  let done!: (item: TelegramPostMediaItem) => void;
  api.upload.mockReturnValueOnce(new Promise(resolve => { done = resolve; }));
  fireEvent.click(row(name).getByRole("button", { name: "Edit media" }));
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
  return (url: string) => act(async () => done(photo(url)));
};

it("adds an uploaded photo to the row it was chosen in, with the text as it is by then, also after the row was closed", async () => {
  renderWithI18n(<Rows />);
  pick("a", /Write here/);
  write("a", "First");
  const done = startUpload("a");
  write("a", "Second");
  fireEvent.click(screen.getByRole("button", { name: "fold a" }));
  await done("https://cdn/1.png");
  expect(rows.a.draft).toMatchObject({ text: "Second", mediaItems: [{ url: "https://cdn/1.png" }], imageUrls: ["https://cdn/1.png"] });
  expect(rows.b.draft).toBeNull();
});

it("does not add an uploaded photo to another post", async () => {
  renderWithI18n(<Rows />);
  pick("a", /Write here/);
  write("a", "First");
  const done = startUpload("a");
  pick("a", /Saved creative/);
  await choose("a", "Best one");
  await done("https://cdn/1.png");
  expect(rows.a.draft).toMatchObject({ text: "Join us", imageUrls: [] });
});

it.each([["NOT_LISTENING", "This server does not get messages sent to the bot"], ["OTHER", "The bot did not answer. Try again."]])("says why the bot was not asked (%s), and waits for nothing", async (kind, text) => {
  const code = kind === "NOT_LISTENING" ? TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE : kind;
  api.startPostImport.mockRejectedValueOnce(Object.assign(new Error("409"), { isAxiosError: true, response: { status: 409, data: { code } } }));
  renderWithI18n(<Rows />);
  fireEvent.click(row("a").getByRole("button", { name: "Get the post from the bot" }));
  expect(await row("a").findByRole("alert")).toHaveTextContent(text);
  expect(row("a").queryByRole("status")).toBeNull();
  expect(row("b").queryByRole("alert")).toBeNull();
  expect(row("a").getByRole("button", { name: "Get the post from the bot" })).toBeEnabled();
});
