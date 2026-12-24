"use client";

import { ErrorState, Button, Card, Textarea } from "@/components/ui/primitives";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { useAiPostingReviewQueue } from "./use-ai-posting-review-queue";

export function AiPostingReviewQueue({
  channelId,
  channelTitle,
  active,
}: {
  channelId: string;
  channelTitle: string;
  active: boolean;
}) {
  const { query, pending, edits, setEdits, reasons, setReasons, approve, reject, bulkApprove } =
    useAiPostingReviewQueue(channelId, active);
  if (!active) return null;
  return (
    <Card className="space-y-4 border border-amber-800/60 bg-amber-950/10 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">На одобрении</h2>
          <p className="text-sm text-neutral-400">
            Публикации сохраняются только после вашего решения.
          </p>
        </div>
        {pending.length > 1 && (
          <Button
            variant="secondary"
            disabled={bulkApprove.isPending}
            onClick={() =>
              bulkApprove.mutate(pending.map(({ run, index }) => ({ run, index })))
            }
          >
            Одобрить все ({pending.length})
          </Button>
        )}
      </div>
      {query.isLoading ? (
        <p role="status" className="text-sm text-neutral-400">Загружаем очередь…</p>
      ) : query.isError ? (
        <ErrorState text="Не удалось загрузить очередь." />
      ) : pending.length ? (
        pending.map(({ run, post, index }) => {
          const itemKey = `${run.id}:${index}`;
          return (
            <div key={itemKey} className="space-y-3 rounded-lg border border-neutral-800 p-3">
              <p className="text-xs text-neutral-500">
                {new Date(run.createdAt).toLocaleString("ru-RU")} · {post.topic || post.title}
              </p>
              <TelegramPostPreview
                channelTitle={channelTitle}
                text={edits[itemKey] ?? post.text}
                imageUrls={post.imageUrls ?? (post.imageUrl ? [post.imageUrl] : [])}
              />
              <Textarea
                aria-label="Редактировать перед одобрением"
                rows={5}
                value={edits[itemKey] ?? post.text}
                onChange={(event) =>
                  setEdits((current) => ({ ...current, [itemKey]: event.target.value }))
                }
              />
              <Textarea
                aria-label="Причина отклонения"
                rows={2}
                value={reasons[itemKey] ?? ""}
                onChange={(event) =>
                  setReasons((current) => ({ ...current, [itemKey]: event.target.value }))
                }
                placeholder="Причина отклонения"
              />
              <div className="flex flex-wrap gap-2">
                <Button disabled={approve.isPending} onClick={() => approve.mutate({ run, index })}>
                  {edits[itemKey] !== undefined ? "Сохранить правку и одобрить" : "Одобрить"}
                </Button>
                <Button variant="secondary" disabled={reject.isPending} onClick={() => reject.mutate({ run, index })}>
                  Отклонить
                </Button>
              </div>
            </div>
          );
        })
      ) : (
        <p className="text-sm text-neutral-400">Новых публикаций на одобрении нет.</p>
      )}
      {(approve.isError || reject.isError || bulkApprove.isError) && (
        <p role="alert" className="text-sm text-rose-300">Не удалось обработать публикацию. Обновите очередь и повторите действие.</p>
      )}
    </Card>
  );
}
