import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import "@/components/ui/v2/dialog-test";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PendingPublicationModal } from "./pending-publication-modal";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const uploads = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return { ...api, telegramChannelsApi: { ...api.telegramChannelsApi, uploadManagedPostMedia: uploads.send } };
});
vi.mock("@/components/features/telegram/telegram/telegram-text-editor", () => ({ TelegramTextEditor: ({ value, onChange, placeholder }: { value: string; onChange: (text: string) => void; placeholder: string }) =>
  <textarea value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} /> }));
beforeEach(() => localStorage.clear());

const post = { title: "Ready post", text: "A real post", imageUrls: [], buttonRows: [] };
const plan = { title: "Exchange", publicationPost: { publisherPublications: [{ id: "ready", post, placements: [] }] }, publisherResults: [], targetResults: [] } as unknown as CrossPromotionPlan;
const pending: CrossPromotionPendingPlacement = { id: "debt", side: "MINE", createdAt: "2029-01-01T00:00:00Z", channelTitles: { a: "Alpha", b: "Beta" }, placements: [
  { telegramChannelId: "a", scheduledAt: "2035-01-01T10:00:00Z", deleteAt: "2035-01-02T10:00:00Z" },
  { telegramChannelId: "b", scheduledAt: "2035-01-01T11:00:00Z" },
] };

it("schedules the selected ready post for every channel of one debt", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} />);
  expect(screen.getByRole("button", { name: "Schedule publication" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Time: Alpha" }), { target: { value: "12:30" } });
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(submit).toHaveBeenCalledWith({ post, placements: [
    { telegramChannelId: "a", scheduledAt: "2035-01-01T12:30:00.000Z", deleteAt: "2035-01-02T12:30:00.000Z" },
    { telegramChannelId: "b", scheduledAt: "2035-01-01T11:00:00.000Z" },
  ] });
});

it("writes a new post for the debt and schedules it in every channel", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
  await userEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  await userEvent.type(screen.getByPlaceholderText("Post text"), "A distinct new post");
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ post: expect.objectContaining({ text: "A distinct new post" }), placements: [
    { telegramChannelId: "a", scheduledAt: "2035-01-01T10:00:00.000Z", deleteAt: "2035-01-02T10:00:00.000Z" },
    { telegramChannelId: "b", scheduledAt: "2035-01-01T11:00:00.000Z" },
  ] }));
});

it("restores a written post and its time after a failed submission and reopening", async () => {
  const submit = vi.fn().mockRejectedValue(new Error("unconfirmed"));
  const window = () => <QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>;
  const first = renderWithI18n(window());
  await userEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  await userEvent.type(screen.getByPlaceholderText("Post text"), "Keep this post");
  fireEvent.change(screen.getByRole("textbox", { name: "Time: Alpha" }), { target: { value: "12:30" } });
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  first.unmount();
  renderWithI18n(window());
  expect(await screen.findByDisplayValue("Keep this post")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Time: Alpha" })).toHaveValue("12:30");
});

it("keeps drafts isolated by workspace and clears the matching draft after success", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const window = () => <QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>;
  localStorage.setItem("selected-workspace-id", "workspace-a");
  const first = renderWithI18n(window());
  await userEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  await userEvent.type(screen.getByPlaceholderText("Post text"), "Workspace A post");
  first.unmount();
  localStorage.setItem("selected-workspace-id", "workspace-b");
  const other = renderWithI18n(window());
  expect(screen.queryByDisplayValue("Workspace A post")).not.toBeInTheDocument();
  other.unmount();
  localStorage.setItem("selected-workspace-id", "workspace-a");
  const restored = renderWithI18n(window());
  expect(await screen.findByDisplayValue("Workspace A post")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  restored.unmount();
  renderWithI18n(window());
  expect(screen.queryByDisplayValue("Workspace A post")).not.toBeInTheDocument();
});

it("uses the current version of an unchanged selected post after reopening", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const window = (current: CrossPromotionPlan) => <QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={current} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>;
  const first = renderWithI18n(window(plan));
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  first.unmount();
  const updated = { ...plan, publicationPost: { publisherPublications: [{ id: "ready", post: { ...post, title: "Fixed post", text: "Fresh post" }, placements: [] }] } } as unknown as CrossPromotionPlan;
  renderWithI18n(window(updated));
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose a post" })).toHaveTextContent("Fixed post"));
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ post: expect.objectContaining({ text: "Fresh post" }) }));
});

it("keeps edits made to a selected post even if the original changes", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const window = (current: CrossPromotionPlan) => <QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={current} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>;
  const first = renderWithI18n(window(plan));
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  await userEvent.clear(screen.getByPlaceholderText("Post text"));
  await userEvent.type(screen.getByPlaceholderText("Post text"), "My edited post");
  first.unmount();
  const updated = { ...plan, publicationPost: { publisherPublications: [{ id: "ready", post: { ...post, text: "Fresh post" }, placements: [] }] } } as unknown as CrossPromotionPlan;
  renderWithI18n(window(updated));
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule publication" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ post: expect.objectContaining({ text: "My edited post" }) }));
});

it("keeps the same instants if the workspace time zone changes while the draft is closed", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const window = (timezone: string) => <QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={plan} pending={pending} timezone={timezone} onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>;
  const first = renderWithI18n(window("UTC"));
  await userEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  await userEvent.type(screen.getByPlaceholderText("Post text"), "Post");
  fireEvent.change(screen.getByRole("textbox", { name: "Time: Alpha" }), { target: { value: "12:30" } });
  first.unmount();
  renderWithI18n(window("Europe/Warsaw"));
  expect(await screen.findByDisplayValue("Post")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Time: Alpha" })).toHaveValue("13:30");
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(submit.mock.calls[0][0].placements[0].scheduledAt).toBe("2035-01-01T12:30:00.000Z");
});

it("waits for the new post's media to upload before scheduling", async () => {
  let finish!: (item: { kind: "PHOTO"; url: string }) => void;
  uploads.send.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const submit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
  await userEvent.click(screen.getByRole("radio", { name: /Write here/ }));
  await userEvent.type(screen.getByPlaceholderText("Post text"), "With a photo");
  await userEvent.click(screen.getByRole("button", { name: "Edit media" }));
  fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "photo.png", { type: "image/png" })] } });
  expect(screen.getByRole("button", { name: "Schedule publication" })).toBeDisabled();
  expect(submit).not.toHaveBeenCalled();
  await act(async () => finish({ kind: "PHOTO", url: "https://cdn.example/photo.png" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule publication" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ post: expect.objectContaining({ text: "With a photo", imageUrls: ["https://cdn.example/photo.png"] }) }));
});

it("does not submit a past time or send the same publication twice", async () => {
  let finish!: () => void;
  const submit = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const old = { ...pending, placements: [{ ...pending.placements[0], scheduledAt: "2001-01-01T10:00:00Z", deleteAt: null }] };
  const { unmount } = renderWithI18n(<PendingPublicationModal plan={plan} pending={old} timezone="UTC" onClose={vi.fn()} onSubmit={submit} />);
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a future date and time for every channel.");
  expect(submit).not.toHaveBeenCalled();
  unmount();
  renderWithI18n(<PendingPublicationModal plan={plan} pending={{ ...pending, id: "other-debt" }} timezone="UTC" onClose={vi.fn()} onSubmit={submit} />);
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  const button = screen.getByRole("button", { name: "Schedule publication" });
  fireEvent.click(button); fireEvent.click(button);
  expect(submit).toHaveBeenCalledTimes(1);
  finish();
});

it("accepts an older saved post with missing optional draft fields", async () => {
  const old = { ...plan, publicationPost: { publisherPublications: [{ id: "old", post: { text: "Old post" }, placements: [] }] } } as unknown as CrossPromotionPlan;
  const submit = vi.fn().mockResolvedValue(undefined);
  renderWithI18n(<PendingPublicationModal plan={old} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} />);
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: "Publication 1" }));
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ post: expect.objectContaining({ text: "Old post", imageUrls: [], buttonRows: [] }) }));
});

it("keeps the selection and time after a scheduling failure", async () => {
  const submit = vi.fn().mockRejectedValue(new Error("conflict")), close = vi.fn();
  renderWithI18n(<PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={close} onSubmit={submit} />);
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Time: Alpha" }), { target: { value: "12:30" } });
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("textbox", { name: "Time: Alpha" })).toHaveValue("12:30");
  expect(screen.getByRole("button", { name: "Choose a post" })).toHaveTextContent("Ready post");
  expect(screen.getByRole("button", { name: "Schedule publication" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("The result could not be confirmed.");
  expect(close).not.toHaveBeenCalled();
});

it("keeps the exact instant in a repeated daylight-saving hour when time was not changed", async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const repeated = { ...pending, placements: [{ telegramChannelId: "a", scheduledAt: "2027-10-31T00:30:00.000Z" }] };
  renderWithI18n(<PendingPublicationModal plan={plan} pending={repeated} timezone="Europe/Warsaw" onClose={vi.fn()} onSubmit={submit} />);
  await userEvent.click(screen.getByRole("button", { name: "Choose a post" }));
  await userEvent.click(screen.getByRole("option", { name: /Ready post/ }));
  await userEvent.click(screen.getByRole("button", { name: "Schedule publication" }));
  expect(submit).toHaveBeenCalledWith({ post, placements: [{ telegramChannelId: "a", scheduledAt: "2027-10-31T00:30:00.000Z" }] });
});
