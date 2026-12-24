import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrmClientViews } from "./crm-client-views";

const navigation = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigation.query),
  usePathname: () => "/ad-sales",
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("./crm-contact-list", () => ({
  CrmContactList: ({ view }: { view: string }) => <p>Clients: {view}</p>,
}));
vi.mock("./leads/lead-discovery-page", () => ({
  LeadDiscoveryPage: () => <input aria-label="Search sources" />,
}));

describe("client views", () => {
  beforeEach(() => { navigation.query = ""; });
  it("switches views while preserving the advertiser search", () => {
    render(<CrmClientViews canViewContacts canViewLeads />);
    expect(screen.getByText("Clients: board")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /cards/i }));
    expect(screen.getByText("Clients: cards")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /advertiser search/i }));
    fireEvent.change(screen.getByLabelText("Search sources"), { target: { value: "sample" } });
    fireEvent.click(screen.getByRole("button", { name: /board/i }));
    fireEvent.click(screen.getByRole("button", { name: /advertiser search/i }));
    expect(screen.getByLabelText("Search sources")).toHaveValue("sample");
  });
  it("opens search for a leads-only user without exposing contacts", () => {
    navigation.query = "view=leads";
    render(<CrmClientViews canViewContacts={false} canViewLeads />);
    expect(screen.getByLabelText("Search sources")).toBeVisible();
    expect(screen.queryByText(/Clients:/)).toBeNull();
  });
});
