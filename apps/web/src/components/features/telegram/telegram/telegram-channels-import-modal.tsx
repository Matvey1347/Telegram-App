"use client";

import { useState } from "react";
import { parseExactTelegramPrivateInvite } from "@telegram-system/shared/telegram-private-invite";
import { Modal } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useI18n } from "@/providers/i18n-provider";
import { PublicChannelImportPanel } from "./public-channel-import-panel";
import { PrivateChannelImportPanel } from "./private-channel-import-panel";
import { MixedChannelImportPanel } from "./mixed-channel-import-panel";
import { isPrivateInviteInput } from "./private-invite-input";
import { usePublicChannelImport } from "./use-public-channel-import";
import { usePrivateChannelImport } from "./use-private-channel-import";
import { useMixedChannelImport } from "./use-mixed-channel-import";

type ImportMode = "single" | "public" | "private" | "mixed";

export function ImportChannelModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<ImportMode>("single");
  const [privateDraft, setPrivateDraft] = useState<{
    scope: string;
    value: string;
    retryKey: string;
  } | null>(null);
  const [singleDraft, setSingleDraft] = useState<{
    scope: string;
    value: string;
  } | null>(null);
  const publicBatch = usePublicChannelImport(
    open && (mode === "single" || mode === "public"),
  );
  const privateJob = usePrivateChannelImport(open && mode === "private");
  const mixedJob = useMixedChannelImport(open && mode === "mixed");
  const singleInput =
    singleDraft?.scope === publicBatch.scopeKey ? singleDraft.value : "";
  const setSingleInput = (value: string) =>
    setSingleDraft(value ? { scope: publicBatch.scopeKey, value } : null);
  if (
    singleDraft &&
    (singleDraft.scope !== publicBatch.scopeKey ||
      (!open && isPrivateInviteInput(singleDraft.value)))
  ) {
    setSingleDraft(null);
  }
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
  const routePrivateInvite = (value: string) => {
    setPrivateInput(value.trim());
    setMode("private");
    setSingleInput("");
  };
  const close = () => {
    setPrivateInput("");
    if (isPrivateInviteInput(singleInput)) setSingleInput("");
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
            {
              value: "mixed",
              label: t("telegram.channels.mixedImport.mode"),
            },
          ]}
          ariaLabel={t("telegram.channels.publicImport.importMode")}
          onChange={(next) => {
            if (next === "private" && isPrivateInviteInput(singleInput)) {
              routePrivateInvite(singleInput);
              return;
            }
            if (next !== "private") setPrivateInput("");
            setMode(next);
          }}
          disabled={publicBatch.busy || privateJob.busy || mixedJob.busy}
        />
      </div>
      {mode === "mixed" ? (
        <MixedChannelImportPanel
          key={JSON.stringify([mixedJob.scopeKey, open])}
          job={mixedJob}
        />
      ) : mode === "public" ? (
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
        <PublicChannelImportPanel
          batch={publicBatch}
          single={{
            value: singleInput,
            onChange: setSingleInput,
            onPrivateInvite: routePrivateInvite,
            onClose: close,
          }}
        />
      )}
    </Modal>
  );
}
