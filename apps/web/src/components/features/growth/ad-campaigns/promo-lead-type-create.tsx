"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPicker } from "@/components/icons/icon-picker";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { promosApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppearance } from "@/providers/appearance-provider";
import { CRM_TAG_COLORS } from "@/components/ui/crm-tag-colors";
import { useUiText } from "@/i18n/ui-text";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";

export function PromoLeadTypeCreate({ onCreated }: { onCreated?: (name: string) => void } = {}) {
  const [open, setOpen] = useState(false);
  const i18n = useOptionalI18n();
  const title = i18n?.t("ads.promo_create_type") ?? "Create type";
  return <>
    <Button type="button" variant="secondary" onClick={() => setOpen(true)}>{title}</Button>
    {open && <CreateTypeDialog onClose={() => setOpen(false)} onCreated={onCreated} />}
  </>;
}

export function CreateTypeDialog({ onClose, onCreated, existing }: { onClose: () => void; onCreated?: (name: string) => void; existing?: PromoLeadType }) {
  const v2 = useAppearance().appearance.design === "v2";
  const [name, setName] = useState(existing?.name ?? "");
  const [iconId, setIconId] = useState<string | null>(existing?.iconId ?? null);
  const [color, setColor] = useState<string | null>(existing?.color ?? null);
  const [iconPending, setIconPending] = useState(false);
  const i18n = useOptionalI18n();
  const tx = useUiText();
  const client = useQueryClient();
  const { data: supportsColor = false } = useQuery({ queryKey: ["promos", "lead-type-capabilities"], queryFn: promosApi.leadTypeSupportsColor });
  const create = useMutation({
    mutationFn: (payload: { name: string; iconId: string | null; color: string | null }) => existing
      ? promosApi.updateLeadType({ name: payload.name,
          ...(payload.iconId !== existing.iconId ? { iconId: payload.iconId } : {}),
          ...(payload.color !== (existing.color ?? null) ? { color: payload.color } : {}) })
      : promosApi.createLeadType({ name: payload.name, iconId: payload.iconId, ...(supportsColor && payload.color ? { color: payload.color } : {}) }),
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
  const title = existing ? (i18n?.t("ads.promo_edit_type") ?? "Edit type") : (i18n?.t("ads.promo_create_type") ?? "Create type");
  const nameLabel = i18n?.t("ads.promo_type_name") ?? "Name";
  const emojiLabel = i18n?.t("ads.promo_type_emoji") ?? "Choose emoji";
  const colorLabel = i18n?.t("ads.promo_type_color") ?? "Color";
  const noColorLabel = i18n?.t("ads.promo_type_no_color") ?? "No color";
  const errorLabel = i18n?.t("ads.promo_type_create_error") ?? "Could not create type.";
  const submitLabel = existing ? (i18n?.t("ads.promo_type_save") ?? "Save") : (i18n?.t("ads.promo_type_create_submit") ?? "Create");
  return <Modal open onClose={onClose} title={title} size="xs" loading={create.isPending}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (name.trim() && !iconPending && !create.isPending) create.mutate({ name: name.trim(), iconId, color });
      }}>
        {v2 ? <IconNameField label={nameLabel}
          picker={{ iconId, icon: iconId === existing?.iconId ? existing?.iconPresentation : undefined, onChange: setIconId, onPendingChange: setIconPending, buttonLabel: emojiLabel }}
          input={{ "aria-label": nameLabel, required: true, disabled: !!existing, maxLength: 40, value: name, onChange: (event) => setName(event.target.value) }}
        /> : <>
        <IconPicker iconId={iconId} onChange={setIconId} onPendingChange={setIconPending} buttonLabel={emojiLabel} />
        <FormField label={nameLabel} required>
          <Input aria-label={nameLabel} required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>
        </>}
        {supportsColor && <fieldset><legend className="mb-2 text-sm">{colorLabel}</legend>
          <div className="flex flex-wrap gap-1">
            <button type="button" aria-label={noColorLabel} title={noColorLabel} aria-pressed={color === null} onClick={() => setColor(null)} className="flex size-11 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><span className={`size-7 rounded-full border border-neutral-400 ${color === null ? "ring-2 ring-offset-2 ring-offset-neutral-950" : ""}`} /></button>
            {CRM_TAG_COLORS.map(([label, value]) => <button key={value} type="button" aria-label={tx(label)} title={tx(label)} aria-pressed={color === value} onClick={() => setColor(value)} className="flex size-11 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><span className={`size-7 rounded-full ${color === value ? "ring-2 ring-offset-2 ring-offset-neutral-950" : ""}`} style={{ backgroundColor: value }} /></button>)}
          </div>
        </fieldset>}
        {create.isError && <p role="alert">{errorLabel}</p>}
        <Button type="submit" disabled={create.isPending || iconPending || !name.trim()}>{submitLabel}</Button>
      </form>
    </Modal>;
}
