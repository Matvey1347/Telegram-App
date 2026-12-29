"use client";
import { useLeadText } from "./lead-copy";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useModalAction } from "@/hooks/use-modal-action";
import type { LeadMaterialInput } from "@telegram-system/shared";
import {
  Button,
  DateInput,
  FormField,
  Input,
  Modal,
  Textarea,
  TimeInput,
} from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { invalidateLeadResults } from "@/lib/features/growth/lead-discovery-query";
import { useUiText } from "@/i18n/ui-text";
type MaterialRow = {
  externalMessageId: string;
  text: string;
  date: string;
  time: string;
  messageUrl: string;
};
const empty = (): MaterialRow => ({
  externalMessageId: "",
  text: "",
  date: new Date().toISOString().slice(0, 10),
  time: "12:00",
  messageUrl: "",
});
export function materialRows(rows: MaterialRow[]): LeadMaterialInput[] {
  if (!rows.length || rows.length > 20) throw new Error("Batch limit");
  return rows.map((v) => {
    const publishedAt = new Date(`${v.date}T${v.time}:00Z`);
    if (
      !/^[A-Za-z0-9_.:-]{1,120}$/.test(v.externalMessageId.trim()) ||
      !v.text.trim() ||
      v.text.length > 4096 ||
      !Number.isFinite(publishedAt.getTime()) ||
      publishedAt.toISOString().slice(0, 16) !== `${v.date}T${v.time}`
    )
      throw new Error("Invalid material");
    return {
      externalMessageId: v.externalMessageId.trim(),
      text: v.text,
      publishedAt: publishedAt.toISOString(),
      ...(v.messageUrl.trim() ? { messageUrl: v.messageUrl.trim() } : {}),
    };
  });
}
export function LeadMaterialImport({
  workspace,
  source,
  onClose,
}: {
  workspace: string;
  source: string;
  onClose: () => void;
}) {
  const tx = useUiText();
  const t = useLeadText();
  const client = useQueryClient();
  const [rows, setRows] = useState([empty()]);
  const [validation, setValidation] = useState(false);
  const update = (i: number, patch: Partial<MaterialRow>) =>
    setRows(rows.map((v, n) => (n === i ? { ...v, ...patch } : v)));
  const action = useModalAction();
  const submit = async () => {
    let items: LeadMaterialInput[];
    try {
      items = materialRows(rows);
      setValidation(false);
    } catch {
      setValidation(true);
      return;
    }
    const result = await action.run(
      async () => {
        const data = await leadDiscoveryApi.materials(source, items);
        await invalidateLeadResults(client, workspace);
        return data;
      },
      {
        successMessage: (data) =>
          `${t(tx("Materials imported."))} ${tx("Changed {changed} · Unchanged {unchanged} · Filtered {filtered}", { changed: data.changed, unchanged: data.unchanged, filtered: data.filtered })} · ${data.gap ? tx("Coverage gap remains") : tx("No gap reported")}`,
        errorMessage: t(
          tx("Materials were not imported. Check source grants, limits and original identities."),
        ),
      },
    );
    if (result.status === "success") onClose();
  };
  return (
    <Modal
      open
      title={t(tx("Import permitted materials"))}
      onClose={onClose}
      loading={action.pending}
      footer={
        <Button
          className="max-w-full !whitespace-normal"
          loading={action.pending}
          onClick={() => void submit()}
        >
          {t(tx("Import materials"))}
        </Button>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="text-sm text-neutral-400">
          {t(
            tx("Up to 20 text materials from an approved source. No media downloads, AI calls or messages are triggered."),
          )}
        </p>
        {rows.map((row, i) => (
          <fieldset
            key={i}
            className="space-y-3 border-t border-neutral-800 pt-3"
          >
            <legend className="text-sm">{tx("Material")}{" "}{i + 1}</legend>
            <FormField label={t(tx("External message ID"))}>
              <Input
                aria-label={tx("Material {n} message ID", { n: i + 1 })}
                value={row.externalMessageId}
                maxLength={120}
                onChange={(e) =>
                  update(i, { externalMessageId: e.target.value })
                }
              />
            </FormField>
            <FormField label={t(tx("Permitted source text"))}>
              <Textarea
                aria-label={tx("Material {n} text", { n: i + 1 })}
                value={row.text}
                maxLength={4096}
                rows={4}
                onChange={(e) => update(i, { text: e.target.value })}
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label={t(tx("Published date (UTC)"))}>
                <DateInput
                  aria-label={tx("Material {n} date", { n: i + 1 })}
                  value={row.date}
                  onChange={(e) => update(i, { date: e.target.value })}
                />
              </FormField>
              <FormField label={t(tx("Time (UTC)"))}>
                <TimeInput
                  aria-label={tx("Material {n} time", { n: i + 1 })}
                  value={row.time}
                  onChange={(e) => update(i, { time: e.target.value })}
                />
              </FormField>
            </div>
            <FormField label={t(tx("Original message link (optional)"))}>
              <Input
                aria-label={tx("Material {n} original link", { n: i + 1 })}
                value={row.messageUrl}
                maxLength={500}
                onChange={(e) => update(i, { messageUrl: e.target.value })}
              />
            </FormField>
            {rows.length > 1 ? (
              <Button
                className="max-w-full !whitespace-normal"
                variant="secondary"
                type="button"
                onClick={() => setRows(rows.filter((_, n) => n !== i))}
              >
                {t(tx("Remove material"))}
              </Button>
            ) : null}
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            className="max-w-full !whitespace-normal"
            variant="secondary"
            type="button"
            disabled={rows.length >= 20}
            onClick={() => setRows([...rows, empty()])}
          >
            {t(tx("Add material"))}
          </Button>
        </div>
        {validation ? (
          <p role="alert">
            {t(
              tx("Provide a valid message ID, text and UTC publication date for every material."),
            )}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
