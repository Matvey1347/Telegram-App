import { AdCampaignTrackingPage } from "@/components/features/growth/ad-sales/ad-campaign-tracking-page";

export default async function CampaignTrackingPage({
  params,
}: {
  params: Promise<{ saleId: string }>;
}) {
  const { saleId } = await params;
  return <AdCampaignTrackingPage saleId={saleId} />;
}
