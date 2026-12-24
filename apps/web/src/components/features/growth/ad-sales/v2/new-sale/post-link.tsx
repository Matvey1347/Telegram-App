"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { telegramChannelsApi, type TelegramChannel } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { PROMO_INVITE_LINK_TOKEN } from "../../../ad-campaigns/promo-invite-template";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";

const LINK = /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/[^\s<>()[\]"'`*|]*[\w/]/gi;
const ONE_LINK = /^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/[\w+/?=&-]*[\w/]$/i;

const everyText = (post: PlacementManagedPostDraft) =>
  [...post.buttonRows.flat().map(button => button.url), post.formattedHtml ?? "", post.text, post.plainText ?? ""].join("\n");

/** Where the post leads: the place left for a link, else an invite link, else the first link to Telegram. */
export function postLink(post: PlacementManagedPostDraft) {
  const all = everyText(post);
  if (all.includes(PROMO_INVITE_LINK_TOKEN)) return PROMO_INVITE_LINK_TOKEN;
  const links = all.match(LINK) ?? [];
  return links.find(link => /\/(?:\+|joinchat\/)/.test(link)) ?? links[0] ?? null;
}

/** The same post leading to `next`; every other link in it stays as it was. */
export function withPostLink<T extends PlacementManagedPostDraft>(post: T, next: string): T {
  const link = postLink(post);
  if (!link) return post;
  const bare = link.replace(/^https?:\/\//i, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const same = new RegExp(`(?:https?://)?${bare}(?![\\w/?-])`, "gi");
  const put = (value: string) => value.replace(same, () => next);
  return { ...post, text: put(post.text), plainText: post.plainText && put(post.plainText), formattedHtml: post.formattedHtml && put(post.formattedHtml),
    buttonRows: post.buttonRows.map(row => row.map(button => ({ ...button, url: put(button.url) }))) };
}

/** The link the requests come through. A channel we manage gives its own new one, with approval of requests. */
export function PostLinkField({ draft, channels, linkName, onChange }: {
  draft: PlacementManagedPostDraft; channels: TelegramChannel[]; linkName: string; onChange: (draft: PlacementManagedPostDraft) => void;
}) {
  const { t } = useI18n();
  const current = postLink(draft), shown = current === PROMO_INVITE_LINK_TOKEN ? "" : current ?? "";
  const [typed, setTyped] = useState<string | null>(null), [channelId, setChannelId] = useState("");
  const [state, setState] = useState<"idle" | "working" | "failed">("idle");
  const created = useRef<Record<string, string>>({}), latest = useRef({ draft, onChange });
  useEffect(() => { latest.current = { draft, onChange }; }, [draft, onChange]);
  const put = (value: string) => {
    const link = value.trim();
    if (!link || link === shown) return setTyped(null);
    if (!ONE_LINK.test(link)) return;
    latest.current.onChange(withPostLink(latest.current.draft, /^https?:/i.test(link) ? link : `https://${link}`));
    setTyped(null);
  };
  const choose = async (id: string) => {
    setChannelId(id);
    if (!id) return setState("idle");
    setState("working");
    try {
      created.current[id] ??= (await telegramChannelsApi.createInviteLink(id, { title: linkName.slice(0, 32), requestNeeded: true })).url;
      put(created.current[id]);
      setState("idle");
    } catch { setChannelId(""); setState("failed"); }
  };
  if (!current) return <p role="status" className="mt-3 text-[13px] text-amber-300">{t("newSale.postHasNoLink")}</p>;
  const wrong = typed !== null && typed.trim() !== "" && !ONE_LINK.test(typed.trim());
  return <div className="pt-3">
    {channels.length > 0 && <StepField label={t("newSale.leadChannel")} plain hint={state === "working" ? t("newSale.linkCreating") : t("newSale.leadChannelHint")}>
      <Select aria-label={t("newSale.leadChannel")} value={channelId} disabled={state === "working"} onChange={event => void choose(event.target.value)}>
        <option value="">{t("newSale.leadChannelOther")}</option>
        {channels.map(channel => <option key={channel.id} value={channel.id} data-icon-url={channel.photoUrl ?? undefined} data-icon-fallback={channel.title}>{channel.title}</option>)}
      </Select>
    </StepField>}
    {state === "failed" && <p role="alert" className="mb-2.5 text-sm text-rose-300">{t("newSale.linkFailed")}</p>}
    <StepField label={t("newSale.postLink")} hint={wrong && <span role="alert" className="text-rose-300">{t("newSale.linkWrong")}</span>}>
      <input type="url" inputMode="url" placeholder="https://t.me/+…" value={typed ?? shown} disabled={state === "working"}
        onChange={event => setTyped(event.target.value)} onBlur={event => put(event.target.value)} />
    </StepField>
  </div>;
}
