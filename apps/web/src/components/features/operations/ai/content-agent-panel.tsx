"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { Textarea, Input } from "@/components/ui/text-fields";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import {
  contentAgentApi,
  type ContentAgentPlan,
  type ContentDraftCheckView,
} from "@/lib/features/operations/ai-api";
import { useAiText } from "./ai-copy";

type Snapshot = {
  channel: string;
  version: number;
  seq: number;
  topic: string;
  text: string;
  hasMedia: boolean;
};

const ISSUE_TEXT: Record<string, string> = {
  EMPTY_TEXT: "Text is empty",
  TOO_LONG: "Text is longer than the Telegram limit",
  OFF_BEST_HOUR: "Publish at the best UTC hours if you can",
  MEDIA_RECOMMENDED: "Posts with media get more views in this channel",
};

/** Advice-only screen for the content agent: plan, draft generation and draft check. */
export function ContentAgentPanel({ canManage }: { canManage: boolean }) {
  const t = useAiText();
  const [channelId, setChannelId] = useState("");
  const [topic, setTopic] = useState("");
  const [text, setText] = useState("");
  const [hasMedia, setHasMedia] = useState(false);
  const [plan, setPlan] = useState<ContentAgentPlan | null>(null);
  const [check, setCheck] = useState<ContentDraftCheckView | null>(null);
  // Answers that arrive after the channel or draft changed must not overwrite newer state.
  const channelRef = useRef("");
  const draftVersion = useRef(0);
  const planSeq = useRef(0);
  const isCurrent = (snap: { channel: string; version: number }) =>
    channelRef.current === snap.channel &&
    draftVersion.current === snap.version;
  const channels = useQuery({
    queryKey: telegramChannelKeys.list(false, true),
    queryFn: telegramChannelsApi.list,
    enabled: canManage,
    staleTime: 300_000,
    refetchOnWindowFocus: false,
  });
  const snapshot = () => ({
    channel: channelId,
    version: draftVersion.current,
    seq: planSeq.current,
    topic,
    text,
    hasMedia,
  });
  const advise = useMutation({
    mutationFn: (snap: Snapshot) =>
      contentAgentApi.advise(snap.channel).then((data) => ({ data, snap })),
    onSuccess: ({ data, snap }) => {
      if (channelRef.current === snap.channel && planSeq.current === snap.seq)
        setPlan(data.plan);
    },
  });
  const generate = useMutation({
    mutationFn: (snap: Snapshot) =>
      contentAgentApi
        .generateDraft({ telegramChannelId: snap.channel, topic: snap.topic })
        .then((data) => ({ data, snap })),
    onSuccess: ({ data, snap }) => {
      if (!isCurrent(snap)) return;
      draftVersion.current += 1;
      setText(data.draft);
      setCheck(data.check);
    },
  });
  const verify = useMutation({
    mutationFn: (snap: Snapshot) =>
      contentAgentApi
        .checkDraft({
          telegramChannelId: snap.channel,
          text: snap.text,
          hasMedia: snap.hasMedia,
        })
        .then((data) => ({ data, snap })),
    onSuccess: ({ data, snap }) => {
      if (isCurrent(snap)) setCheck(data.check);
    },
  });
  const issueText = (issue: { code: string; message: string }) => {
    const known = ISSUE_TEXT[issue.code];
    return known ? t(known) : issue.message;
  };
  if (!canManage)
    return (
      <p role="alert">
        {t("AI usage permission is required for this workspace.")}
      </p>
    );
  const failed = advise.isError || generate.isError || verify.isError;
  return (
    <section className="space-y-4" aria-label={t("Content agent")}>
      <p className="text-xs text-neutral-400">
        {t("Advice only. Nothing is published or scheduled from this screen.")}
      </p>
      <label className="block text-sm">
        <span className="mb-1 block text-neutral-300">{t("Channel")}</span>
        <Select
          value={channelId}
          onChange={(event) => {
            channelRef.current = event.target.value;
            draftVersion.current += 1;
            planSeq.current += 1;
            setChannelId(event.target.value);
            setPlan(null);
            setCheck(null);
          }}
        >
          <option value="">—</option>
          {(channels.data ?? []).map((channel) => (
            <option key={channel.id} value={channel.id}>
              {channel.title}
            </option>
          ))}
        </Select>
      </label>
      {channels.isError ? (
        <p role="alert">
          {t("Channels could not be loaded.")}{" "}
          <Button variant="secondary" onClick={() => void channels.refetch()}>
            {t("Retry")}
          </Button>
        </p>
      ) : null}
      <Button
        disabled={!channelId || advise.isPending}
        onClick={() => {
          planSeq.current += 1;
          advise.mutate(snapshot());
        }}
      >
        {t("Get plan")}
      </Button>
      {plan ? (
        <div className="rounded-lg border border-neutral-800 p-3 text-sm">
          <p>
            {plan.bestHoursUtc.length
              ? `${t("Best UTC hours")}: ${plan.bestHoursUtc.map((h) => `${h}:00`).join(", ")}`
              : t("Not enough post results yet.")}
          </p>
          {plan.preferMedia ? <p>{t("Posts with media do better.")}</p> : null}
          {plan.retentionAlert ? (
            <p>{t("Subscribers leave often; check content and traffic.")}</p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-sm">
          <span className="mb-1 block text-neutral-300">{t("Topic")}</span>
          <Input
            value={topic}
            maxLength={2000}
            onChange={(e) => {
              draftVersion.current += 1;
              setTopic(e.target.value);
            }}
          />
        </label>
        <Button
          disabled={!channelId || !topic.trim() || generate.isPending}
          onClick={() => generate.mutate(snapshot())}
        >
          {t("Generate draft")}
        </Button>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block text-neutral-300">{t("Draft")}</span>
        <Textarea
          rows={6}
          maxLength={20000}
          value={text}
          onChange={(e) => {
            draftVersion.current += 1;
            setText(e.target.value);
            setCheck(null);
          }}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={hasMedia}
          onChange={(e) => {
            draftVersion.current += 1;
            setHasMedia(e.target.checked);
            setCheck(null);
          }}
        />
        {t("Draft has media")}
      </label>
      <Button
        variant="secondary"
        disabled={!channelId || verify.isPending}
        onClick={() => verify.mutate(snapshot())}
      >
        {t("Check draft")}
      </Button>
      {check ? (
        <ul className="space-y-1 text-sm" aria-label={t("Check draft")}>
          {check.issues.length === 0 ? <li>{t("Draft is fine.")}</li> : null}
          {check.issues.map((issue) => (
            <li
              key={issue.code}
              className={
                issue.severity === "error" ? "text-rose-300" : "text-amber-300"
              }
            >
              {issueText(issue)}
            </li>
          ))}
        </ul>
      ) : null}
      {failed ? (
        <p role="alert">{t("Content agent request failed. Retry.")}</p>
      ) : null}
    </section>
  );
}
