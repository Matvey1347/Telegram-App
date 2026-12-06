"use client";

import { useForm } from "react-hook-form";
import { useState } from "react";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useI18n } from "@/providers/i18n-provider";
import { PublicChannelImportPanel } from "./public-channel-import-panel";
import { usePublicChannelImport } from "./use-public-channel-import";

export function ImportChannelModal({
  open,
  onClose,
  onSubmit,
  isSubmitting,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: string) => void;
  isSubmitting: boolean;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"single" | "public">("single");
  const publicBatch = usePublicChannelImport(open && mode === "public");
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<{ input: string }>({ defaultValues: { input: "" } });
  return (
    <Modal open={open} onClose={onClose} title="Import">
      <div className="mb-3">
        <SegmentedControl
          value={mode}
          options={[
            {
              value: "single",
              label: t("telegram.channels.publicImport.single"),
            },
            {
              value: "public",
              label: t("telegram.channels.publicImport.mode"),
            },
          ]}
          ariaLabel={t("telegram.channels.publicImport.importMode")}
          onChange={setMode}
          disabled={isSubmitting}
        />
      </div>
      {mode === "public" ? (
        <PublicChannelImportPanel batch={publicBatch} />
      ) : (
        <form
          className="space-y-3"
          onSubmit={handleSubmit((values) => {
            onSubmit(values.input);
            reset({ input: "" });
          })}
        >
          <FormField
            label="Username, Telegram link, invite link or exact title"
            required
            error={errors.input ? "Required field" : undefined}
          >
            <Input
              placeholder="@channel, https://t.me/channel, https://t.me/+invite or Channel title"
              {...register("input", {
                required: true,
                validate: (value) =>
                  String(value || "").trim().length > 0 || "Required field",
                maxLength: 300,
              })}
            />
          </FormField>
          <p className="text-xs leading-5 text-slate-400">
            Private invite links may join the channel using the connected
            Telegram account. Private channels cannot be found by title unless
            the account already has access.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Importing..." : "Import"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
