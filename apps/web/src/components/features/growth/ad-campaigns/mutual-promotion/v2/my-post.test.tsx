import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { telegramPublicationSchedulesApi, type TelegramChannel } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { emptyCrossPromotionPost } from "../../cross-promotion-plan-draft";
import type { Exits } from "./exits";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { PublicationRows } from "./publication-rows";

vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
const channel = { id: "a", title: "Channel a" } as TelegramChannel;
const bot: PostChoiceBot = { connected: true, username: "sys_bot", waitingFor: "", take: vi.fn(), cancel: vi.fn(), status: () => ({ state: "idle", failed: false, notListening: false }) };
const settings = (date: string) => ({ formatIds: { a: "a72" }, times: { a: "10:00" }, dates: { a: date } });
const slot = (date: string, time: string, state: "AVAILABLE" | "OCCUPIED", postTitle?: string) =>
  ({ slotId: date + time, scheduledAt: `${date}T${time}:00.000Z`, title: "", kind: "AD" as const, time, timezone: "UTC", state, postTitle });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2030-01-10T08:00:00Z"), toFake: ["Date"] });
  vi.spyOn(telegramPublicationSchedulesApi, "occurrencesByChannels").mockResolvedValue({
    a: [slot("2030-01-11", "12:00", "AVAILABLE"), slot("2030-01-13", "12:00", "OCCUPIED", "Sample ad"), slot("2030-01-13", "20:00", "AVAILABLE")],
  } as never);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function show(text = "", props: Partial<PostChoiceBot> = {}, planned = false) {
  const spies = { onExits: vi.fn() };
  const post = { ...emptyCrossPromotionPost(), text }, format = (id: string, name: string) => ({ id, name }) as TelegramAdProduct;
  const exits: Exits = { publisherIds: ["a"], date: "2030-01-11", time: "10:00", post, publisherSettings: settings("2030-01-11"),
    additionalPublisherPosts: [{ id: "second", post: emptyCrossPromotionPost(), settings: settings("2030-01-13") }] };
  renderWithI18n(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PublicationRows exits={exits} channels={[channel]} products={{ a: [format("a24", "1/24"), format("a72", "1/72")] }} bot={{ ...bot, ...props }} timezone="UTC" planned={planned} {...spies} />
  </QueryClientProvider>);
  return { ...spies, exits, applied: () => spies.onExits.mock.lastCall![0](exits) as Exits };
}

const row = (number: number) => within(screen.getByRole("region", { name: `Publication ${number}` }));

it("shows a row with its day, time and format for every chosen day, closed until it is tapped", async () => {
  const user = userEvent.setup(), spies = show();
  expect(row(1).getByRole("button", { name: /^Publication 1/ })).toHaveTextContent("Fri 11 Jan 10:00 · 1/72");
  expect(row(2).getByRole("button", { name: /^Publication 2/ })).toHaveTextContent("Sun 13 Jan 10:00 · 1/72");
  expect(screen.queryByLabelText(/^Time: Publication/)).toBeNull();
  expect(screen.queryByRole("radio")).toBeNull();
  await user.click(row(1).getByRole("button", { name: /^Publication 1/ }));
  await user.click(within(row(1).getByRole("group", { name: "Format: Publication 1" })).getByRole("button", { name: "1/24" }));
  // The first publication is changed the same way as any other, and alone.
  expect(spies.applied()).toMatchObject({ publisherSettings: { formatIds: { a: "a24" } }, additionalPublisherPosts: [{ settings: { formatIds: { a: "a72" } } }] });
  await user.click(screen.getByRole("button", { name: "Remove: Publication 1" }));
  expect(spies.applied()).toMatchObject({ date: "2030-01-13", main: { id: "second" }, additionalPublisherPosts: [] });
});

it("asks for the post of each placement separately and can take one already written", async () => {
  const user = userEvent.setup(), spies = show("Ready text");
  await user.click(row(2).getByRole("button", { name: /^Add the post for this placement/ }));
  expect(row(1).queryByRole("radio")).toBeNull();
  expect(row(2).getAllByRole("radio").map((option) => option.textContent)).toEqual([expect.stringContaining("From the bot"), expect.stringContaining("Write here"), expect.stringContaining("Add later")]);
  await user.click(row(2).getByRole("button", { name: "Get the post from the bot" }));
  expect(bot.take).toHaveBeenCalledWith("second");
  await user.click(row(2).getByRole("radio", { name: /Add later/ }));
  expect(spies.applied().additionalPublisherPosts[0].answer?.source).toBe("later");
  await user.click(row(2).getByRole("button", { name: "Take the post: Publication 1" }));
  expect(spies.applied().additionalPublisherPosts[0]).toMatchObject({ post: { text: "Ready text" }, answer: { source: "write" } });
});

it("adds one more publication on the day after the last one, without a post", async () => {
  const user = userEvent.setup(), spies = show("Text");
  await user.click(screen.getByRole("button", { name: /Add one more post/ }));
  expect(spies.applied().additionalPublisherPosts[1]).toMatchObject({ post: { text: "" }, settings: { dates: { a: "2030-01-14" }, times: { a: "10:00" }, formatIds: { a: "a72" } } });
});

it("shows the saved slots of the day under the time of one more publication: a free one is chosen, a taken one is not", async () => {
  const user = userEvent.setup(), spies = show();
  await user.click(row(2).getByRole("button", { name: /^Publication 2/ }));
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

it("asks for no post title, names the post by its first line and keeps the bot button right under the preview", async () => {
  const user = userEvent.setup(), spies = show("Old text");
  await user.click(row(1).getByRole("button", { name: /^The partner post/ }));
  expect(screen.queryByText("Post title")).toBeNull();
  const send = screen.getByRole("button", { name: "Send to my bot chat" }), text = screen.getByText("Post text");
  expect(send.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText("Post text"), { target: { value: "\nFirst line\nSecond line" } });
  expect(spies.applied().post).toMatchObject({ title: "First line", text: "\nFirst line\nSecond line" });
});

it("says which publication waits for the bot, also after it was left for later", () => {
  show("", { waitingFor: "second" });
  expect(row(1).getByRole("button", { name: /^Add the post/ })).toHaveTextContent("no post yet");
  expect(row(2).getByRole("button", { name: /^Add the post/ })).toHaveTextContent("waiting for the bot");
});

it("does not offer to leave a post of a planned promotion for later", async () => {
  const user = userEvent.setup();
  show("Text", {}, true);
  await user.click(row(1).getByRole("button", { name: /^The partner post/ }));
  expect(row(1).getAllByRole("radio").map((option) => option.textContent)).toEqual([expect.stringContaining("From the bot"), expect.stringContaining("Write here")]);
});
