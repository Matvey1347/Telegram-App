import { describe, expect, it } from "vitest";
import {
  displayCampaignTitle,
  displayCampaignTitleWithDate,
} from "./campaign-display-title";

describe("campaign title presentation", () => {
  const campaign = {
    title: "Telegram ad campaign: 2026-09-09 | Autumn placement",
    createdAt: "2026-09-09T12:00:00",
    advertisingChannels: [
      { id: "source-a", title: "First source" },
      { id: "source-b", title: "Second source" },
    ],
  };

  it("shows the date once and includes the template date when provided", () => {
    expect(displayCampaignTitleWithDate(campaign)).toBe(
      "2026-09-09 | Autumn placement",
    );
    expect(
      displayCampaignTitleWithDate({
        ...campaign,
        customTitleTemplate: "Autumn [date]",
      }),
    ).toBe("Autumn 2026-09-09");
  });

  it("uses UTC in campaign details and accepts an invalid stored date", () => {
    expect(
      displayCampaignTitle(
        { ...campaign, placementDate: "2026-09-10T00:30:00+02:00" },
        "utc",
      ),
    ).toBe("Autumn placement");
    expect(
      displayCampaignTitle(
        { ...campaign, title: "Campaign 2026-09-09", placementDate: "invalid" },
        "utc",
      ),
    ).toBe("First source | Second source");
  });

  it("keeps the literal placement date in hypotheses and the local date in the campaign table", () => {
    const placementDate = "2026-09-10T00:30:00+14:00";
    const localDate = new Intl.DateTimeFormat("sv-SE").format(
      new Date(placementDate),
    );
    const offsetCampaign = {
      ...campaign,
      title: "Autumn placement",
      placementDate,
    };

    expect(displayCampaignTitleWithDate(offsetCampaign)).toBe(
      `${localDate} | Autumn placement`,
    );
    expect(displayCampaignTitleWithDate(offsetCampaign, "prefix")).toBe(
      "2026-09-10 | Autumn placement",
    );
  });
});
