"use client";

import { useState } from "react";
import { IconPicker } from "@/components/icons/icon-picker";
import { MemberBadge } from "@/components/features/workspace/member-badge";
import { telegramChannelsApi, type PostGroup } from "@/lib/api";
import {
  Button,
  FormField,
  Input,
  Modal,
  Textarea,
  ToggleRow,
} from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n } from "@/providers/i18n-provider";
import { useAppearance } from "@/providers/appearance-provider";
import { IconNameField } from "@/components/ui/v2/icon-name-field";

export function GroupFormModal({
  value,
  channelId,
  onClose,
  onSaved,
}: {
  value: PostGroup | "new";
  channelId: string;
  onClose: () => void;
  onSaved: (group: PostGroup) => Promise<void>;
}) {
  const { t } = useI18n();
  const v2 = useAppearance().appearance.design === "v2";
  const editing = value && value !== "new" ? value : null;
  const [title, setTitle] = useState(editing?.title || "");
  const [description, setDescription] = useState(editing?.description || "");
  const [icon, setIcon] = useState<string | null>(editing?.icon || null);
  const [statusNumberingEnabled, setStatusNumberingEnabled] = useState(
    Boolean(editing?.statusNumberingEnabled),
  );
  const action = useModalAction();
  const save = () =>
    void action.run(
      async () => {
        const group = editing
          ? await telegramChannelsApi.updatePostGroup(editing.id, {
              title: title.trim(),
              description: description.trim() || null,
              icon,
              statusNumberingEnabled,
            })
          : await telegramChannelsApi.createPostGroup({
              telegramChannelId: channelId,
              title: title.trim(),
              description: description.trim() || null,
              icon,
              statusNumberingEnabled,
              postIds: [],
            });
        await onSaved(group);
      },
      { successMessage: t("telegram.posts.groups.saved") },
    );
  return (
    <Modal
      open={Boolean(value)}
      onClose={onClose}
      title={
        editing
          ? t("telegram.posts.groups.edit")
          : t("telegram.posts.groups.create")
      }
      loading={action.pending}
      allowOverflow
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!title.trim()}
            loading={action.pending}
            onClick={save}
          >
            {t("telegram.posts.groups.save")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {v2 ? <IconNameField
          label={t("telegram.posts.groups.titleField")}
          picker={{ iconId: icon, icon: icon === editing?.icon ? editing?.iconPresentation : null, onChange: setIcon, buttonLabel: t("telegram.posts.icon.addIcon") }}
          input={{ required: true, value: title, onChange: (event) => setTitle(event.target.value) }}
        /> : <><FormField as="label" label={t("telegram.posts.groups.titleField")} required>
          <Input
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </FormField>
        <FormField label={t("telegram.posts.groups.icon")}>
          <IconPicker
            iconId={icon}
            onChange={setIcon}
            buttonLabel={t("telegram.posts.icon.addIcon")}
            iconOnly
          />
        </FormField></>}
        <FormField as="label" label={t("telegram.posts.groups.description")}>
          <Textarea
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </FormField>
        <ToggleRow
          checked={statusNumberingEnabled}
          onChange={setStatusNumberingEnabled}
          label={t("telegram.posts.groups.numberByStatus")}
          description={t("telegram.posts.groups.numberByStatusDescription")}
          activeTone="blue"
        />
        {editing ? (
          <div>
            <p className="mb-1 text-xs text-neutral-500">
              {t("telegram.posts.groups.createdBy")}
            </p>
            <MemberBadge member={editing.createdByMember} />
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
