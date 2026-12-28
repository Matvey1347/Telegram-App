"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button, Card } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

type Rhythm = {
  postsPerDay: number;
  slots: string[];
  samplePosts: number;
  advertisingShare: number;
  timezone: string;
};

export function AiPostingRhythmSection({
  channelId,
  active,
}: {
  channelId: string;
  active: boolean;
}) {
  const tx = useUiText();
  const client = useQueryClient();
  const key = ["telegram-ai-posting-rhythm", channelId] as const;
  const query = useQuery<Rhythm>({
    queryKey: key,
    queryFn: async () =>
      (await api.get(`/telegram-channels/${channelId}/ai-posting/rhythm`))
        .data as Rhythm,
    enabled: Boolean(active && channelId),
  });
  const apply = useMutation({
    mutationFn: async () =>
      (
        await api.post(
          `/telegram-channels/${channelId}/ai-posting/rhythm/apply`,
        )
      ).data,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({
          queryKey: ["telegram-ai-posting", channelId],
        }),
      ]);
    },
  });
  if (!active) return null;
  return (
    <Card className="space-y-3 border border-neutral-800 bg-neutral-900/60 p-4">
      <div>
        <h3 className="font-medium">{tx("Suggested rhythm")}</h3>
        <p className="mt-1 text-sm text-neutral-400">
          {tx("Based on the last 28 days without advertising.")} {query.data
            ? tx("Posts: {count}, advertising: {share}%.", { count: query.data.samplePosts, share: Math.round(query.data.advertisingShare * 100) })
            : ""}
        </p>
      </div>
      {query.isLoading ? (
        <p role="status" className="text-sm text-neutral-400">
          {tx("Calculating the rhythm…")}
        </p>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-rose-300">
          {tx("Could not calculate the rhythm.")}
        </p>
      ) : query.data ? (
        <>
          <p className="text-sm text-neutral-200">
            {tx("Posts per day: {count}", { count: query.data.postsPerDay })} · {query.data.slots.join(", ")} ·{" "}
            {query.data.timezone}
          </p>
          <Button
            variant="secondary"
            disabled={apply.isPending || query.data.samplePosts < 8}
            onClick={() => apply.mutate()}
          >
            {apply.isPending ? tx("Applying…") : tx("Apply the suggestion")}
          </Button>
          {apply.isError && (
            <p role="alert" className="text-sm text-rose-300">
              {tx("Could not apply the rhythm to the calendar.")}
            </p>
          )}
          {apply.isSuccess && (
            <p role="status" className="text-sm text-emerald-300">
              {tx("The rhythm and the calendar slots are updated.")}
            </p>
          )}
        </>
      ) : null}
    </Card>
  );
}
