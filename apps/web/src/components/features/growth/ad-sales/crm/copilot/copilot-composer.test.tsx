import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createRef } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CrmMessageComposer,
  type CrmMessageComposerHandle,
} from "../crm-message-composer";
import {
  approvedComposerDraft,
  composerAiChanged,
  messageAiApproval,
  normalizeComposerDraft,
} from "../crm-composer-draft";
import { copilotDraft } from "./copilot-fixtures.test-support";
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({
  TelegramTextEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (v: string) => void;
  }) => (
    <textarea
      aria-label="Message text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));
beforeEach(() => localStorage.clear());
const approved = { ...copilotDraft, status: "APPROVED" as const, revision: 4 };
function mount() {
  const ref = createRef<CrmMessageComposerHandle>();
  const send = vi.fn().mockResolvedValue(false);
  const review = vi.fn();
  return {
    ...render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CrmMessageComposer
          ref={ref}
          workspaceId="workspace-one"
          conversationId="chat-one"
          sending={false}
          onSend={send}
          onReviewAiEdit={review}
        />
      </QueryClientProvider>,
    ),
    ref,
    send,
    review,
  };
}
function enterComposerText(text: string) {
  const input = screen.getByRole("textbox", { name: "Message text" });
  input.textContent = text;
  fireEvent.input(input);
}
describe("AI composer provenance", () => {
  it("keeps an edited AI draft when the old approved bubble retry succeeds", () => {
    const { ref } = mount();
    act(() => ref.current?.insertApproved(approved));
    enterComposerText("Preserve the manager edit");
    act(() => ref.current?.clearSent("ai:draft-one:4"));
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(
      "Preserve the manager edit",
    );
  });

  it("inserts only approved drafts with deterministic send identity", () => {
    expect(approvedComposerDraft(copilotDraft)).toBeNull();
    expect(approvedComposerDraft(approved)).toMatchObject({
      key: "ai:draft-one:4",
      ai: { aiDraftId: "draft-one", aiDraftRevision: 4 },
    });
    expect(approvedComposerDraft({ ...approved, text: "" })).toBeNull();
  });
  it("preserves proof through normalization and rejects corrupt approval metadata", () => {
    const value = approvedComposerDraft(approved)!;
    expect(normalizeComposerDraft({ ...value, key: "old-random-key" })).toEqual(
      value,
    );
    expect(
      normalizeComposerDraft({
        ...value,
        ai: { aiDraftId: "draft-one", aiDraftRevision: 0 },
      }),
    ).toBeNull();
    expect(normalizeComposerDraft({ text: "ordinary", key: "uuid" })).toEqual({
      text: "ordinary",
      key: "uuid",
    });
    expect(messageAiApproval({ aiDraftId: "a", aiDraftRevision: 2 })).toEqual({
      aiDraftId: "a",
      aiDraftRevision: 2,
    });
    expect(messageAiApproval({ aiDraftId: "a" })).toBeUndefined();
  });
  it("inserts a Copilot candidate as a protected composer draft and requires approval before Send", async () => {
    const { ref, send, review } = mount();
    const text = "Reply waiting for commercial review";
    const candidate = { ...copilotDraft, text, status: "REVIEW_REQUIRED" as const };
    enterComposerText("Replace the current draft");
    act(() => ref.current?.insertCandidate(candidate));
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(text);
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Review edited AI text" }));
    expect(review).toHaveBeenCalledWith(candidate.id, text);
    expect(send).not.toHaveBeenCalled();

    act(() => ref.current?.insertApproved({ ...approved, text }, { text, aiDraftId: approved.id }));
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(text, "ai:draft-one:4", {
      aiDraftId: approved.id,
      aiDraftRevision: approved.revision,
    }));
  });

  it("requires explicit manual Send after insertion and carries approval", async () => {
    const { ref, send } = mount();
    act(() => ref.current?.insertApproved(approved));
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(
      approved.text,
    );
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(approved.text, "ai:draft-one:4", {
        aiDraftId: "draft-one",
        aiDraftRevision: 4,
      }),
    );
  });
  it("blocks edited approved text and opens review with actual composer text", () => {
    const { ref, send, review } = mount();
    act(() => ref.current?.insertApproved(approved));
    enterComposerText("Manager changed this text");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Review edited AI text" }),
    );
    expect(review).toHaveBeenCalledWith(
      "draft-one",
      "Manager changed this text",
    );
    expect(send).not.toHaveBeenCalled();
    expect(
      composerAiChanged({
        ...approvedComposerDraft(approved)!,
        text: "changed",
      }),
    ).toBe(true);
  });
  it("starts a regular message after the AI draft is erased", async () => {
    const { ref, send } = mount();
    act(() => ref.current?.insertApproved(approved));
    enterComposerText("");
    expect(localStorage.getItem("crm-message:chat-one:workspace-one")).toBeNull();
    enterComposerText("A fresh manual draft");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith("A fresh manual draft", expect.any(String));
    });
  });
  it("replaces an existing draft only after confirmation", async () => {
    const { ref } = mount();
    enterComposerText("Keep my independent message");
    act(() => ref.current?.insertApproved(approved));
    expect(
      screen.getByRole("dialog", { name: "Insert approved AI text?" }),
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(
      "Keep my independent message",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Replace message draft" }),
    );
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(
      approved.text,
    );
    await waitFor(() =>
      expect(
        localStorage.getItem("crm-message:chat-one:workspace-one"),
      ).not.toContain("Keep my independent message"),
    );
  });
  it("restores AI approval metadata and send identity directly in the editor", async () => {
    const first = mount();
    act(() => first.ref.current?.insertApproved(approved));
    await waitFor(() =>
      expect(
        localStorage.getItem("crm-message:chat-one:workspace-one"),
      ).toContain("aiDraftRevision"),
    );
    first.unmount();
    const next = mount();
    expect(screen.getByRole("textbox", { name: "Message text" })).toHaveTextContent(approved.text);
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(next.send).toHaveBeenCalledWith(approved.text, "ai:draft-one:4", {
        aiDraftId: "draft-one",
        aiDraftRevision: 4,
      }),
    );
  });
});
