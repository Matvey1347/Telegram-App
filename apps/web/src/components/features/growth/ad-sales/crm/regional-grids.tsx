"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { clientRegionalGridsKey, useLinkText } from "./crm-client-link-text";

export function RegionalGrids({ advertiserId, canEdit }: { advertiserId: string; canEdit: boolean }) {
  const { t } = useLinkText();
  const queryClient = useQueryClient();
  const key = clientRegionalGridsKey(advertiserId);
  const grids = useQuery({ queryKey: key, queryFn: () => telegramAdSalesApi.listRegionalGrids(advertiserId), staleTime: 60_000, retry: false });
  const setPrimary = useMutation({
    mutationFn: ({ gridId, channelId }: { gridId: string; channelId: string }) => telegramAdSalesApi.setRegionalGridPrimary(advertiserId, gridId, channelId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  if (grids.isPending) return null;
  if (grids.isError) return <p role="alert" className="text-xs text-amber-200">{t("crmClients.links.loadFailed")}</p>;
  if (!grids.data.length) return null;
  return <section className="space-y-2">
    <h4 className="text-xs font-semibold text-neutral-400">{t("crmClients.regional.title")}</h4>
    {grids.data.map(grid => <ul key={grid.id} className="space-y-1 rounded-lg border border-neutral-800 p-2">
      {grid.entries.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="min-w-0 break-words">{entry.region} · {entry.channel.title}{entry.verificationStatus === "unknown" ? ` · ${t("crmClients.links.unverified")}` : ""}</span>
        {entry.isPrimary ? <span className="text-xs text-neutral-400">{t("crmClients.links.primary")}</span> : canEdit && <Button type="button" variant="secondary" className="max-w-full !whitespace-normal break-all text-left"
          disabled={setPrimary.isPending || Boolean(entry.channel.archivedAt || entry.link.archivedAt)}
          onClick={() => setPrimary.mutate({ gridId: grid.id, channelId: entry.channelId })}>{t("crmClients.regional.choosePrimary", { name: entry.region })}</Button>}
      </li>)}
    </ul>)}
    {setPrimary.isError && <p role="alert" className="text-xs text-amber-200">{t("crmClients.links.failed")}</p>}
  </section>;
}
