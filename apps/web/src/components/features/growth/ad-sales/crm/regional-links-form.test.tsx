import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { RegionalLinksForm } from "./regional-links-form";

const add = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: { createRegionalLink: add } }));

it("previews a pasted list and reports a link to another channel", async () => {
  add.mockResolvedValue({ state: "mismatch" });
  render(<StrictMode><QueryClientProvider client={new QueryClient()}>
    <RegionalLinksForm advertiserId="client" channelId="channel" existingUrls={[]} />
  </QueryClientProvider></StrictMode>);
  fireEvent.change(screen.getByLabelText("Regional links"), { target: { value: "Kyiv - t.me/+SyntheticHash1\ninvalid" } });
  expect(screen.getByText(/Kyiv ·/)).toBeInTheDocument();
  expect(screen.getByText("invalid")).toBeInTheDocument();
  expect(add).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add links" }));
  await waitFor(() => expect(screen.getByText(/another channel/)).toBeInTheDocument());
  expect(add).toHaveBeenCalledWith("client", { channelId: "channel", name: "Kyiv", url: "t.me/+SyntheticHash1" });
});

it("pauses on a busy account and resumes without calling it early", async () => {
  add.mockReset().mockResolvedValueOnce({ state: "wait", retryAfterSeconds: 1 })
    .mockResolvedValueOnce({ state: "added", verification: "unknown" });
  render(<QueryClientProvider client={new QueryClient()}>
    <RegionalLinksForm advertiserId="client" channelId="channel" existingUrls={[]} />
  </QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Regional links"), { target: { value: "Kyiv - t.me/+SyntheticHash2" } });
  fireEvent.click(screen.getByRole("button", { name: "Add links" }));
  const resume = await screen.findByRole("button", { name: "Continue" });
  expect(resume).toBeDisabled();
  expect(add).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(resume).toBeEnabled(), { timeout: 2500 });
  fireEvent.click(resume);
  await waitFor(() => expect(screen.getByText(/Not verified/)).toBeInTheDocument());
  expect(add).toHaveBeenCalledTimes(2);
});
