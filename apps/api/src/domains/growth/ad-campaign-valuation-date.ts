export function adCampaignValuationDate(campaign: {
  placementDate?: Date | null;
  startedAt?: Date | null;
  createdAt: Date;
}) {
  return campaign.placementDate ?? campaign.startedAt ?? campaign.createdAt;
}
