import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderSavedTelegramMessageTemplate } from "@/components/features/telegram/telegram/render-saved-telegram-message-template";
import { act, fireEvent, render as renderView, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useInboxViewport } from "./use-inbox-viewport";
import { CrmMessageComposer, type CrmMessageComposerHandle } from "./crm-message-composer";
import { copilotDraft } from "./copilot/copilot-fixtures.test-support";
import { I18nProvider } from "@/providers/i18n-provider";
import commonRu from "@/i18n/locales/ru/common";

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderView(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

vi.mock("@/components/features/telegram/telegram/render-saved-telegram-message-template", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/features/telegram/telegram/render-saved-telegram-message-template")>(),
  renderSavedTelegramMessageTemplate: vi.fn(),
}));

const storageKey = (workspace = "workspace-a", conversation = "conversation-a") => `crm-message:${conversation}:${workspace}`;
const enterText = (text: string) => {
  const editor = screen.getByRole("textbox", { name: "Message text" });
  editor.textContent = text;
  fireEvent.input(editor);
};
const composer = (onSend: (text: string, key: string) => Promise<boolean>, workspaceId = "workspace-a", conversationId = "conversation-a", sending = false) => (
  <CrmMessageComposer workspaceId={workspaceId} conversationId={conversationId} sending={sending} onSend={onSend} />
);

beforeEach(() => localStorage.clear());

describe("CRM message composer drafts", () => {
  it("drops its safe-area inset while the keyboard lifts the viewport and restores it after", () => {
    const viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    function Dialog() {
      const ref = useInboxViewport(true);
      return <div ref={ref} data-testid="inbox">{composer(vi.fn())}</div>;
    }
    render(<Dialog />);
    const inbox = screen.getByTestId("inbox");
    const input = screen.getByRole("textbox", { name: "Message text" });
    expect(input.closest("[class*='pb-']")).not.toBeNull();
    expect(inbox.style.getPropertyValue("--chat-safe-bottom")).toContain("safe-area-inset-bottom");
    act(() => { input.focus(); viewport.height = 500; viewport.dispatchEvent(new Event("resize")); });
    expect(inbox.style.getPropertyValue("--chat-safe-bottom")).toBe("0px");
    act(() => { viewport.height = 844; viewport.dispatchEvent(new Event("resize")); });
    expect(inbox.style.getPropertyValue("--chat-safe-bottom")).toContain("safe-area-inset-bottom");
    vi.unstubAllGlobals();
  });

  it("uses the selected language for the message placeholder", () => {
    render(<I18nProvider initialLocale="ru" preloadedCatalogs={{ common: commonRu }}>
      {composer(vi.fn())}
    </I18nProvider>);
    expect(screen.getByRole("textbox", { name: "Текст сообщения" })).toHaveAttribute(
      "data-placeholder", "Написать сообщение…",
    );
  });

  it("keeps text typed while AI approval was pending", async () => {
    const ref = createRef<CrmMessageComposerHandle>();
    const source = { text: copilotDraft.text, aiDraftId: copilotDraft.id };
    render(<CrmMessageComposer ref={ref} workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={vi.fn()} />);
    act(() => ref.current?.insertCandidate(copilotDraft));
    expect(screen.getByText("Review and approve the AI reply before sending.")).toBeInTheDocument();
    enterText("New draft text");
    act(() => ref.current?.insertApproved({ ...copilotDraft, status: "APPROVED", revision: 4 }, source));

    expect(screen.getByRole("dialog", { name: "Insert approved AI text?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep current draft" }));
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("New draft text");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  it("shows the saved template icon and inserts Premium emoji without losing its Telegram document ID", async () => {
    const send = vi.fn().mockResolvedValue(true);
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([
      { id: "saved", title: "Internal", iconPresentation: { type: "unicode", value: "📁" } },
    ] as Awaited<ReturnType<typeof telegramChannelMessageTemplatesApi.list>>);
    const packs = vi.spyOn(telegramChannelsApi, "customEmojiPacks").mockResolvedValue({
      packs: [{ emojis: [{ documentId: "12345678", alt: "📣", kind: "STATIC", assetUrl: "/premium.png" }] }],
    } as Awaited<ReturnType<typeof telegramChannelsApi.customEmojiPacks>>);
    const content = "![📣](tg://emoji?id=12345678) Channel";
    vi.mocked(renderSavedTelegramMessageTemplate).mockResolvedValue(content);
    render(composer(send));
    enterText("/");
    const option = await screen.findByRole("button", { name: "Internal" });
    expect(option).toHaveTextContent("📁");
    await userEvent.click(option);
    const editor = screen.getByRole("textbox", { name: "Message text" });
    await waitFor(() => expect(editor.querySelector("img")).toHaveAttribute("src", "/premium.png"));
    fireEvent.input(editor);
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send.mock.calls[0][0]).toBe(content);
    packs.mockRestore();
  });

  it("loads matching workspace templates with # and inserts them without sending", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const list = vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([
      { id: "partner", title: "Партнёры" },
      { id: "welcome", title: "Знакомство" },
    ] as Awaited<ReturnType<typeof telegramChannelMessageTemplatesApi.list>>);
    vi.mocked(renderSavedTelegramMessageTemplate).mockResolvedValue("Список каналов");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>{composer(send)}</QueryClientProvider>);
    expect(list).not.toHaveBeenCalled();
    enterText("Добрый день #парт");
    const option = await screen.findByRole("button", { name: "Партнёры" });
    expect(screen.queryByRole("button", { name: "Знакомство" })).not.toBeInTheDocument();
    await userEvent.click(option);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Добрый день Список каналов"));
    expect(send).not.toHaveBeenCalled();
    list.mockRestore();
  });

  it("formats selected multiline text as a code block in the compact editor", async () => {
    const send = vi.fn().mockResolvedValue(true);
    render(composer(send));
    enterText("first\nsecond");
    const editor = screen.getByRole("textbox", { name: "Message text" });
    const range = document.createRange();
    range.selectNodeContents(editor);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.mouseUp(editor);
    fireEvent.click(screen.getByRole("button", { name: "Formatting" }));
    fireEvent.click(screen.getByRole("button", { name: "Code block" }));
    expect(editor.querySelector("[data-code-block]")).toHaveTextContent("first second");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledWith("```\nfirst\nsecond```", expect.any(String));
  });
  it("keeps the same draft while editing in the expanded editor", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const ref = createRef<CrmMessageComposerHandle>();
    render(<CrmMessageComposer ref={ref} workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={send} />);
    act(() => ref.current?.replaceText("", "**Hello**"));
    await userEvent.click(screen.getByRole("button", { name: "Formatting" }));
    await userEvent.click(screen.getByRole("button", { name: "More formatting" }));
    const editors = screen.getAllByRole("textbox", { name: "Message text" });
    const expanded = editors[editors.length - 1];
    expect(expanded.querySelector("strong")).toHaveTextContent("Hello");
    expect(expanded).not.toHaveTextContent("**");
    expanded.textContent = "Hello again";
    fireEvent.input(expanded);
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Hello again");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledWith("Hello again", expect.any(String));
  });

  it("clears a matching draft after an external bubble retry succeeds", async () => {
    const ref = createRef<CrmMessageComposerHandle>();
    const send = vi.fn().mockResolvedValue(false);
    const view = render(<CrmMessageComposer ref={ref} workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={send} />);
    enterText("Failed message retried from its bubble");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    const key = send.mock.calls[0][1];
    expect(localStorage.getItem(storageKey())).toContain("Failed message retried from its bubble");
    act(() => ref.current?.clearSent(key));
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    expect(localStorage.getItem(storageKey())).toBeNull();
    view.unmount();
    render(composer(send));
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
  });

  it("clears the captured old draft after unmount without deleting another conversation's draft", async () => {
    const ref = createRef<CrmMessageComposerHandle>();
    const send = vi.fn().mockResolvedValue(false);
    const first = render(<CrmMessageComposer ref={ref} workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={send} />);
    enterText("Old conversation message");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    const key = send.mock.calls[0][1];
    const pendingRetrySession = ref.current;
    first.unmount();
    const second = render(composer(send, "workspace-b", "conversation-b"));
    enterText("Keep the newly selected customer's draft");
    await waitFor(() => expect(localStorage.getItem(storageKey("workspace-b", "conversation-b"))).toContain("Keep the newly selected customer's draft"));
    act(() => pendingRetrySession?.clearSent(key));
    expect(localStorage.getItem(storageKey())).toBeNull();
    expect(localStorage.getItem(storageKey("workspace-b", "conversation-b"))).toContain("Keep the newly selected customer's draft");
    expect(screen.getByRole("textbox")).toHaveTextContent("Keep the newly selected customer's draft");
    second.unmount();
    render(composer(send));
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
  });

  it("preserves a changed draft when a different message key succeeds", async () => {
    const ref = createRef<CrmMessageComposerHandle>();
    const send = vi.fn().mockResolvedValue(false);
    render(<CrmMessageComposer ref={ref} workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={send} />);
    enterText("First failed message");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    const oldKey = send.mock.calls[0][1];
    enterText("A different draft being prepared");
    act(() => ref.current?.clearSent(oldKey));
    expect(screen.getByRole("textbox")).toHaveTextContent("A different draft being prepared");
    expect(localStorage.getItem(storageKey())).toContain("A different draft being prepared");
  });

  it("removes only the sent draft when a newer draft exists in the same conversation", async () => {
    const ref = createRef<CrmMessageComposerHandle>();
    const send = vi.fn().mockResolvedValue(false);
    const first = render(<CrmMessageComposer ref={ref} workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={send} />);
    enterText("Original failed message");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    const key = send.mock.calls[0][1];
    const retrySession = ref.current;
    first.unmount();
    render(composer(send));
    expect(screen.getByRole("textbox")).toHaveTextContent("Original failed message");
    enterText("New draft for the same customer");
    await waitFor(() => expect(localStorage.getItem(storageKey())).toContain("New draft for the same customer"));
    act(() => retrySession?.clearSent(key));
    expect(localStorage.getItem(storageKey())).not.toContain("Original failed message");
    expect(localStorage.getItem(storageKey())).toContain("New draft for the same customer");
    expect(screen.getByRole("textbox")).toHaveTextContent("New draft for the same customer");
  });

  it("restores each conversation directly and isolates the same ID in different workspaces", async () => {
    const send = vi.fn().mockResolvedValue(false);
    const view = render(composer(send));
    enterText("Workspace A customer draft");
    await waitFor(() => expect(localStorage.getItem(storageKey())).toContain("Workspace A customer draft"));
    view.rerender(composer(send, "workspace-b"));
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    expect(localStorage.getItem(storageKey("workspace-b"))).toBeNull();
    view.rerender(composer(send, "workspace-a", "conversation-b"));
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    enterText("Another conversation draft");
    await waitFor(() => expect(localStorage.getItem(storageKey("workspace-a", "conversation-b"))).toContain("Another conversation draft"));
    view.rerender(composer(send));
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveTextContent("Workspace A customer draft");
    expect(send).not.toHaveBeenCalled();
  });

  it("removes the saved draft when its text is cleared", async () => {
    const send = vi.fn().mockResolvedValue(false);
    const first = render(composer(send));
    enterText("Discard this saved text");
    await waitFor(() => expect(localStorage.getItem(storageKey())).toContain("Discard this saved text"));
    first.unmount();
    render(composer(send));
    expect(screen.getByRole("textbox")).toHaveTextContent("Discard this saved text");
    enterText("");
    expect(await screen.findByRole("textbox")).toHaveTextContent("");
    expect(localStorage.getItem(storageKey())).toBeNull();
  });

  it("opens the latest legacy draft with formatting and keeps a single draft as it is edited", () => {
    const legacy = (id: string, updatedAt: string, text: string) => ({
      id, updatedAt, schemaVersion: 1, form: { text, key: id },
    });
    localStorage.setItem(storageKey(), JSON.stringify({ version: 3, drafts: [
      legacy("old", "2026-01-01T12:00:00.000Z", "Old draft"),
      legacy("new", "2026-01-02T12:00:00.000Z", "**Formatted** draft"),
      legacy("middle", "2026-01-01T18:00:00.000Z", "Another draft"),
    ] }));
    const send = vi.fn();
    const first = render(composer(send));
    expect(screen.getByRole("textbox").querySelector("strong")).toHaveTextContent("Formatted");
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
    enterText("Continued editing");
    expect(JSON.parse(localStorage.getItem(storageKey())!).drafts).toHaveLength(1);
    first.unmount();
    render(composer(send));
    expect(screen.getByRole("textbox")).toHaveTextContent("Continued editing");
    expect(send).not.toHaveBeenCalled();
  });

  it("clears the restored text if the old send finishes after reopening the same chat", async () => {
    let resolve!: (sent: boolean) => void;
    const send = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
    const first = render(composer(send));
    enterText("Sending while switching chats");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    first.unmount();
    render(composer(send));
    expect(screen.getByRole("textbox")).toHaveTextContent("Sending while switching chats");
    await act(async () => { resolve(true); });
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    expect(localStorage.getItem(storageKey())).toBeNull();
  });

  it("keeps the text and the same idempotency key after failure, including reopening", async () => {
    const send = vi.fn().mockResolvedValue(false);
    const first = render(composer(send));
    enterText("Retryable customer message");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledOnce();
    const firstKey = send.mock.calls[0][1];
    expect(firstKey).toBeTruthy();
    expect(screen.getByRole("textbox")).toHaveTextContent("Retryable customer message");
    first.unmount();
    render(composer(send));
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenLastCalledWith("Retryable customer message", firstKey);
  });

  it("clears the draft only after confirmed success", async () => {
    let resolve!: (value: boolean) => void;
    const send = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
    const view = render(composer(send));
    enterText("Wait for the server response");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(screen.getByRole("textbox")).toHaveTextContent("Wait for the server response");
    expect(localStorage.getItem(storageKey())).toContain("Wait for the server response");
    await act(async () => { resolve(true); });
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    expect(localStorage.getItem(storageKey())).toBeNull();
    view.unmount();
    render(composer(send));
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
  });

  it("ignores malformed persisted data instead of restoring an unusable draft", () => {
    localStorage.setItem(storageKey(), JSON.stringify({ version: 3, drafts: [{ id: "bad-draft", schemaVersion: 1, form: { text: 12, key: null } }] }));
    render(composer(vi.fn().mockResolvedValue(false)));
    expect(screen.getByRole("textbox")).toHaveTextContent("");
    expect(screen.queryByText("Saved drafts")).not.toBeInTheDocument();
  });
});

describe("CRM message composer send constraints", () => {
  it("keeps the message field and actions on one centered mobile row", () => {
    vi.stubGlobal("innerWidth", 390);
    render(composer(vi.fn().mockResolvedValue(false)));
    const composerGroup = screen.getByRole("group", { name: "Message composer" });
    expect(composerGroup).toHaveAttribute("data-crm-composer");
    const row = composerGroup.querySelector<HTMLElement>("[data-crm-composer-row]");
    expect(row).not.toBeNull();
    expect(row!.className.split(/\s+/)).toContain("items-center");
    expect(screen.getByRole("textbox", { name: "Message text" }).parentElement?.className.split(/\s+/)).toContain("items-center");
    expect(composerGroup.className.split(/\s+/)).toContain("pb-2");
    const inboxCss = readFileSync(resolve(__dirname, "crm-inbox.module.css"), "utf8");
    expect(inboxCss).toContain("var(--chat-safe-bottom, env(safe-area-inset-bottom))");
    expect(inboxCss).toMatch(/\.crmComposer\s*\{[\s\S]*?margin:\s*0\.25rem max\(0\.5rem, env\(safe-area-inset-right\)\) max\(0\.5rem, var/);
    vi.unstubAllGlobals();
  });

  it("formats selected text and sends the formatted draft", async () => {
    const send = vi.fn().mockResolvedValue(false);
    render(composer(send));
    enterText("Hello there");
    const input = screen.getByRole("textbox", { name: "Message text" }) as HTMLDivElement;
    input.focus();
    const range = document.createRange();
    range.setStart(input.firstChild!, 0);
    range.setEnd(input.firstChild!, 5);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.mouseUp(input);
    await userEvent.click(screen.getByRole("button", { name: "Formatting" }));
    await userEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(input).toHaveTextContent("Hello there");
    expect(input.querySelector("strong")).toHaveTextContent("Hello");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledWith("**Hello** there", expect.any(String));
  });

  it("formats a selection as a separate quote and sends Telegram quote syntax", async () => {
    const send = vi.fn().mockResolvedValue(false);
    render(composer(send));
    enterText("Before quoted after");
    const input = screen.getByRole("textbox", { name: "Message text" });
    const range = document.createRange();
    range.setStart(input.firstChild!, 7); range.setEnd(input.firstChild!, 13);
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
    fireEvent.mouseUp(input);
    await userEvent.click(screen.getByRole("button", { name: "Formatting" }));
    await userEvent.click(screen.getByRole("button", { name: "Quote" }));
    expect(input.querySelector("[data-quote]")).toHaveTextContent("quoted");
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledWith("Before \n> quoted\n after", expect.any(String));
  });

  it("pastes text safely and retains composition until the IME finishes", async () => {
    const send = vi.fn().mockResolvedValue(false);
    render(composer(send));
    const input = screen.getByRole("textbox", { name: "Message text" });
    fireEvent.paste(input, { clipboardData: { getData: () => "<img src=x onerror=alert(1)>" } });
    expect(input.querySelector("img")).toBeNull();
    expect(input).toHaveTextContent("<img src=x onerror=alert(1)>");
    fireEvent.compositionStart(input);
    input.textContent = "日本語";
    fireEvent.input(input);
    fireEvent.compositionEnd(input);
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(send).toHaveBeenCalledWith("日本語", expect.any(String));
  });

  it("does not insert formatting when there is no selection", async () => {
    render(composer(vi.fn().mockResolvedValue(false)));
    enterText("Hello");
    await userEvent.click(screen.getByRole("button", { name: "Formatting" }));
    await userEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent("Hello");
  });

  it("switches between voice recording and sending as the draft changes", () => {
    render(<CrmMessageComposer workspaceId="workspace-a" conversationId="conversation-a" sending={false} onSend={vi.fn()} extraControls={(hasText) => hasText ? null : <button type="button">Record audio</button>} />);
    expect(screen.getByRole("button", { name: "Record audio" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quick replies" })).not.toBeInTheDocument();
    enterText("A");
    expect(screen.queryByRole("button", { name: "Record audio" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
    enterText("");
    expect(screen.getByRole("button", { name: "Record audio" })).toBeInTheDocument();
  });

  it("blocks empty, over-limit and pending sends", async () => {
    const send = vi.fn().mockResolvedValue(false);
    const view = render(composer(send));
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    enterText("x".repeat(4097));
    expect(screen.getByRole("alert")).toHaveTextContent("at most 4096 characters");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
    enterText("Within the limit");
    view.rerender(composer(send, "workspace-a", "conversation-a", true));
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("inserts one line break at the caret on Shift+Enter and sends on Enter", async () => {
    const send = vi.fn().mockResolvedValue(true);
    render(composer(send));
    enterText("First lineSecond line");
    const editor = screen.getByRole("textbox");
    const range = document.createRange();
    range.setStart(editor.firstChild!, "First line".length);
    range.collapse(true);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    expect(fireEvent.keyDown(editor, { key: "Enter", shiftKey: true })).toBe(false);
    expect(editor.querySelectorAll("br")).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(false);
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledWith("First line\nSecond line", expect.any(String));
  });

  it("accepts the Telegram text boundary and the send shortcut, while respecting IME composition", async () => {
    const send = vi.fn().mockResolvedValue(false);
    render(composer(send));
    enterText("x".repeat(4096));
    expect(screen.getByRole("button", { name: "Send message" })).not.toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true, isComposing: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0][0]).toHaveLength(4096);
  });
});
