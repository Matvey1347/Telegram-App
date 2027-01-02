import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { RegionalChannelsForm } from "./regional-channels-form";
import { regionalPaste, regionalPasteNames } from "./regional-paste.fixture";

const api = vi.hoisted(() => ({
  createRegionalGridDraft: vi.fn(), inspectRegionalChannel: vi.fn(), finalizeRegionalGrid: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: api }));

beforeEach(() => window.localStorage.clear());

it("resolves a pasted link and lets the user edit its region before saving", async () => {
  api.createRegionalGridDraft.mockResolvedValue({ id: "draft" });
  api.inspectRegionalChannel.mockResolvedValue({ state: "unknown", title: "Репортёр Київ", entryId: "entry" });
  api.finalizeRegionalGrid.mockResolvedValue({ id: "grid" });
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "https://t.me/kyiv_channel" } });
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  const region = await screen.findByLabelText("Region 1");
  expect(screen.queryByLabelText("Channel name 1")).toBeNull();
  expect(api.finalizeRegionalGrid).not.toHaveBeenCalled();
  fireEvent.change(region, { target: { value: "Київ" } });
  fireEvent.click(screen.getByRole("button", { name: "Save grid" }));
  await waitFor(() => expect(api.finalizeRegionalGrid).toHaveBeenCalledWith("client", "draft", [
    { entryId: "entry", title: "Репортёр Київ", region: "Київ" },
  ], 0));
});

it("waits for Telegram before retrying instead of saving the unverified batch", async () => {
  api.createRegionalGridDraft.mockReset().mockResolvedValue({ id: "draft" });
  api.inspectRegionalChannel.mockReset().mockResolvedValueOnce({ state: "flood", retryAfterSeconds: 1 })
    .mockResolvedValueOnce({ state: "unknown", title: "Київ", entryId: "entry" });
  api.finalizeRegionalGrid.mockReset();
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "https://t.me/kyiv_channel" } });
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  const resume = await screen.findByRole("button", { name: "Continue" });
  expect(resume).toBeDisabled();
  expect(api.inspectRegionalChannel).toHaveBeenCalledTimes(1);
  expect(api.finalizeRegionalGrid).not.toHaveBeenCalled();
  await waitFor(() => expect(resume).toBeEnabled(), { timeout: 2500 });
  fireEvent.click(resume);
  await screen.findByLabelText("Region 1");
  expect(api.inspectRegionalChannel).toHaveBeenCalledTimes(2);
});

it("marks a previously saved link for reuse rather than excluding it", () => {
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} existingUrls={["t.me/kyiv_channel"]} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "https://t.me/kyiv_channel" } });
  expect(screen.getByText(/Already saved; will reuse/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Check channels" })).toBeEnabled();
});

it("keeps an unfinished pasted list as a workspace draft", async () => {
  const provider = () => <QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>;
  const first = render(provider());
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "https://t.me/kyiv_channel" } });
  await waitFor(() => expect(window.localStorage.length).toBeGreaterThan(0));
  first.unmount();
  render(provider());
  fireEvent.click(await screen.findByRole("button", { name: /^Continue draft/ }));
  expect(screen.getByLabelText("Regional channels")).toHaveValue("https://t.me/kyiv_channel");
});

it("restores an edited region after checking the resumed list again", async () => {
  api.createRegionalGridDraft.mockReset().mockResolvedValue({ id: "draft" });
  api.inspectRegionalChannel.mockReset().mockResolvedValue({ state: "unknown", title: "Репортёр Київ", entryId: "entry" });
  const provider = () => <QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>;
  const first = render(provider());
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "https://t.me/kyiv_channel" } });
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  fireEvent.change(await screen.findByLabelText("Region 1"), { target: { value: "Київ" } });
  await waitFor(() => expect(Object.values(window.localStorage).join(" ")).toContain("Київ"));
  first.unmount();
  render(provider());
  fireEvent.click(await screen.findByRole("button", { name: /^Continue draft/ }));
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  expect(await screen.findByLabelText("Region 1")).toHaveValue("Київ");
});

it("suggests the pasted name as the region and saves the Telegram title", async () => {
  api.createRegionalGridDraft.mockReset().mockResolvedValue({ id: "draft" });
  api.inspectRegionalChannel.mockReset().mockResolvedValue({ state: "unknown", title: "Івано - Франківськ | Репортер", entryId: "entry" });
  api.finalizeRegionalGrid.mockReset().mockResolvedValue({ id: "grid" });
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "Івано-Франківськ - https://t.me/+Abcdefgh" } });
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  expect(await screen.findByLabelText("Region 1")).toHaveValue("Івано-Франківськ");
  fireEvent.click(screen.getByRole("button", { name: "Save grid" }));
  await waitFor(() => expect(api.finalizeRegionalGrid).toHaveBeenCalledWith("client", "draft", [
    { entryId: "entry", title: "Івано - Франківськ | Репортер", region: "Івано-Франківськ" },
  ], 0));
});

it("lists the channels of a whole message and names the lines it skips", () => {
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>);
  const field = screen.getByLabelText("Regional channels");
  expect(field.closest(".nx-box")).not.toBeNull();
  fireEvent.change(field, { target: { value: regionalPaste } });
  expect(screen.getByRole("status")).toHaveTextContent("Channels found: 24");
  expect(screen.getAllByRole("listitem").map(item => item.textContent)).toEqual(regionalPasteNames);
  expect(screen.getByText(/^Skipped, no link: /)).toHaveTextContent("Посилань: 24 / 24");
});

it("names the channel a wrong link leads to and lets the list be corrected", async () => {
  api.createRegionalGridDraft.mockReset().mockResolvedValue({ id: "draft" });
  api.inspectRegionalChannel.mockReset().mockResolvedValue({ state: "mismatch", title: "Суми | Репортер" });
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "Полтава - https://t.me/+Abcdefgh" } });
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  expect(await screen.findByText("Link leads to another channel: Суми | Репортер")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Change the list" }));
  expect(screen.getByLabelText("Regional channels")).toHaveValue("Полтава - https://t.me/+Abcdefgh");
});

it("saves the chosen main channel", async () => {
  api.createRegionalGridDraft.mockReset().mockResolvedValue({ id: "draft" });
  api.inspectRegionalChannel.mockReset().mockImplementation(async (_client: string, _draft: string, { title }: { title: string }) =>
    ({ state: "unknown", title: `${title} | Репортер`, entryId: title }));
  api.finalizeRegionalGrid.mockReset().mockResolvedValue({ id: "grid" });
  render(<QueryClientProvider client={new QueryClient()}><RegionalChannelsForm advertiserId="client" footer={document.body} onDone={() => {}} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "Київ - t.me/+Abcdefgh | Одеса - t.me/+Ijklmnop" } });
  fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
  fireEvent.click(await screen.findByRole("button", { name: /Main channel/ }, { timeout: 2500 }));
  fireEvent.click(await screen.findByRole("option", { name: "Одеса" }));
  fireEvent.click(screen.getByRole("button", { name: "Save grid" }));
  await waitFor(() => expect(api.finalizeRegionalGrid).toHaveBeenCalledWith("client", "draft", [
    { entryId: "Київ", title: "Київ | Репортер", region: "Київ" }, { entryId: "Одеса", title: "Одеса | Репортер", region: "Одеса" },
  ], 1));
});
