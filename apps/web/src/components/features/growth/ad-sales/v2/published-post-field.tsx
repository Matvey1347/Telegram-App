"use client";

import { useEffect, useState } from "react";
import { Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { useDealText } from "../../use-deal-text";
import type { PlacementPostOption } from "../ad-sales-sale-detail-editors";

export type PublishedPost = { telegramPostId?: string; telegramPostUrl?: string };

/** A post that has already gone out: one of the channel, or a link to it. The last answer is the one that counts. */
export function PublishedPostField({ value, onLoad, onChange }: { value: PublishedPost; onLoad: () => Promise<PlacementPostOption[]>; onChange: (value: PublishedPost) => void }) {
  const { t } = useDealText();
  const [posts, setPosts] = useState<PlacementPostOption[] | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    onLoad().then(items => { if (current) setPosts(items); }, () => { if (current) { setPosts([]); setFailed(true); } });
    return () => { current = false; };
    // Asked once, when this source is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <>
    <StepField label={t("dealCard.post.publishedField")} plain hint={failed && <span role="alert" className="text-rose-300">{t("dealCard.post.loadError")}</span>}>
      <Select aria-label={t("dealCard.post.publishedField")} searchPlaceholder={t("dealCard.post.search")} value={value.telegramPostId ?? ""}
        onChange={event => onChange({ telegramPostId: event.target.value })}>
        <option value="">{t(posts ? "dealCard.post.choose" : "dealCard.post.loading")}</option>
        {posts?.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </Select>
    </StepField>
    <StepField label={t("dealCard.post.linkField")}>
      <input type="url" placeholder={t("dealCard.post.linkPlaceholder")} value={value.telegramPostUrl ?? ""} onChange={event => onChange({ telegramPostUrl: event.target.value })} />
    </StepField>
  </>;
}
