import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";

export default async function MutualPromotionPage() {
  await redirectKeepingDesign("/ad-campaigns?section=mutual-promotion");
}
