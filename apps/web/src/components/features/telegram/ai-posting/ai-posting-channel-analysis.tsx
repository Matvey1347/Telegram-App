"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, ScanSearch } from "lucide-react";
import type { TelegramAiPostingChannelAnalysis } from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

export function AiPostingChannelAnalysis({
  channelId,
  version,
  dirty,
  onUse,
}: {
  channelId: string;
  version: number;
  dirty: boolean;
  onUse: (configuration: Record<string, unknown>) => void;
}) {
  const tx = useUiText();
  const [open, setOpen] = useState(false);
  const analysis = useMutation({
    mutationFn: async () => (await api.post<TelegramAiPostingChannelAnalysis>(
      `/telegram-channels/${channelId}/ai-posting/channel-analysis`,
    )).data,
  });
  const proposal = analysis.data;
  const stale = proposal && proposal.configurationVersion !== version;
  const writing = proposal?.configuration.style;
  const visuals = proposal?.configuration.visualStyle;
  const error = analysis.error as { response?: { data?: { message?: string } } } | null;
  const code = error?.response?.data?.message;
  const download = () => {
    if (!proposal) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(proposal, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `ai-posting-analysis-${channelId}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <>
    <Button type="button" variant="primary" className="ml-auto shrink-0" onClick={() => setOpen(true)}>
      <ScanSearch size={16} aria-hidden="true" /> {" "}{tx("Detailed channel analysis")}
    </Button>
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title={tx("Detailed channel analysis")}
      size="xl"
      loading={analysis.isPending}
      footer={<div className="flex flex-wrap justify-end gap-2">
        {proposal && <>
          <Button type="button" variant="secondary" onClick={download}>
            <Download size={16} /> {" "}{tx("Download JSON")}
          </Button>
          <Button type="button" disabled={dirty || stale || analysis.isPending} onClick={() => {
            if (dirty || stale) return;
            onUse(proposal.configuration);
            setOpen(false);
          }}>
            {tx("Use in settings")}
          </Button>
        </>}
        <Button type="button" variant={proposal && !stale ? "secondary" : "primary"} disabled={dirty} loading={analysis.isPending} onClick={() => analysis.mutate()}>
          {proposal ? tx("Refresh analysis") : tx("Start analysis")}
        </Button>
      </div>}
    >
      <div className="space-y-3 text-sm">
        {!proposal && <p className="text-neutral-300">
          {tx("AI will study the posts of this channel, compare their results in the first 24 hours and suggest settings for future posts.")}
        </p>}
        {dirty && <p className="text-amber-200">{tx("Save your current changes before you analyze the channel or use the suggested settings.")}</p>}
        {stale && <p className="text-amber-200">{tx("The settings changed after the start. Run the analysis again for the current version.")}</p>}
        {analysis.isError && <p role="alert" className="text-rose-300">
          {code === "AI_POSTING_CHANNEL_HISTORY_EMPTY"
            ? tx("The channel has no editorial posts with text yet.")
            : `${tx("Could not finish the analysis.")}${typeof code === "string" ? ` ${code}` : ""}`}
        </p>}
        {proposal && <>
          <dl className="grid grid-cols-2 gap-3 rounded-lg border border-neutral-800 p-3 sm:grid-cols-4">
            {[
              [tx("Posts in history"), proposal.coverage.organicPosts],
              [tx("With a 24-hour score"), proposal.coverage.scoredPosts],
              [tx("Text examples"), proposal.coverage.sampledPosts],
              [tx("Image examples"), proposal.coverage.visualExamples],
            ].map(([label, value]) => <div key={label}><dt className="text-neutral-400">{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <p className="text-neutral-400">
            {proposal.coverage.firstPost.slice(0, 10)} — {proposal.coverage.lastPost.slice(0, 10)}. {tx("Posts left out of the sample: {excluded}. Posts sorted by topic area for the weights: {classified}.", { excluded: proposal.coverage.excludedPosts, classified: proposal.coverage.classifiedPosts })}
          </p>
          <p className="whitespace-pre-wrap break-words">{proposal.findings}</p>
          {proposal.performanceExamples && proposal.coverage.scoredPosts > 0 && <details>
            <summary className="cursor-pointer font-medium">{tx("Examples of 24-hour results")}</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              {(["high", "low"] as const).map((group) => <section key={group}>
                <h3 className="font-medium">{group === "high" ? tx("High scores") : tx("Low scores")}</h3>
                <ul className="mt-1 text-neutral-300">
                  {proposal.performanceExamples[group].map(({ messageId, score24h, engagementPer1k24h }) =>
                    <li key={messageId} className="tabular-nums">
                      #{messageId} · {tx("{score}× of the usual", { score: score24h.toFixed(2) })}
                      {engagementPer1k24h != null && ` · ${tx("{count} actions per 1,000", { count: engagementPer1k24h.toFixed(1) })}`}
                    </li>,
                  )}
                </ul>
              </section>)}
            </div>
          </details>}
          {typeof writing === "string" && writing && <details>
            <summary className="cursor-pointer font-medium">{tx("Suggested writing style")}</summary>
            <p className="mt-1 whitespace-pre-wrap text-neutral-300">{writing}</p>
          </details>}
          {typeof visuals === "string" && visuals && <details>
            <summary className="cursor-pointer font-medium">{tx("Suggested visual style")}</summary>
            <p className="mt-1 whitespace-pre-wrap text-neutral-300">{visuals}</p>
          </details>}
          <p className="text-neutral-400">{tx("Use the suggestion to check it in the tabs. Save the settings before a test generation.")}</p>
        </>}
      </div>
    </Modal>
  </>;
}
