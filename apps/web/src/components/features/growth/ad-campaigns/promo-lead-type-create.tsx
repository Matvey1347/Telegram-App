"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IconPicker } from "@/components/icons/icon-picker";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { promosApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppearance } from "@/providers/appearance-provider";

export function PromoLeadTypeCreate({ onCreated }: { onCreated?: (name: string) => void } = {}) {
  const [open, setOpen] = useState(false);
  const i18n = useOptionalI18n();
  const title = i18n?.t("ads.promo_create_type") ?? "Create type";
  return <>
    <Button type="button" variant="secondary" onClick={() => setOpen(true)}>{title}</Button>
    {open && <CreateTypeDialog onClose={() => setOpen(false)} onCreated={onCreated} />}
  </>;
}

export function CreateTypeDialog({ onClose, onCreated }: { onClose: () => void; onCreated?: (name: string) => void }) {
  const v2 = useAppearance().appearance.design === "v2";
  const [name, setName] = useState("");
  const [iconId, setIconId] = useState<string | null>(null);
  const [iconPending, setIconPending] = useState(false);
  const i18n = useOptionalI18n();
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: promosApi.createLeadType,
    onSuccess: async (created: { name: string }) => {
      onCreated?.(created.name);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["promos", "lead-type-catalog"] }),
        client.invalidateQueries({ queryKey: ["promos", "lead-types"] }),
      ]);
      setName("");
      setIconId(null);
      onClose();
    },
  });
  const title = i18n?.t("ads.promo_create_type") ?? "Create type";
  const nameLabel = i18n?.t("ads.promo_type_name") ?? "Name";
  const emojiLabel = i18n?.t("ads.promo_type_emoji") ?? "Choose emoji";
  const errorLabel = i18n?.t("ads.promo_type_create_error") ?? "Could not create type.";
  const submitLabel = i18n?.t("ads.promo_type_create_submit") ?? "Create";
  return <Modal open onClose={onClose} title={title} size="xs" loading={create.isPending}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (name.trim() && !iconPending && !create.isPending) create.mutate({ name: name.trim(), iconId });
      }}>
        {v2 ? <IconNameField label={nameLabel}
          picker={{ iconId, onChange: setIconId, onPendingChange: setIconPending, buttonLabel: emojiLabel }}
          input={{ "aria-label": nameLabel, required: true, maxLength: 40, value: name, onChange: (event) => setName(event.target.value) }}
        /> : <>
        <IconPicker iconId={iconId} onChange={setIconId} onPendingChange={setIconPending} buttonLabel={emojiLabel} />
        <FormField label={nameLabel} required>
          <Input aria-label={nameLabel} required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>
        </>}
        {create.isError && <p role="alert">{errorLabel}</p>}
        <Button type="submit" disabled={create.isPending || iconPending || !name.trim()}>{submitLabel}</Button>
      </form>
    </Modal>;
}
