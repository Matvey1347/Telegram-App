import "./dialog-test";
import { useState, type ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { Input } from "./primitives";
import { StepField, StepFold } from "./step-parts";
import { StepWindow, type StepProblem } from "./step-window";

function Sale({ submit, extraStep = false, enabled = true }: { extraStep?: boolean; enabled?: boolean; submit: () => Promise<void | StepProblem> }) {
  const [open, setOpen] = useState(true);
  const [name, setName] = useState("");
  const drafts = useWorkspaceModalDrafts({
    namespace: "step-window-test", workspaceId: "test", schemaVersion: 1,
    open, enabled, value: name, createInitialValue: () => "",
    onRestore: setName, isMeaningful: Boolean, preview: { title: name },
  });
  return <>
    <button onClick={() => setOpen(true)}>Open</button>
    <StepWindow open={open} title="New sale" dirty={!!name} drafts={enabled ? drafts : null} onClose={() => setOpen(false)}
      submitLabel="Create sale" onSubmit={submit} steps={[
        { id: "client", question: "Who?", summary: name, validate: () => name ? null : "Enter a client",
          content: <Input aria-label="Client" value={name} onChange={e => setName(e.target.value)} /> },
        ...(extraStep ? [{ id: "where", question: "Where?", content: "Here", summary: "Here" }] : []),
        { id: "when", question: "When?", content: "Tomorrow", summary: "Tomorrow" },
      ]} />
  </>;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["performance"] });
});
afterEach(() => { vi.useRealTimers(); });
const button = (name: string) => screen.getByRole("button", { name });
const client = () => screen.getByLabelText("Client");

it("reopens an invalid fold on every refusal while allowing it to be closed between attempts", async () => {
  function Payment() {
    const [time, setTime] = useState("");
    return <StepWindow open title="Sale" dirty={false} drafts={null} onClose={vi.fn()} submitLabel="Save" onSubmit={vi.fn()} steps={[
      { id: "price", question: "Price?", validate: () => time ? null : "Enter payment time",
        content: <StepFold title="Payment" invalid={!time}><StepField label="Time" invalid={!time}>
          <input value={time} onChange={event => setTime(event.target.value)} />
        </StepField></StepFold> },
    ]} />;
  }
  const user = userEvent.setup();
  const { container } = render(<Payment />);
  const fold = container.querySelector("details")!;
  await advance(user);
  expect(fold.open).toBe(true);
  await user.type(screen.getByRole("textbox", { name: "Time" }), "12:00");
  await user.clear(screen.getByRole("textbox", { name: "Time" }));
  await user.click(screen.getByText("Payment"));
  expect(fold.open).toBe(false);
  await advance(user);
  expect(fold.open).toBe(true);
  expect(screen.getByRole("textbox", { name: "Time" })).toHaveAttribute("aria-invalid", "true");
});

function advance(user: ReturnType<typeof userEvent.setup>, name = "Next") {
  vi.advanceTimersByTime(350);
  return user.click(button(name));
}

it("shows validation on its question, keeps answers on Back and returns from Edit to review", async () => {
  const user = userEvent.setup();
  render(<Sale submit={vi.fn()} />);
  await advance(user);
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a client");
  await user.type(client(), "A");
  await advance(user);
  await user.click(button("Back"));
  expect(client()).toHaveValue("A");
  await advance(user);
  await advance(user);
  await user.click(button("Edit Who?"));
  await user.type(client(), "B");
  await advance(user, "Done");
  expect(screen.getByText("AB")).toBeVisible();
  expect(button("Create sale")).toBeEnabled();
});

it("takes the reason away once the answer is right, without moving the cursor", async () => {
  const user = userEvent.setup();
  render(<Sale submit={vi.fn()} />);
  await advance(user);
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a client");
  await user.type(client(), "An");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(client()).toHaveFocus();
  expect(client()).toHaveValue("An");
});

it("locks submission, routes a server error to the answer and clears only after success", async () => {
  const user = userEvent.setup();
  let resolveFirst!: (problem: StepProblem) => void;
  const first = new Promise<StepProblem>(resolve => { resolveFirst = resolve; });
  const submit = vi.fn<() => Promise<void | StepProblem>>().mockReturnValueOnce(first).mockResolvedValue(undefined);
  render(<Sale submit={submit} />);
  await user.type(client(), "A");
  await advance(user);
  await advance(user);
  vi.advanceTimersByTime(350);
  await user.dblClick(button("Create sale"));
  expect(submit).toHaveBeenCalledOnce();
  expect(button("Create sale")).toBeDisabled();
  await user.keyboard("{Escape}");
  resolveFirst({ stepId: "client", message: "Client already exists" });
  expect(await screen.findByRole("alert")).toHaveTextContent("Client already exists");
  await user.type(client(), "B");
  await advance(user, "Done");
  await advance(user, "Create sale");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(button("Open"));
  expect(client()).toHaveValue("");
});

it("can continue editing, restore a saved workspace draft and discard it", async () => {
  const user = userEvent.setup();
  render(<Sale submit={vi.fn()} />);
  await user.type(client(), "Sample");
  await advance(user);
  await user.keyboard("{Escape}");
  await user.click(button("Continue editing"));
  expect(screen.getByText("When?")).toBeVisible();
  await user.click(button("Cancel"));
  await user.click(button("Save draft"));
  await user.click(button("Open"));
  await user.click(button("Continue draft Sample"));
  expect(client()).toHaveValue("Sample");
  await user.click(button("Cancel"));
  await user.click(button("Delete draft"));
  await user.click(button("Open"));
  expect(client()).toHaveValue("");
});

it.each([
  [new Error("Offline"), "Offline"],
  [{ isAxiosError: true, response: { data: { message: "No available slots" } } }, "No available slots"],
] as const)("keeps answers and the failure reason after rejection %o", async (failure, reason) => {
  const user = userEvent.setup();
  render(<Sale submit={vi.fn().mockRejectedValue(failure)} />);
  await user.type(client(), "Retry");
  await advance(user);
  await advance(user);
  await advance(user, "Create sale");
  expect(await screen.findByRole("alert")).toHaveTextContent(reason);
  expect(button("Create sale")).toBeEnabled();
  await user.click(button("Edit Who?"));
  expect(client()).toHaveValue("Retry");
});

it("advances only one question on a double click in the middle", async () => {
  const user = userEvent.setup();
  render(<Sale extraStep submit={vi.fn()} />);
  await user.type(client(), "A");
  await advance(user);
  vi.advanceTimersByTime(350);
  await user.dblClick(button("Next"));
  expect(screen.getByRole("heading", { name: "When?" })).toBeVisible();
});

it("requires a fresh action to submit after the final Next", async () => {
  const user = userEvent.setup(), submit = vi.fn();
  render(<Sale submit={submit} />);
  await user.type(client(), "A");
  await advance(user);
  vi.advanceTimersByTime(350);
  await user.dblClick(button("Next"));
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
  await advance(user, "Create sale");
  expect(submit).toHaveBeenCalledOnce();
});

it("closes clean forms immediately and offers discard without promising draft storage on edit", async () => {
  const user = userEvent.setup();
  render(<Sale enabled={false} submit={vi.fn()} />);
  await user.click(button("Cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(button("Open"));
  await user.type(client(), "Changed");
  await user.click(button("Cancel"));
  expect(screen.queryByText(/draft/i)).toBeNull();
  await user.click(button("Continue editing"));
  expect(client()).toHaveValue("Changed");
  await user.click(button("Cancel"));
  await user.click(button("Discard changes"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not skip the middle question on two single clicks without pointer metadata", async () => {
  const user = userEvent.setup();
  render(<Sale extraStep submit={vi.fn()} />);
  await user.type(client(), "A");
  await advance(user);
  vi.advanceTimersByTime(350);
  fireEvent.click(button("Next"), { detail: 1 });
  vi.advanceTimersByTime(100);
  fireEvent.click(button("Next"), { detail: 1 });
  expect(screen.getByRole("heading", { name: "When?" })).toBeVisible();
});

it("protects review from a second single click without pointer metadata for 350 ms", async () => {
  const user = userEvent.setup(), submit = vi.fn();
  render(<Sale submit={submit} />);
  await user.type(client(), "A");
  await advance(user);
  vi.advanceTimersByTime(350);
  fireEvent.click(button("Next"), { detail: 1 });
  vi.advanceTimersByTime(349);
  fireEvent.click(button("Create sale"), { detail: 1 });
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
  vi.advanceTimersByTime(1);
  await user.click(button("Create sale"));
  expect(submit).toHaveBeenCalledOnce();
});

function Vp({ submit = vi.fn() }: { submit?: () => Promise<void> }) {
  const [partner, setPartner] = useState("");
  return <StepWindow open title="VP" dirty={false} drafts={null} onClose={vi.fn()} submitLabel="Save" onSubmit={submit} steps={[
    { id: "who", question: "Who?", summary: partner, validate: () => partner ? null : "Pick",
      content: nav => <button onClick={() => { setPartner("Sample"); nav.advance(); }}>Sample partner</button> },
    { id: "when", question: "When?", nextLabel: "Next: 2 channels", content: nav => <button onClick={() => nav.goTo("who")}>Another</button>,
      review: [{ title: "Slots", rows: [["Day", "Today"], ["Time", "18:00"]] }] },
    { id: "post", question: "Post?", later: true, content: "Composer", review: [{ title: "Partner post", rows: [["Post", "later"]] }] },
  ]} />;
}

it("moves on when one tap is the answer and ignores the second tap of a double tap", async () => {
  const user = userEvent.setup();
  render(<Vp />);
  await user.click(button("Sample partner"));
  expect(screen.getByRole("heading", { name: "When?" })).toBeVisible();
  await user.click(button("Another"));
  expect(screen.getByRole("heading", { name: "When?" })).toBeVisible();
  vi.advanceTimersByTime(350);
  await user.click(button("Another"));
  expect(screen.getByRole("heading", { name: "Who?" })).toBeVisible();
});

it("keeps an optional step out of the way until it is added on the review", async () => {
  const user = userEvent.setup();
  render(<Vp />);
  await user.click(button("Sample partner"));
  expect(screen.getByText("2 of 3")).toBeVisible();
  await advance(user, "Next: 2 channels");
  expect(screen.getByText("18:00")).toBeVisible();
  await user.click(button("Add Partner post"));
  expect(screen.getByText("Composer")).toBeVisible();
  expect(screen.getByText("3 of 4")).toBeVisible();
  await advance(user, "Done");
  expect(button("Edit Partner post")).toBeVisible();
  await user.click(button("Step 1"));
  expect(screen.getByRole("heading", { name: "Who?" })).toBeVisible();
});

function Steps(props: Partial<ComponentProps<typeof StepWindow>>) {
  return <StepWindow open title="Sale" dirty drafts={null} onClose={vi.fn()} submitLabel="Create sale" onSubmit={vi.fn()} steps={[
    { id: "who", question: "Who?", summary: "Ann", content: nav => <button onClick={nav.advance}>Ann</button> },
    { id: "where", question: "Where?", summary: "News", content: "All channels", skip: true, nextLabel: "Next: 1 channel" },
    { id: "when", question: "When?", review: [{ title: "Time", rows: [["Day", "Friday"]] }], content: "Friday" },
  ]} {...props} />;
}

it("passes an answered question on Next, opens it on Back and on its progress bar", async () => {
  const user = userEvent.setup();
  render(<Steps />);
  expect(screen.getByText("1 of 4")).toBeVisible();
  await user.click(button("Ann"));
  expect(screen.getByRole("heading", { name: "When?" })).toBeVisible();
  await user.click(button("Back"));
  expect(button("Next: 1 channel")).toBeVisible();
  await user.click(button("Step 1"));
  vi.advanceTimersByTime(350);
  await user.click(button("Ann"));
  await advance(user);
  expect(screen.getByText("Time")).toBeVisible();
  expect(screen.getByText("Friday")).toBeVisible();
});

it("keeps the question when the feature handled a failed submit, and while hidden", async () => {
  const user = userEvent.setup(), onClose = vi.fn();
  const props = { startAt: "when", onClose, onSubmit: vi.fn().mockResolvedValue(false) };
  const { rerender } = render(<Steps {...props} />);
  await advance(user);
  await advance(user, "Create sale");
  expect(onClose).not.toHaveBeenCalled();
  rerender(<Steps {...props} hidden />);
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(<Steps {...props} notice="Slot is taken" submitDisabled />);
  expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
  expect(screen.getByText("Slot is taken")).toBeVisible();
  expect(button("Create sale")).toBeDisabled();
});

it("closes without the draft question while the request runs in the background", async () => {
  const onClose = vi.fn();
  render(<Steps loading allowCloseWhileLoading onClose={onClose} />);
  await userEvent.setup().click(button("Cancel"));
  expect(onClose).toHaveBeenCalledOnce();
});

it("stores the draft on the server and keeps the browser copy when that fails", async () => {
  const user = userEvent.setup(), onClose = vi.fn(), clearCurrentDraft = vi.fn();
  const onSaveDraft = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
  const drafts = { pendingDrafts: [], continueDraft: vi.fn(), deleteDraft: vi.fn(), createNewDraft: vi.fn(), clearCurrentDraft };
  render(<Steps drafts={drafts} onSaveDraft={onSaveDraft} onClose={onClose} />);
  await user.click(button("Cancel"));
  await user.click(button("Save draft"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the draft");
  expect(clearCurrentDraft).not.toHaveBeenCalled();
  await user.click(button("Save draft"));
  expect(clearCurrentDraft).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it("hides the draft choice together with the window", () => {
  const drafts = { pendingDrafts: [{ id: "d1", createdAt: "2026-01-01", updatedAt: "2026-01-01", schemaVersion: 1, form: {} }],
    continueDraft: vi.fn(), deleteDraft: vi.fn(), createNewDraft: vi.fn(), clearCurrentDraft: vi.fn() };
  render(<Steps drafts={drafts} hidden />);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens any question from its progress bar, but stops at the first one without an answer", async () => {
  const user = userEvent.setup();
  render(<Sale extraStep submit={vi.fn()} />);
  await user.click(button("Step 3"));
  expect(screen.getByRole("heading", { name: "Who?" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a client");
  await user.type(client(), "Ann");
  expect(screen.queryByRole("alert")).toBeNull();
  button("Step 3").focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "When?" })).toBeVisible();
  await user.click(button("Step 4"));
  expect(screen.getByRole("heading", { name: "Review" })).toBeVisible();
  await user.click(button("Step 2"));
  expect(screen.getByRole("heading", { name: "Where?" })).toBeVisible();
  expect(button("Step 2")).toHaveAttribute("aria-current", "step");
  expect(button("Step 2")).toHaveAccessibleDescription("Where?");
});
