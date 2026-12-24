import { AiLimitsPage } from "@/components/features/operations/ai/ai-section-pages";
import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";
import { serverAppearance } from "@/lib/server-appearance";

/** The classic design shows the limit on the spending page. */
export default async function Page() {
  if ((await serverAppearance()).shown.design !== "v2") await redirectKeepingDesign("/ai/usage");
  return <AiLimitsPage />;
}
