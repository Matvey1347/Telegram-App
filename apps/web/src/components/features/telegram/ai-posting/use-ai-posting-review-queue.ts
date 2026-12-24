import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type Publication = {
  topic?: string;
  title: string;
  text: string;
  imageUrl?: string | null;
  imageUrls?: string[];
  status?: string;
  reviewQueue?: boolean;
};
type TestRun = {
  id: string;
  version: number;
  createdAt: string;
  publications: Publication[];
};

/** The drafts waiting for the owner's decision and the calls that decide them, for both designs. */
export function useAiPostingReviewQueue(channelId: string, active: boolean) {
  const client = useQueryClient();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const key = ["telegram-ai-posting-review-queue", channelId] as const;
  const query = useQuery<TestRun[]>({
    queryKey: key,
    queryFn: async () =>
      (await api.get(`/telegram-channels/${channelId}/ai-posting/test-runs`))
        .data as TestRun[],
    enabled: Boolean(active && channelId),
  });
  const act = async (
    run: TestRun,
    index: number,
    action: "approve" | "edit" | "reject" | "save",
    value?: string,
  ) => {
    const result = await api.post(
      `/telegram-channels/${channelId}/ai-posting/test-runs/${run.id}/review`,
      { index, expectedVersion: run.version, action, value },
    );
    run.version = result.data.version;
  };
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: key }),
      client.invalidateQueries({
        queryKey: ["telegram-ai-posting", channelId, "test-runs"],
      }),
    ]);
  };
  const approve = useMutation({
    mutationFn: async ({ run, index }: { run: TestRun; index: number }) => {
      const editKey = `${run.id}:${index}`;
      if (edits[editKey] !== undefined) {
        await act(run, index, "edit", edits[editKey]);
        await act(run, index, "approve");
      } else await act(run, index, "approve");
      await act(run, index, "save");
    },
    onSuccess: refresh,
  });
  const reject = useMutation({
    mutationFn: async ({ run, index }: { run: TestRun; index: number }) => {
      const reason = reasons[`${run.id}:${index}`]?.trim();
      if (!reason) throw new Error("Укажите причину отклонения.");
      await act(run, index, "reject", reason);
    },
    onSuccess: refresh,
  });
  const bulkApprove = useMutation({
    mutationFn: async (items: Array<{ run: TestRun; index: number }>) => {
      for (const item of items) {
        await act(item.run, item.index, "approve");
        await act(item.run, item.index, "save");
      }
    },
    onSuccess: refresh,
  });
  const pending = (query.data ?? []).flatMap((run) =>
    run.publications.flatMap((post, index) =>
      post.reviewQueue && (post.status === "PENDING" || !post.status)
        ? [{ run, post, index }]
        : [],
    ),
  );
  return { query, pending, edits, setEdits, reasons, setReasons, approve, reject, bulkApprove };
}
