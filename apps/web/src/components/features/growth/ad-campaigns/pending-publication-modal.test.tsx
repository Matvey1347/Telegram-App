import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import "@/components/ui/v2/dialog-test";
import { renderWithI18n } from "@/test/render-with-i18n";
import { PendingPublicationModal } from "./pending-publication-modal";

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
  renderWithI18n(<PendingPublicationModal plan={plan} pending={pending} timezone="UTC" onClose={vi.fn()} onSubmit={submit} />);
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
