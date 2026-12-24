import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";
import { financeBotAdminHref } from "@/components/features/telegram/telegram-bots/finance/finance-bot-admin-routes";

export default async function FinanceBotAdminPage({
  params,
  searchParams,
}: {
  params: Promise<{ botId: string }>;
  searchParams: Promise<{ environment?: string }>;
}) {
  const [{ botId }, { environment }] = await Promise.all([params, searchParams]);
  await redirectKeepingDesign(financeBotAdminHref(botId, "overview", environment));
}
