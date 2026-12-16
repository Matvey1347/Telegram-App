"use client";

import { useState } from "react";
import {
  telegramChannelsApi,
  type BulkActionResult,
  type TelegramChannelSelectOption as TelegramChannel,
  type TelegramManagedPost,
} from "@/lib/api";
import {
  Button,
  CustomSelect,
  FormField,
  Modal,
} from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";
import {
  BulkPartialFailureError,
  bulkFailureMessage,
} from "./managed-post-bulk-outcome";
import { useModalAction } from "@/hooks/use-modal-action";

export function MovePostModal({
  post,
  channels,
  sourceChannelId,
  onClose,
  onMoved,
}: {
  post: TelegramManagedPost;
  channels: TelegramChannel[];
  sourceChannelId: string;
  onClose: () => void;
  onMoved: (result: BulkActionResult, targetId: string) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [targetId, setTargetId] = useState("");
  const action = useModalAction();
  const move = () => {
    if (!targetId) return;
    void action.run(async () => {
      const response = await telegramChannelsApi.moveManagedPost(
        sourceChannelId,
        post.id,
        targetId,
      );
      const failure = bulkFailureMessage(response, locale, t);
      if (failure) throw new BulkPartialFailureError(failure);
      await onMoved(response, targetId);
    });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t("telegram.posts.editor.movePost")}
      loading={action.pending}
      allowOverflow
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!targetId} loading={action.pending} onClick={move}>
            {t("telegram.posts.editor.movePost")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-amber-200">
          {t("telegram.posts.editor.moveDescription")}
        </p>
        <FormField label={t("telegram.posts.editor.targetChannel")} required>
          <CustomSelect
            value={targetId}
            onChange={setTargetId}
            options={channels
              .filter((channel) => channel.id !== sourceChannelId)
              .map((channel) => ({
                value: channel.id,
                label: channel.title,
                iconUrl: channel.photoUrl || undefined,
              }))}
          />
        </FormField>
      </div>
    </Modal>
  );
}
