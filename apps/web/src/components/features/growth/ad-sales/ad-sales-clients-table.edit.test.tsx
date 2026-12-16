import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { AdSalesClientsTable } from "./ad-sales-clients-table";

const client = {
  id: "c1",
  displayName: "Advertiser",
  companyName: "Acme",
  telegramUsername: null,
  description: "old",
  phone: null,
  email: null,
  website: null,
  status: "LEAD",
  revenueByCurrency: [],
  averageOrderValueByCurrency: [],
  nextOpenTask: null,
  lostReason: null,
  lostAt: null,
} as never;

function open(onUpdateClient: (id: string, payload: Record<string, unknown>) => Promise<unknown>) {
  renderWithProviders(
    <AdSalesClientsTable clients={[client]} overdueTaskCount={0} onOpenOrders={vi.fn()} onUpdateClient={onUpdateClient} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit Advertiser" }));
}

describe("client edit modal", () => {
  it("shows the body loader with a disabled footer, then closes with one alert", async () => {
    let release: () => void = () => undefined;
    const onUpdate = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    open(onUpdate);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "new text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText(/saving/i)).toBeNull();
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onUpdate).toHaveBeenCalledWith("c1", expect.objectContaining({ description: "new text" }));
    expect(screen.getByText("Client saved.")).toBeInTheDocument();
  });

  it("keeps the modal open with the typed data and no loader when saving fails", async () => {
    const onUpdate = vi.fn().mockRejectedValue(new Error("Server said no"));
    open(onUpdate);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Server said no")).toBeInTheDocument());
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue("typed");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
