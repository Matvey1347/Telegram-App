import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdCampaign } from "@/lib/api";
import { render } from "@testing-library/react";
import { I18nProvider } from "@/providers/i18n-provider";
import english from "@/i18n/locales/en/ad-sales/common";
import russian from "@/i18n/locales/ru/ad-sales/common";
import { CampaignInviteLinkHistoryModal } from "./campaign-invite-link-history-modal";

describe("CampaignInviteLinkHistoryModal", () => {
  it.each([
    { locale: "en", catalog: english, heading: "Invite links breakdown", counts: /current 4\s*\/\s*peak 7/i },
    { locale: "ru", catalog: russian, heading: "Данные по пригласительным ссылкам", counts: /сейчас 4\s*\/\s*пик 7/i },
  ] as const)("shows localized invite-link history including pending requests in $locale", ({ locale, catalog, heading, counts }) => {
    const summary = {
      currentJoinedCount: 0,
      currentRequestedCount: 4,
      currentTotalAttributed: 4,
      peakJoinedCount: 0,
      peakRequestedCount: 7,
      peakTotalAttributed: 7,
      drawdownFromPeak: 3,
      drawdownPercent: 42.9,
      hasHighDropoff: true,
    };
    const campaign = {
      id: "campaign-1",
      title: "Pending-only campaign",
      telegramChannelId: "channel-1",
      inviteLinkHistory: {
        campaign: { id: "campaign-1", title: "Pending-only campaign" },
        inviteLinks: [
          {
            id: "link-1",
            name: "Pending link",
            url: "https://t.me/+test",
            joinedCount: 0,
            requestedCount: 4,
            isRevoked: false,
            summary,
          },
        ],
        points: [],
        summary: { ...summary, inviteLinksCount: 1 },
      },
    } as unknown as AdCampaign;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <I18nProvider initialLocale={locale} preloadedCatalogs={{ "ad-sales/common": catalog }}>
        <QueryClientProvider client={queryClient}>
          <CampaignInviteLinkHistoryModal campaign={campaign} onClose={() => {}} />
        </QueryClientProvider>
      </I18nProvider>,
    );

    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByText(counts)).toBeInTheDocument();
  });
});
