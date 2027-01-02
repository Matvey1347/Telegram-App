import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadPreparationApi } from "@/lib/features/growth/lead-preparation-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { LeadCandidates } from "./lead-candidates";
import { LeadSources } from "./lead-sources";
import { candidateFixture, leadConfig, sourceFixture } from "./lead-fixtures.test-support";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/ad-sales/leads",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/providers/workspace-jobs-provider", () => ({ useWorkspaceJobs: () => ({ track: vi.fn() }) }));

const mount = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLocale="ru">{node}</I18nProvider>
    </QueryClientProvider>,
  );
beforeEach(() => vi.restoreAllMocks());

describe("clients found by the search agent", () => {
  it("shows the side and the product in the list, and nothing for other leads", async () => {
    vi.spyOn(leadPreparationApi, "queue").mockResolvedValue({
      items: [
        { ...candidateFixture(1), audience: "INTERNAL", productName: "Канал о финансах" },
        { ...candidateFixture(2), audience: "EXTERNAL", productName: null },
        candidateFixture(3),
      ],
      hasMore: false,
      nextCursor: null,
    });
    mount(<LeadCandidates workspace="workspace-one" canReview />);
    expect(await screen.findByText("Внутренний")).toBeTruthy();
    expect(screen.getByText("Рекламирует: Канал о финансах")).toBeTruthy();
    expect(screen.getAllByText("Внешний")).toHaveLength(1);
    expect(screen.getAllByText(/^Рекламирует:/)).toHaveLength(1);
  });

  it("says that the agent checks the place and when it comes back", async () => {
    vi.spyOn(leadDiscoveryApi, "sources").mockResolvedValue({
      items: [{
        ...sourceFixture(1),
        addedVia: "AGENT",
        accountId: null,
        channelId: null,
        monitoringState: "PAUSED",
        searchCheckedAt: "2027-01-02T10:00:00Z",
        searchNextAt: "2027-01-04T10:00:00Z",
      }],
      hasMore: false,
      nextCursor: null,
    });
    mount(<LeadSources workspace="workspace-one" config={leadConfig} />);
    expect(await screen.findByText("Проверяет агент")).toBeTruthy();
    expect(screen.getByText("Агент проверил: 02.01.2027, следующий раз: 04.01.2027")).toBeTruthy();
  });
});
