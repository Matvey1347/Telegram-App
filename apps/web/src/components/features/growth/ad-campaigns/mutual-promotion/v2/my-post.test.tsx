import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { telegramPublicationSchedulesApi, type TelegramChannel } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import type { Exits } from "./exits";
import type { WizardBot } from "./post-dialogs";
import { PostStep, type PostMode } from "./post-step";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const channel = { id: "a", title: "Channel a" } as TelegramChannel;
const bot: WizardBot = { connected: true, importStatus: () => "idle", sendStatus: "idle", error: "", take: vi.fn(), cancel: vi.fn(), send: vi.fn() };
const settings = (date: string) => ({ formatIds: {}, times: { a: "10:00" }, dates: { a: date } });
const slot = (date: string, time: string, state: "AVAILABLE" | "OCCUPIED", postTitle?: string) =>
  ({ slotId: date + time, scheduledAt: `${date}T${time}:00.000Z`, title: "", kind: "AD" as const, time, timezone: "UTC", state, postTitle });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2030-01-10T08:00:00Z"), toFake: ["Date"] });
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({
    a: [slot("2030-01-11", "12:00", "AVAILABLE"), slot("2030-01-13", "12:00", "OCCUPIED", "Sample ad"), slot("2030-01-13", "20:00", "AVAILABLE")],
  } as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function show(mode: PostMode, text = "") {
  const spies = { onMode: vi.fn(), onExits: vi.fn() };
  const post = { ...emptyCrossPromotionPost(), text };
  const exits: Exits = { publisherIds: ["a"], date: "2030-01-11", time: "10:00", post, publisherSettings: settings("2030-01-11"),
    additionalPublisherPosts: [{ id: "second", post, settings: settings("2030-01-13") }] };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PostStep exits={exits} mode={mode} channel={channel} bot={bot} timezone="UTC" {...spies} />
  </QueryClientProvider>);
  return { ...spies, exits, applied: () => spies.onExits.mock.lastCall![0](exits) as Exits };
}

it("shows the saved slots of the day under the time of one more publication: a free one is chosen, a taken one is not", async () => {
  const user = userEvent.setup(), spies = show("later");
  const taken = await screen.findByRole("button", { name: /^12:00/ }), free = screen.getByRole("button", { name: /^20:00/ });
  expect(taken).toBeDisabled();
  expect(taken).toHaveTextContent("taken");
  expect(taken).toHaveAttribute("title", "Sample ad");
  expect(free).toHaveTextContent("free");
  await user.click(taken);
  expect(spies.onExits).not.toHaveBeenCalled();
  await user.click(free);
  expect(spies.applied().additionalPublisherPosts[0]).toMatchObject({ timeChosen: true, settings: { times: { a: "20:00" } } });
});

it("asks for no post title, names the post by its first line and keeps the bot button right under the preview", () => {
  const spies = show("write", "Old text");
  expect(screen.queryByText("Post title")).toBeNull();
  const send = screen.getByRole("button", { name: "Send to me in the bot" }), text = screen.getByText("Post text");
  expect(send.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText("Write or edit the Telegram post…"), { target: { value: "\nFirst line\nSecond line" } });
  expect(spies.applied().post).toMatchObject({ title: "First line", text: "\nFirst line\nSecond line" });
});
