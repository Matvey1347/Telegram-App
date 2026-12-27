import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { getCrmInboxFacets } from "@/lib/features/growth/crm-inbox-api";
import { useCrmStatusColumns } from "./use-crm-status-columns";

const design = vi.hoisted(() => ({ value: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: design.value } }) }));
vi.mock("@/lib/features/growth/crm-inbox-api", () => ({ getCrmInboxFacets: vi.fn() }));

const counts = { UNCLASSIFIED: 0, INTERESTED: 0, CLOSED: 0, HUMAN_REVIEW: 0, NO_REPLY: 0, SCHEDULED: 0, VIP: 0, VP: 0 };

function keys() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useCrmStatusColumns().map(({ key }) => key), { wrapper });
}

describe("useCrmStatusColumns", () => {
  beforeEach(() => {
    design.value = "v2";
    vi.mocked(getCrmInboxFacets).mockReset().mockResolvedValue({ total: 0, statuses: { ...counts, LEADS: 0 }, tags: [] });
  });

  it("offers «Заливы» in the new design once the API counts it", async () => {
    const view = keys();
    await waitFor(() => expect(view.result.current).toContain("LEADS"));
  });

  it("keeps the classic design without it and asks the API nothing", () => {
    design.value = "classic";
    expect(keys().result.current).not.toContain("LEADS");
    expect(getCrmInboxFacets).not.toHaveBeenCalled();
  });

  it("stays without it on an API that does not know the status", async () => {
    vi.mocked(getCrmInboxFacets).mockResolvedValue({ total: 0, statuses: counts as never, tags: [] });
    const view = keys();
    await waitFor(() => expect(getCrmInboxFacets).toHaveBeenCalled());
    expect(view.result.current).not.toContain("LEADS");
  });
});
