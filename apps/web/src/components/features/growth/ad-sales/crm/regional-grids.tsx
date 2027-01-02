"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { channelOptionIcon } from "@/components/ui/option-icon";
import { Select } from "@/components/ui/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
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
  // Deleting every channel of a grid leaves its empty record behind.
  const filled = grids.data.filter(grid => grid.entries.length);
  if (!filled.length) return null;
  return <section className="space-y-2">
    <h4 className="text-xs font-semibold text-neutral-400">{t("crmClients.regional.title")}</h4>
    {filled.map(grid => {
      const main = grid.entries.find(entry => entry.isPrimary);
      const unverified = grid.entries.filter(entry => entry.verificationStatus === "unknown").length;
      return <div key={grid.id} className="space-y-2 rounded-lg border border-neutral-800 p-3">
        {canEdit ? <StepField label={t("crmClients.regional.main")} plain>
          <Select aria-label={t("crmClients.regional.main")} value={main?.channelId} disabled={setPrimary.isPending}
            onChange={event => setPrimary.mutate({ gridId: grid.id, channelId: event.target.value })}>
            {grid.entries.map(entry => <option key={entry.id} value={entry.channelId} {...channelOptionIcon(entry.channel)}
              disabled={Boolean(entry.channel.archivedAt || entry.link.archivedAt)}>{entry.region}</option>)}
          </Select>
        </StepField> : main && <p className="text-sm">{t("crmClients.regional.main")}: {main.region}</p>}
        <ul className="flex flex-wrap gap-1.5">{grid.entries.map(entry => <li key={entry.id} title={entry.channel.title}
          className="max-w-full rounded-full bg-neutral-800 px-2.5 py-1 text-[13px] wrap-anywhere">{entry.region}</li>)}</ul>
        {unverified > 0 && <p className="text-xs text-neutral-500">{t("crmClients.links.unverified")}: {unverified}</p>}
      </div>;
    })}
    {setPrimary.isError && <p role="alert" className="text-xs text-amber-200">{t("crmClients.links.failed")}</p>}
  </section>;
}
