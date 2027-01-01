import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { LeadRotationList } from "./lead-rotation";

it("selects a client and a channel, and reveals extra channels", () => {
  const choose = vi.fn();
  const channels = ["First", "Second", "Third", "Fourth"].map((title, index) => ({ id: String(index), title, photoUrl: null, link: { id: `link${index}`, url: "https://t.me/example" }, lastUsedAt: null, plannedAt: null }));
  const client = { id: "client", displayName: "Alice", telegramUsername: "alice", photoUrl: null, totalSalesCount: 0, leadConfiguration: { hasChannel: true, hasPrice: true }, channels };
  renderWithI18n(<LeadRotationList clients={[client]} selectedId={null} choose={choose} />);
  expect(screen.queryByRole("button", { name: /Fourth/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /1 more/ }));
  fireEvent.click(screen.getByRole("button", { name: /Fourth/ }));
  expect(choose).toHaveBeenCalledWith(client, channels[3]);
});

it("puts the clients that are not configured last and keeps the order of the others", () => {
  const client = (displayName: string, hasChannel: boolean, hasPrice: boolean) =>
    ({ id: displayName, displayName, telegramUsername: null, photoUrl: null, totalSalesCount: 0, leadConfiguration: { hasChannel, hasPrice }, channels: [] });
  renderWithI18n(<LeadRotationList selectedId={null} choose={vi.fn()} clients={[
    client("No channel", false, true), client("Ready 2", true, true), client("No price", true, false), client("Ready 1", true, true)]} />);
  expect(screen.getAllByText(/^(Ready|No) (\d|channel|price)$/).map(item => item.textContent)).toEqual(["Ready 2", "Ready 1", "No channel", "No price"]);
});
