"use client";

import { Button, Modal } from "@/components/ui/v2/primitives";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

/** The question before deleting a channel or a network. The shared ConfirmDeleteModal deletes at once and asks nothing, so this one must stay. */
export function ConfirmDeleteV2({ title, note, text, onKeep, onDelete }: { title: string; note: string; text: ChannelText; onKeep: () => void; onDelete: () => void }) {
  const { t } = text;
  return (
    <Modal open title={title} closeLabel={t("Закрыть", "Close")} onClose={onKeep}>
      <p className={styles.note}>{note}</p>
      <div className={styles.pair}>
        <Button variant="secondary" onClick={onKeep}>{t("Оставить", "Keep")}</Button>
        <Button variant="danger" onClick={() => { onKeep(); onDelete(); }}>{t("Удалить", "Delete")}</Button>
      </div>
    </Modal>
  );
}
