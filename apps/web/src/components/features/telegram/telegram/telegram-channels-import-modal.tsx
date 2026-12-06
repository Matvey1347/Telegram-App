"use client";

import { useForm } from "react-hook-form";
import { useState } from "react";
import { parseExactTelegramPrivateInvite } from "@telegram-system/shared/telegram-private-invite";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useI18n } from "@/providers/i18n-provider";
import { PublicChannelImportPanel } from "./public-channel-import-panel";
import { PrivateChannelImportPanel } from "./private-channel-import-panel";
import { isPrivateInviteInput } from "./private-invite-input";
import { usePublicChannelImport } from "./use-public-channel-import";
import { usePrivateChannelImport } from "./use-private-channel-import";

type ImportMode = "single" | "public" | "private";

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
  const [mode, setMode] = useState<ImportMode>("single");
  const [privateDraft, setPrivateDraft] = useState<{
    scope: string;
    value: string;
    retryKey: string;
  } | null>(null);
  const publicBatch = usePublicChannelImport(open && mode === "public");
  const privateJob = usePrivateChannelImport(open && mode === "private");
  if (privateDraft && (!open || privateDraft.scope !== privateJob.scopeKey)) {
    setPrivateDraft(null);
  }
  const setPrivateInput = (value: string) => {
    if (!value) {
      setPrivateDraft(null);
      return;
    }
    const newRetryKey = crypto.randomUUID();
    const inviteHash = parseExactTelegramPrivateInvite(value)?.inviteHash;
    setPrivateDraft((previous) => ({
      scope: privateJob.scopeKey,
      value,
      retryKey:
        previous?.scope === privateJob.scopeKey &&
        inviteHash &&
        parseExactTelegramPrivateInvite(previous.value)?.inviteHash ===
          inviteHash
          ? previous.retryKey
          : newRetryKey,
    }));
  };
  const {
    register,
    handleSubmit,
    getValues,
    reset,
    formState: { errors },
  } = useForm<{ input: string }>({ defaultValues: { input: "" } });
  const routePrivateInvite = (value: string) => {
    setPrivateInput(value.trim());
    setMode("private");
    reset({ input: "" });
  };
  const close = () => {
    setPrivateInput("");
    if (isPrivateInviteInput(getValues("input"))) reset({ input: "" });
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title="Import">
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
            {
              value: "private",
              label: t("telegram.channels.privateImport.mode"),
            },
          ]}
          ariaLabel={t("telegram.channels.publicImport.importMode")}
          onChange={(next) => {
            if (
              next === "private" &&
              isPrivateInviteInput(getValues("input"))
            ) {
              routePrivateInvite(getValues("input"));
              return;
            }
            if (next !== "private") setPrivateInput("");
            setMode(next);
          }}
          disabled={isSubmitting}
        />
      </div>
      {mode === "public" ? (
        <PublicChannelImportPanel batch={publicBatch} />
      ) : mode === "private" ? (
        <PrivateChannelImportPanel
          job={privateJob}
          value={privateDraft?.value ?? ""}
          retryKey={privateDraft?.retryKey}
          onChange={setPrivateInput}
          onAccepted={() =>
            setPrivateDraft((current) =>
              current === privateDraft ? null : current,
            )
          }
        />
      ) : (
        <form
          className="space-y-3"
          onSubmit={handleSubmit((values) => {
            if (isPrivateInviteInput(values.input)) {
              routePrivateInvite(values.input);
              return;
            }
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
              autoComplete="off"
              onPaste={(event) => {
                const value = event.clipboardData.getData("text/plain");
                if (!isPrivateInviteInput(value)) return;
                event.preventDefault();
                routePrivateInvite(value);
              }}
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
            {t("telegram.channels.privateImport.singleHint")}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={close}>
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
