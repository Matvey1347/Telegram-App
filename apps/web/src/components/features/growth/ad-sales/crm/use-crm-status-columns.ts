import { useQuery } from "@tanstack/react-query";
import { getCrmInboxFacets } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useAppearance } from "@/providers/appearance-provider";
import { crmStatusColumns } from "./crm-status-presentation";

/**
 * The statuses a client can be filtered by and moved to. «Заливы» belongs to the
 * new design and to an API that counts it: an older one rejects the filter.
 */
export function useCrmStatusColumns() {
  const v2 = useAppearance().appearance.design === "v2";
  const facets = useQuery({ queryKey: telegramCrmKeys.inboxFacets(), queryFn: ({ signal }) => getCrmInboxFacets(signal), enabled: v2, staleTime: 60_000 });
  return v2 && facets.data?.statuses.LEADS !== undefined
    ? crmStatusColumns
    : crmStatusColumns.filter(({ key }) => key !== "LEADS");
}
