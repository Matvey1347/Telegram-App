"use client";
import { useLeadText } from "./lead-copy";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useModalAction } from "@/hooks/use-modal-action";
import type { LeadSourceInput } from "@telegram-system/shared";
import {
  Button,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import { useUiText } from "@/i18n/ui-text";
export function LeadSourceImport({
  workspace,
  onClose,
}: {
  workspace: string;
  onClose: () => void;
}) {
  const tx = useUiText();
  const t = useLeadText();
  const client = useQueryClient();
  const [text, setText] = useState("");
  const [format, setFormat] = useState<"TEXT" | "CSV">("TEXT");
  const [reference, setReference] = useState("");
  const action = useModalAction();
  const [previewData, setPreviewData] = useState<Awaited<
    ReturnType<typeof leadDiscoveryApi.preview>
  > | null>(null);
  const referenceValid = /^(policy|consent):[A-Za-z0-9_.-]{1,80}$/.test(
    reference.trim(),
  );
  const importable = (previewData?.rows ?? []).filter(
    (v) => !v.error && !v.existingId,
  );
  const [partial, setPartial] = useState<
    { reference: string; error: string }[]
  >([]);
  const runPreview = async () => {
    const result = await action.run(
      () => leadDiscoveryApi.preview({ text, format }),
      {
        errorMessage: t(
          tx("Import preview failed. Check format and the 100-source limit."),
        ),
      },
    );
    if (result.status === "success") setPreviewData(result.value);
  };
  const commit = async () => {
    const result = await action.run(
      async () => {
        const data = await leadDiscoveryApi.importSources(
          importable.map(
            (v) =>
              ({
                type: "TELEGRAM_CHANNEL",
                reference: v.reference,
                processingReference: reference.trim(),
              }) satisfies LeadSourceInput,
          ),
        );
        await client.invalidateQueries({
          queryKey: leadKeys.sourcesRoot(workspace),
        });
        return data;
      },
      {
        successMessage: (data) =>
          data.errors.length
            ? ""
            : `${t(tx("Sources imported."))} ${tx("Created {created} · Existing {existing} · Errors {errors}", { created: data.created, existing: data.existing, errors: data.errors.length })}`,
        errorMessage: t(
          "Import failed. Existing sources remain unchanged; retry explicitly.",
        ),
      },
    );
    if (result.status !== "success") return;
    if (result.value.errors.length) setPartial(result.value.errors);
    else onClose();
  };
  const changeText = (next: string) => {
    setText(next);
    setPreviewData(null);
    setPartial([]);
  };
  return (
    <Modal
      open
      title={t(tx("Import source list"))}
      onClose={onClose}
      loading={action.pending}
      footer={
        <div className="flex flex-wrap gap-2">
          <Button
            className="max-w-full !whitespace-normal"
            variant="secondary"
            disabled={!text.trim()}
            onClick={() => void runPreview()}
          >
            {t(tx("Preview sources"))}
          </Button>
          {previewData ? (
            <Button
              className="max-w-full !whitespace-normal"
              disabled={!importable.length || !referenceValid}
              loading={action.pending}
              onClick={() => void commit()}
            >
              {t(tx("Import valid new sources"))}
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-neutral-400">
          {t(
            "At most 100 sources. Preview first; imports never join channels or enable monitoring.",
          )}
        </p>
        <FormField label={t("Format")}>
          <Select
            aria-label={tx("Source import format")}
            value={format}
            onChange={(e) => {
              setFormat(e.target.value as "TEXT" | "CSV");
              setPreviewData(null);
            }}
          >
            <option value="TEXT">{t(tx("Text list"))}</option>
            <option value="CSV">{tx("CSV")}</option>
          </Select>
        </FormField>
        <FormField label={t(tx("Source list"))}>
          <Textarea
            aria-label={t(tx("Source list"))}
            rows={6}
            maxLength={32000}
            value={text}
            placeholder="@source_one&#10;https://t.me/source_two"
            onChange={(e) => changeText(e.target.value)}
          />
        </FormField>
        <FormField label={t(tx("Approved processing reference"))}>
          <Input
            aria-label={tx("Import processing reference")}
            value={reference}
            placeholder="policy:approved-source-record"
            maxLength={90}
            onChange={(e) => setReference(e.target.value)}
          />
        </FormField>
        {partial.length ? (
          <p role="alert" className="text-sm text-amber-200">
            {partial.map((v) => (
              <span className="block break-words" key={v.reference}>
                {v.reference}: {v.error}
              </span>
            ))}
          </p>
        ) : null}
        {previewData ? (
          <div className="space-y-2">
            <p className="text-sm">{tx("Valid rows:")}{" "}{previewData.validCount}</p>
            <ol className="max-h-64 space-y-2 overflow-y-auto text-xs">
              {previewData.rows.map((v, i) => (
                <li
                  key={i}
                  className="break-words border-t border-neutral-800 pt-2"
                >
                  <strong>{v.reference}</strong>
                  <p className={v.error ? "text-rose-300" : "text-neutral-400"}>
                    {v.error ??
                      (v.existingId
                        ? tx("Already exists — skipped")
                        : tx("Ready for import"))}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
