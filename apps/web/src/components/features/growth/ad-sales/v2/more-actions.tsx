"use client";

import { BarChart3, Pencil, Send, Trash2 } from "lucide-react";
import Link from "@/components/navigation/link";
import { useState } from "react";
import { StepFold, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { publicWebEnvironment } from "@/config/public-env";
import { telegramAdSalesApi } from "@/lib/api";
import { useDealText } from "../../use-deal-text";
import { useSendPublicationConfirmation } from "../../use-send-publication-confirmation";
import { AdSaleDealPlacementActions } from "../ad-sale-deal-placement-actions";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { useDeletePublications } from "../deal-placements";
import { AskWindow } from "./ask-window";
import { canCancelPlacement } from "./placement-stage";

/** «Ещё действия»: what is needed rarely, one row each; what cannot be undone is red and asks first. */
export function MoreActions({ overview, canEdit, onEdit }: { overview: DealOverviewProps; canEdit: boolean; onEdit?: () => void }) {
  const { t } = useDealText();
  const { sale, saving, onDeleteSale } = overview;
  const [asking, setAsking] = useState<"publications" | "deal" | null>(null);
  const confirmation = useSendPublicationConfirmation(telegramAdSalesApi.sendToBot);
  const publications = useDeletePublications(sale, overview.onAction);
  const posts = sale.placements.filter((placement) => canCancelPlacement(placement) && placement.managedPostId).length;
  const operator = publicWebEnvironment.liveMode === "operator";
  const danger = (title: string) => <span className="text-rose-300">{title}</span>;
  if (!canEdit && !onDeleteSale && !sale.placements.length) return null;
  return <StepFold title={t("dealCard.more.title")}>
    {canEdit && onEdit && <StepRow avatar={<StepIcon Icon={Pencil} />} title={t("dealCard.more.edit")} onClick={onEdit} />}
    {canEdit && !sale.externalChannelOwner && operator && <AdSaleDealPlacementActions key={sale.id} sale={sale}
      productsByChannelId={overview.productsByChannelId} saving={saving} onApplyAll={overview.onApplyAll} drafts={overview.drafts}
      onSharedPost={overview.onSharedPost} onOperatorAction={overview.onAction} />}
    {canEdit && <StepRow avatar={<StepIcon Icon={Send} />} title={t("dealCard.more.confirm")} caption={t("dealCard.more.confirmHint")}
      disabled={confirmation.isPending} onClick={() => confirmation.mutate(sale.id)} />}
    {sale.placements.length > 0 && <Link href={`/ad-sales/campaigns/${encodeURIComponent(sale.id)}`} prefetch={false} target="_blank" rel="noopener"
      className="nx-line flex min-h-16 w-full items-center gap-3 border-b border-neutral-800 py-2.5 text-[15px] font-[600]">
      <StepIcon Icon={BarChart3} />{t("dealCard.more.campaign")}</Link>}
    {canEdit && publications.remove && <StepRow avatar={<StepIcon Icon={Trash2} />} title={danger(t("dealCard.deletePublications"))}
      caption={t("dealCard.more.publicationsHint", { count: posts })} disabled={saving || publications.deleting} onClick={() => setAsking("publications")} />}
    {onDeleteSale && <StepRow avatar={<StepIcon Icon={Trash2} />} title={danger(t("dealCard.more.delete"))} disabled={saving} onClick={() => setAsking("deal")} />}
    {asking === "publications" && publications.remove && <AskWindow title={t("dealCard.deletePublications")} text={t("dealCard.more.publicationsText")}
      onConfirm={publications.remove} onClose={() => setAsking(null)} />}
    {asking === "deal" && onDeleteSale && <AskWindow title={t("dealCard.more.delete")} text={t("dealCard.more.deleteText")}
      onConfirm={onDeleteSale} onClose={() => setAsking(null)} />}
  </StepFold>;
}
