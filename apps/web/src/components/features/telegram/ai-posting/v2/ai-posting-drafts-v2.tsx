"use client";

import { useState } from "react";
import { Button, ErrorState, Modal, Textarea } from "@/components/ui/primitives";
import { TelegramPostPreview } from "@/components/features/telegram/telegram/telegram-post-preview";
import { useAiPostingReviewQueue } from "../use-ai-posting-review-queue";
import { SettingsRow } from "./settings-row";
import styles from "./ai-posting-v2.module.css";

const SHOWN = 3;

/** "Waiting for approval": one row per draft, each opens its own window. */
export function AiPostingDraftsV2({ channelId, channelTitle }: { channelId: string; channelTitle: string }) {
  const { query, pending, edits, setEdits, reasons, setReasons, approve, reject, bulkApprove } =
    useAiPostingReviewQueue(channelId, true);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const keyOf = (item: (typeof pending)[number]) => `${item.run.id}:${item.index}`;
  const position = pending.findIndex((item) => keyOf(item) === openKey);
  const open = pending[position];
  const text = open ? edits[openKey!] ?? open.post.text : "";
  const busy = approve.isPending || reject.isPending || bulkApprove.isPending;
  const failed = (approve.isError || reject.isError || bulkApprove.isError) && (
    <p role="alert" className="text-sm text-rose-300">Не удалось обработать публикацию. Обновите очередь и повторите действие.</p>
  );
  const step = (shift: number) => setOpenKey(keyOf(pending[(position + shift + pending.length) % pending.length]));

  return (
    <section className={styles.block}>
      <h2>Ждут одобрения</h2>
      {query.isLoading ? (
        <p role="status" className={styles.note}>Загружаем очередь…</p>
      ) : query.isError ? (
        <ErrorState text="Не удалось загрузить очередь." onRetry={() => void query.refetch()} />
      ) : (
        <div className={styles.group}>
          {(showAll ? pending : pending.slice(0, SHOWN)).map((item) => (
            <SettingsRow
              key={keyOf(item)}
              title={item.post.topic || item.post.title}
              summary={new Date(item.run.createdAt).toLocaleString("ru-RU")}
              onClick={() => setOpenKey(keyOf(item))}
            />
          ))}
          {!showAll && pending.length > SHOWN && (
            <SettingsRow title={`Показать все: ${pending.length}`} onClick={() => setShowAll(true)} />
          )}
          {!pending.length && <p className={styles.empty}>Всё разобрано.</p>}
        </div>
      )}
      {pending.length > 1 && (
        <Button variant="secondary" disabled={busy} onClick={() => bulkApprove.mutate(pending.map(({ run, index }) => ({ run, index })))}>
          Одобрить все ({pending.length})
        </Button>
      )}
      {!open && failed}
      <Modal open={Boolean(open)} onClose={() => setOpenKey(null)} title={open ? open.post.topic || open.post.title : ""}>
        {open && (
          <div className="space-y-3">
            <TelegramPostPreview
              channelTitle={channelTitle}
              text={text}
              imageUrls={open.post.imageUrls ?? (open.post.imageUrl ? [open.post.imageUrl] : [])}
            />
            <Textarea aria-label="Редактировать перед одобрением" rows={5} value={text}
              onChange={(event) => setEdits((current) => ({ ...current, [openKey!]: event.target.value }))} />
            <Button className="w-full" disabled={busy} onClick={() => approve.mutate(open)}>
              {edits[openKey!] !== undefined ? "Сохранить правку и одобрить" : "Одобрить"}
            </Button>
            <Textarea aria-label="Причина отклонения" placeholder="Причина отклонения" rows={2} value={reasons[openKey!] ?? ""}
              onChange={(event) => setReasons((current) => ({ ...current, [openKey!]: event.target.value }))} />
            <Button className="w-full" variant="secondary" disabled={busy || !reasons[openKey!]?.trim()} onClick={() => reject.mutate(open)}>
              Отклонить
            </Button>
            {pending.length > 1 && (
              <div className="flex justify-between gap-2">
                <Button variant="secondary" onClick={() => step(-1)}>Предыдущий</Button>
                <Button variant="secondary" onClick={() => step(1)}>Следующий</Button>
              </div>
            )}
            {failed}
          </div>
        )}
      </Modal>
    </section>
  );
}
