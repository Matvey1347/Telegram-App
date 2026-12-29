import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRef, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crmCopilotApi } from "@/lib/features/growth/crm-copilot-api";
import { copilotKeys } from "@/lib/features/growth/crm-copilot-query";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmCopilot, type CrmCopilotHandle } from "./crm-copilot";
import { useCrmCopilot } from "./use-crm-copilot";
import { copilotDraft } from "./copilot-fixtures.test-support";
const setup = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    client,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
};
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(crmCopilotApi, "list").mockResolvedValue({ items: [] });
  vi.spyOn(crmCopilotApi, "context").mockRejectedValue(
    new Error("No client preparation needed"),
  );
  vi.spyOn(crmCopilotApi, "suggest").mockResolvedValue(copilotDraft);
  vi.spyOn(crmCopilotApi, "update").mockImplementation(
    async (_chat, _id, body) => ({
      ...copilotDraft,
      text: body.text ?? copilotDraft.text,
      revision: body.revision + 1,
      status:
        body.action === "APPROVE"
          ? "APPROVED"
          : body.action === "DISCARD"
            ? "DISCARDED"
            : "READY",
    }),
  );
});
function mount() {
  const { wrapper, client } = setup();
  const insert = vi.fn();
  return {
    ...render(
      <CrmCopilot
        workspaceId="workspace-one"
        conversationId="chat-one"
        contactId="client-one"
        canSend
        onInsert={insert}
      />,
      { wrapper },
    ),
    insert,
    client,
  };
}
const generate = () =>
  fireEvent.click(screen.getByRole("button", { name: "Generate reply" }));
describe("compact one-click CRM suggestions", () => {
  it("opens generation from the compact composer control", async () => {
    const { wrapper } = setup();
    const ref = createRef<CrmCopilotHandle>();
    render(<CrmCopilot ref={ref} compactTrigger workspaceId="workspace-one" conversationId="chat-one" contactId="client-one" canSend onInsert={vi.fn()} />, { wrapper });
    expect(screen.queryByLabelText("AI Sales Copilot")).not.toBeInTheDocument();
    act(() => ref.current?.activate());
    const modal = await screen.findByRole("dialog", { name: "AI editor" });
    expect(crmCopilotApi.suggest).not.toHaveBeenCalled();
    fireEvent.click(within(modal).getByRole("button", { name: "Generate reply" }));
    expect(await screen.findByRole("textbox", { name: "AI suggested message" })).toHaveValue(copilotDraft.text);
    expect(crmCopilotApi.suggest).toHaveBeenCalledOnce();
    fireEvent.click(within(modal).getByRole("button", { name: "Regenerate reply" }));
    await waitFor(() => expect(crmCopilotApi.suggest).toHaveBeenCalledTimes(2));
    const [initial, retry] = vi.mocked(crmCopilotApi.suggest).mock.calls;
    expect(initial[1].operationId).not.toBe(retry[1].operationId);
  });

  it("places a review-required suggestion in the composer without an approval request", async () => {
    const { wrapper } = setup();
    const ref = createRef<CrmCopilotHandle>();
    const onInsertCandidate = vi.fn();
    const onInsert = vi.fn();
    const draft = { ...copilotDraft, status: "REVIEW_REQUIRED" as const, warnings: ["UNVERIFIED_FINANCIAL_ASSERTION"] };
    vi.mocked(crmCopilotApi.list).mockResolvedValue({ items: [draft] });
    render(<CrmCopilot ref={ref} compactTrigger workspaceId="workspace-one" conversationId="chat-one"
      contactId="client-one" canSend onInsert={onInsert} onInsertCandidate={onInsertCandidate} />, { wrapper });
    act(() => ref.current?.activate());
    const input = await screen.findByRole("textbox", { name: "AI suggested message" });
    expect(screen.queryByText(/Check the price/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Regenerate reply" })
      .querySelector("svg")).toHaveClass("lucide-rotate-cw");
    fireEvent.change(input, { target: { value: "Уточню условия." } });
    fireEvent.click(screen.getByRole("button", { name: "Replace draft" }));
    expect(onInsertCandidate).toHaveBeenCalledWith(expect.objectContaining({ text: "Уточню условия.", id: draft.id }));
    expect(onInsert).not.toHaveBeenCalled();
    expect(crmCopilotApi.update).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "AI editor" })).not.toBeInTheDocument());

    act(() => ref.current?.review(draft.id, "Уточню условия."));
    vi.mocked(crmCopilotApi.update).mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 409, data: { message: "COPILOT_UNVERIFIED_ASSERTIONS" } },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Approve for sending" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Clarify the unconfirmed terms");
    expect(onInsert).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox", { name: "AI suggested message" }),
      { target: { value: "Расскажу подробнее." } });
    fireEvent.click(screen.getByRole("button", { name: "Approve for sending" }));
    await waitFor(() => expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ status: "APPROVED", text: "Расскажу подробнее." })));
    expect(crmCopilotApi.update).toHaveBeenCalledTimes(2);
  });

  it("does not show a prior capacity warning just by opening the compact editor", async () => {
    const { wrapper } = setup();
    const ref = createRef<CrmCopilotHandle>();
    vi.mocked(crmCopilotApi.list).mockResolvedValue({
      items: [{ ...copilotDraft, status: "FAILED", text: "", warnings: ["AI_CAPACITY_EXHAUSTED"] }],
    });
    render(<CrmCopilot ref={ref} compactTrigger workspaceId="workspace-one" conversationId="chat-one"
      contactId="client-one" canSend onInsert={vi.fn()} />, { wrapper });
    act(() => ref.current?.activate());
    await waitFor(() => expect(crmCopilotApi.list).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(crmCopilotApi.suggest).not.toHaveBeenCalled();
  });

  it("corrects a draft in its original language and changes it only on apply", async () => {
    const fix = vi.spyOn(crmCopilotApi, "proofread").mockResolvedValue({ text: "Привіт!" });
    const { wrapper } = setup();
    const ref = createRef<CrmCopilotHandle>();
    const apply = vi.fn().mockReturnValue(true);
    render(<CrmCopilot ref={ref} compactTrigger workspaceId="workspace-one" conversationId="chat-one" contactId="client-one" canSend onInsert={vi.fn()} onCorrect={apply} />, { wrapper });
    act(() => ref.current?.activate("Привт!"));
    const modal = await screen.findByRole("dialog", { name: "AI editor" });
    fireEvent.click(within(modal).getByRole("button", { name: "Fix mistakes" }));
    expect(within(modal).queryByText("Correction language")).not.toBeInTheDocument();
    fireEvent.click(within(modal).getByRole("button", { name: "Correct text" }));
    expect(await within(modal).findByDisplayValue("Привіт!")).toBeVisible();
    expect(fix).toHaveBeenCalledWith("chat-one", expect.objectContaining({ text: "Привт!", language: "AUTO" }));
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(within(modal).getByRole("button", { name: "Replace draft" }));
    expect(apply).toHaveBeenCalledWith("Привт!", "Привіт!");
  });

  it("does no AI reads or generation merely on chat selection", () => {
    mount();
    expect(crmCopilotApi.list).not.toHaveBeenCalled();
    expect(crmCopilotApi.context).not.toHaveBeenCalled();
    expect(crmCopilotApi.suggest).not.toHaveBeenCalled();
    expect(screen.queryByText("Настройки генерации")).not.toBeInTheDocument();
  });
  it("generates a personalized draft with one click and no local setup", async () => {
    mount();
    generate();
    expect(
      await screen.findByRole("textbox", { name: "AI suggested message" }),
    ).toHaveValue(copilotDraft.text);
    expect(crmCopilotApi.suggest).toHaveBeenCalledWith(
      "chat-one",
      {
        operationId: expect.stringMatching(/^\d{4}-\d{2}-\d{2}:[a-f0-9-]{36}$/),
      },
      expect.any(AbortSignal),
    );
    expect(crmCopilotApi.context).not.toHaveBeenCalled();
    expect(
      screen.queryByText(
        /revision|NO_SELECTED_VERIFIED_PRODUCTS|Настройки генерации/,
      ),
    ).not.toBeInTheDocument();
  });
  it("explains when concurrent requests prevent a new generation", async () => {
    vi.mocked(crmCopilotApi.suggest).mockResolvedValueOnce({
      ...copilotDraft, status: "FAILED", text: "", warnings: ["AI_CAPACITY_EXHAUSTED"],
    });
    mount();
    generate();
    expect(await screen.findByText(/Too many AI requests at once/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check request" })).not.toBeInTheDocument();
  });

  it("shows a definitive processing denial without offering to recover a receipt", async () => {
    const suggest = vi.mocked(crmCopilotApi.suggest);
    suggest.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 403, data: { message: "COPILOT_PROCESSING_BASIS_REQUIRED" } },
    });
    mount();
    generate();
    expect(await screen.findByText(/processing of this chat is not allowed/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check request" })).not.toBeInTheDocument();
    generate();
    expect(await screen.findByRole("textbox", { name: "AI suggested message" })).toHaveValue(copilotDraft.text);
    expect(suggest.mock.calls[0][1].operationId).not.toBe(suggest.mock.calls[1][1].operationId);
  });

  it("aborts an in-flight request when the panel is closed", async () => {
    let signal: AbortSignal | undefined;
    vi.mocked(crmCopilotApi.suggest).mockImplementation((_chat, _body, currentSignal) => {
      signal = currentSignal;
      return new Promise((_resolve, reject) => currentSignal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
    });
    mount();
    generate();
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Hide AI reply" }));
    expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Generate reply" })).not.toBeDisabled());
  });
  it("approves the reviewed edited text and inserts it without sending", async () => {
    const { insert } = mount();
    generate();
    fireEvent.change(
      await screen.findByRole("textbox", { name: "AI suggested message" }),
      { target: { value: "Уточню актуальні умови." } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    await waitFor(() =>
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "APPROVED",
          revision: 2,
          text: "Уточню актуальні умови.",
        }),
      ),
    );
    expect(crmCopilotApi.update).toHaveBeenCalledWith("chat-one", "draft-one", {
      revision: 1,
      action: "APPROVE",
      text: "Уточню актуальні умови.",
    });
  });
  it("shows the modal body loader while a draft update is saving, without a Processing toast", async () => {
    let finish!: (value: unknown) => void;
    vi.mocked(crmCopilotApi.update).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }) as never);
    const { wrapper } = setup();
    const ref = createRef<CrmCopilotHandle>();
    render(<CrmCopilot ref={ref} compactTrigger workspaceId="workspace-one" conversationId="chat-one" contactId="client-one" canSend onInsert={vi.fn()} />, { wrapper });
    act(() => ref.current?.activate());
    generate();
    await screen.findByRole("textbox", { name: "AI suggested message" });
    fireEvent.click(screen.getByRole("button", { name: "Replace draft" }));
    expect(await screen.findByRole("status", { name: "Processing" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    finish(undefined);
    await waitFor(() => expect(screen.queryByRole("status", { name: "Processing" })).not.toBeInTheDocument());
  });
  it("persists negative feedback and closes the large text editor", async () => {
    mount();
    generate();
    await screen.findByRole("textbox", { name: "AI suggested message" });
    fireEvent.click(screen.getByRole("button", { name: "Not suitable" }));
    fireEvent.change(screen.getByRole("textbox", { name: "What is wrong with the reply" }), { target: { value: "Учти бюджет клиента" } });
    fireEvent.click(screen.getByRole("button", { name: "Save feedback" }));
    expect(await screen.findByText(/rating will be used/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(crmCopilotApi.update).toHaveBeenCalledWith("chat-one", "draft-one", {
      revision: 1,
      action: "DISCARD",
      text: "[MANAGER_FEEDBACK] Учти бюджет клиента",
    });
  });
  it("turns FAILED into an actionable error rather than an empty editor", async () => {
    vi.mocked(crmCopilotApi.suggest).mockResolvedValue({
      ...copilotDraft,
      status: "FAILED",
      text: "",
      canEdit: false,
      output: null,
      warnings: ["PROVIDER_AUTH_FAILED"],
    });
    mount();
    generate();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "check the service key",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText("PROVIDER_AUTH_FAILED")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Generate reply" }),
    ).not.toBeDisabled();
  });
  it("never inserts an answer if current authorization or facts reject approval", async () => {
    vi.mocked(crmCopilotApi.update).mockRejectedValue(
      new Error("COPILOT_CONTEXT_STALE"),
    );
    const { insert } = mount();
    generate();
    await screen.findByRole("textbox", { name: "AI suggested message" });
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The chat, terms or access rights may have changed",
    );
    expect(insert).not.toHaveBeenCalled();
  });
  it("keeps generation stale when messages change during the provider call", async () => {
    let finish!: (value: typeof copilotDraft) => void;
    vi.mocked(crmCopilotApi.suggest).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { client } = mount();
    generate();
    await waitFor(() => expect(crmCopilotApi.suggest).toHaveBeenCalledTimes(1));
    act(() =>
      client.setQueryData(telegramCrmKeys.messagesInfinite("chat-one"), {
        pages: [],
      }),
    );
    await act(async () => finish(copilotDraft));
    expect(
      await screen.findByText(/The chat or terms have changed/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use" })).toBeDisabled();
  });
  it("guards double taps and checks uncertainty with the same operation ID", async () => {
    vi.mocked(crmCopilotApi.suggest)
      .mockRejectedValueOnce(new Error("Timeout"))
      .mockResolvedValue(copilotDraft);
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useCrmCopilot("workspace-one", "chat-one", "client-one"),
      { wrapper },
    );
    await act(async () => {
      const request = result.current.generate();
      void result.current.generate();
      await request;
    });
    expect(crmCopilotApi.suggest).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.generate(true);
    });
    expect(vi.mocked(crmCopilotApi.suggest).mock.calls[0][1]).toEqual(
      vi.mocked(crmCopilotApi.suggest).mock.calls[1][1],
    );
  });
  it.each(["UNKNOWN", "GENERATING"] as const)(
    "closing a saved %s result keeps the main action read-only",
    async (status) => {
      const unresolved = {
        ...copilotDraft,
        status,
        text: "",
        canEdit: false,
        output: null,
      };
      vi.mocked(crmCopilotApi.suggest).mockResolvedValue(unresolved);
      vi.mocked(crmCopilotApi.list).mockResolvedValue({ items: [unresolved] });
      mount();
      generate();
      await screen.findByText(/reply is still being prepared/);
      fireEvent.click(screen.getByRole("button", { name: "Hide AI reply" }));
      expect(
        screen.getByText(/previous request is not confirmed/),
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Check generation" }),
      );
      await screen.findByText(/reply is still being prepared/);
      expect(crmCopilotApi.suggest).toHaveBeenCalledTimes(1);
      expect(crmCopilotApi.list).toHaveBeenCalledTimes(2);
    },
  );
  it("closing a transport failure preserves the same-operation recovery action", async () => {
    vi.mocked(crmCopilotApi.suggest)
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValue(copilotDraft);
    mount();
    generate();
    await screen.findByText(/Could not get the request result/);
    const original = vi.mocked(crmCopilotApi.suggest).mock.calls[0][1]
      .operationId;
    fireEvent.click(screen.getByRole("button", { name: "Hide AI reply" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Check generation" }),
    );
    expect(
      await screen.findByRole("textbox", { name: "AI suggested message" }),
    ).toHaveValue(copilotDraft.text);
    expect(crmCopilotApi.suggest).toHaveBeenCalledTimes(2);
    expect(vi.mocked(crmCopilotApi.suggest).mock.calls[1][1].operationId).toBe(
      original,
    );
  });
  it("explains pricing review while keeping the text editable and requiring explicit approval", async () => {
    vi.mocked(crmCopilotApi.suggest).mockResolvedValue({
      ...copilotDraft,
      status: "REVIEW_REQUIRED",
      text: "Пакет по ранее названной сумме.",
      warnings: ["UNVERIFIED_FINANCIAL_ASSERTION"],
    });
    const { insert } = mount();
    generate();
    const editor = await screen.findByRole("textbox", {
      name: "AI suggested message",
    });
    expect(
      await screen.findByText(/Check the price and terms/),
    ).toHaveTextContent("remove or clarify unconfirmed amounts");
    expect(editor).not.toBeDisabled();
    fireEvent.change(editor, {
      target: { value: "Уточню актуальные условия полного пакета." },
    });
    expect(crmCopilotApi.update).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(
      screen.queryByText("UNVERIFIED_FINANCIAL_ASSERTION"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    await waitFor(() =>
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "APPROVED",
          text: "Уточню актуальные условия полного пакета.",
        }),
      ),
    );
  });
  it("adopts an existing operation returned by the server race fence for recovery", async () => {
    vi.mocked(crmCopilotApi.suggest).mockResolvedValue({
      ...copilotDraft,
      status: "UNKNOWN",
      text: "",
      canEdit: false,
    });
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useCrmCopilot("workspace-one", "chat-one", "client-one"),
      { wrapper },
    );
    await act(async () => {
      await result.current.generate();
    });
    await act(async () => {
      await result.current.generate(true);
    });
    expect(vi.mocked(crmCopilotApi.suggest).mock.calls[1][1].operationId).toBe(
      copilotDraft.operationId,
    );
  });
  it("isolates workspace/conversation draft caches", () => {
    expect(copilotKeys.drafts("one", "chat")).not.toEqual(
      copilotKeys.drafts("two", "chat"),
    );
  });
});
