import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RegionalGrids } from "./regional-grids";

const api = vi.hoisted(() => ({ listRegionalGrids: vi.fn(), setRegionalGridPrimary: vi.fn() }));
vi.mock("@/lib/api", () => ({ telegramAdSalesApi: api }));

it("lets an editor select a different primary channel in a saved grid", async () => {
  api.listRegionalGrids.mockResolvedValue([{ id: "grid", entries: [
    { id: "one", channelId: "kyiv", region: "Київ", isPrimary: true, verificationStatus: "match", channel: { title: "Репортёр Київ", archivedAt: null }, link: { url: "t.me/kyiv", archivedAt: null } },
    { id: "two", channelId: "sumy", region: "Суми", isPrimary: false, verificationStatus: "unknown", channel: { title: "Репортёр Суми", archivedAt: null }, link: { url: "t.me/sumy", archivedAt: null } },
  ] }]);
  api.setRegionalGridPrimary.mockResolvedValue({});
  render(<QueryClientProvider client={new QueryClient()}><RegionalGrids advertiserId="client" canEdit /></QueryClientProvider>);
  const main = await screen.findByRole("button", { name: /Main channel/ });
  expect(main).toHaveTextContent("Київ");
  expect(screen.getAllByRole("listitem").map(item => item.textContent)).toEqual(["Київ", "Суми"]);
  fireEvent.click(main);
  fireEvent.click(await screen.findByRole("option", { name: "Суми" }));
  await waitFor(() => expect(api.setRegionalGridPrimary).toHaveBeenCalledWith("client", "grid", "sumy"));
  expect(screen.getByText("Not verified: 1")).toBeInTheDocument();
});

it("shows nothing for a grid whose channels were all deleted", async () => {
  api.listRegionalGrids.mockResolvedValue([{ id: "empty", entries: [] }]);
  const client = new QueryClient();
  const { container } = render(<QueryClientProvider client={client}><RegionalGrids advertiserId="emptied" canEdit /></QueryClientProvider>);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(client.getQueryCache().getAll()[0].state.status).toBe("success");
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});
