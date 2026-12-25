import { AiAgentsPage } from "@/components/features/operations/ai/agents/ai-agents-page";
import { AiLimitsPage, AiSettingsPage } from "@/components/features/operations/ai/ai-section-pages";
import { AiUsagePage } from "@/components/features/operations/ai/ai-usage-page";
import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";
import { serverAppearance } from "@/lib/server-appearance";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  if ((await serverAppearance()).shown.design !== "v2") return redirectKeepingDesign("/ai/usage");

  const { tab } = await searchParams;
  if (tab === "limits") return <AiLimitsPage />;
  if (tab === "agents") return <AiAgentsPage />;
  if (tab === "settings") return <AiSettingsPage />;
  return <AiUsagePage />;
}
