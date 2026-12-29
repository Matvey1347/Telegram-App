"use client";

import {
  TELEGRAM_AI_POSTING_MAX_MEDIA_GUIDANCE_LENGTH,
  TELEGRAM_AI_POSTING_MAX_MEDIA_PREFERENCES,
  TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES,
  TELEGRAM_AI_POSTING_MAX_REFERENCE_IMAGE_BYTES,
  type TelegramAiPostingMediaGuidance,
  type TelegramAiPostingReferenceAnalysisInput,
} from "@telegram-system/shared";
import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { IconPicker } from "@/components/icons/icon-picker";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import {
  Button,
  FormField,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { TelegramPostMediaUpload } from "../telegram/telegram-post-media-upload";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { api } from "@/lib/api";
import {
  AiPostingSettingsCardActions,
  settingsCardContent,
  settingsCardGrid,
  settingsCardRow,
  settingsCardTitle,
} from "./ai-posting-settings-card-layout";
import type { AiPostingMediaPreference } from "./ai-posting-media-preferences";
import { useUiText } from "@/i18n/ui-text";

function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `media-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const blankPreference = (): AiPostingMediaPreference => ({
  id: "",
  name: "",
  description: "",
  generationDescription: "",
  searchDescription: "",
  emoji: "🎨",
  references: [],
  purpose: "BOTH",
});

export function AiPostingMediaPreferenceEditor({
  channelId,
  preferences,
  onChange,
}: {
  channelId?: string;
  preferences: AiPostingMediaPreference[];
  onChange: (value: AiPostingMediaPreference[]) => void;
}) {
  const tx = useUiText();
  const [draft, setDraft] = useState<AiPostingMediaPreference | null>(null);
  const [guidanceTab, setGuidanceTab] = useState<
    keyof TelegramAiPostingMediaGuidance
  >("generationDescription");
  const [analysisStatus, setAnalysisStatus] = useState<
    "idle" | "pending" | "complete" | "failed"
  >("idle");
  const [uploading, setUploading] = useState(false);
  const [iconPending, setIconPending] = useState(false);
  const request = useRef(0);
  const analyzing = analysisStatus === "pending";
  const open = (preference: AiPostingMediaPreference | null) => {
    request.current += 1;
    setAnalysisStatus("idle");
    setGuidanceTab("generationDescription");
    setDraft(preference);
  };
  const isEditing = Boolean(draft?.id);
  const updateDraft = (patch: Partial<AiPostingMediaPreference>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));
  const analyze = async (preference: AiPostingMediaPreference) => {
    if (!channelId || !preference.references.length) return;
    const sequence = ++request.current;
    setAnalysisStatus("pending");
    const body: TelegramAiPostingReferenceAnalysisInput = {
      name: preference.name.trim(),
      description: preference.description,
      references: preference.references,
      generationDescription: preference.generationDescription ?? "",
      searchDescription: preference.searchDescription ?? "",
    };
    try {
      const response = await api.post<TelegramAiPostingMediaGuidance>(
        `/telegram-channels/${channelId}/ai-posting/media-preferences/analyze-references`,
        body,
      );
      if (request.current !== sequence) return;
      updateDraft(response.data);
      setAnalysisStatus("complete");
    } catch {
      if (request.current === sequence) setAnalysisStatus("failed");
    }
  };
  const save = () => {
    if (!draft?.name.trim()) return;
    const value = {
      ...draft,
      id: draft.id || newId(),
      name: draft.name.trim(),
    };
    onChange(
      draft.id
        ? preferences.map((item) => (item.id === draft.id ? value : item))
        : [...preferences, value],
    );
    open(null);
  };

  return (
    <section className="space-y-3" aria-label={tx("Media preferences")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">{tx("Media preferences")}</h3>
        </div>
        <Button
          type="button"
          disabled={
            preferences.length >= TELEGRAM_AI_POSTING_MAX_MEDIA_PREFERENCES
          }
          onClick={() => open(blankPreference())}
        >
          <Plus size={15} /> {" "}{tx("Add preference")}
        </Button>
      </div>

      {preferences.length >= TELEGRAM_AI_POSTING_MAX_MEDIA_PREFERENCES ? (
        <p className="text-xs text-neutral-400">
          {tx("You have reached the limit of {count} preferences.", { count: TELEGRAM_AI_POSTING_MAX_MEDIA_PREFERENCES })}
        </p>
      ) : null}
      {!preferences.length ? (
        <p className="rounded-lg border border-dashed border-neutral-800 p-4 text-sm text-neutral-500">
          {tx("No preferences yet.")}
        </p>
      ) : (
        <div className={settingsCardGrid}>
          {preferences.map((preference, index) => (
            <div
              key={preference.id}
              className={`${settingsCardRow} rounded-xl border border-neutral-700 bg-neutral-950/70`}
            >
              <div className={settingsCardContent}>
                {preference.emojiIconId ? (
                  <IconPicker
                    iconId={preference.emojiIconId}
                    onChange={(emojiIconId, icon) =>
                      onChange(
                        preferences.map((item) =>
                          item.id === preference.id
                            ? {
                                ...item,
                                emojiIconId: emojiIconId ?? undefined,
                                emoji:
                                  icon?.type === "unicode"
                                    ? icon.value
                                    : item.emoji,
                              }
                            : item,
                        ),
                      )
                    }
                    buttonLabel={tx("Preference emoji")}
                    ariaLabel={tx("Emoji of preference {number}", { number: index + 1 })}
                    allowImages
                    compact
                    className="!h-9 !w-9 !min-w-9 !rounded-lg !bg-neutral-800 !p-0.5"
                    iconClassName="!h-9 !w-9 !border-0 !bg-transparent text-lg"
                  />
                ) : (
                  <IconAvatar
                    icon={{ type: "unicode", value: preference.emoji || "🎨" }}
                    label={preference.name}
                              className="!size-9 !rounded-lg !bg-neutral-800 text-lg"
                    bordered={false}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className={settingsCardTitle} title={preference.name}>{preference.name}</p>
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="inline-flex rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-300">
                      {preference.purpose === "SEARCH"
                        ? tx("For search")
                        : preference.purpose === "GENERATION"
                          ? tx("For generation")
                          : tx("Search and generation")}
                    </span>
                    <span
                      className="shrink-0 text-[10px] text-neutral-500"
                      aria-label={tx("References: {count}", { count: preference.references.length })}
                    >
                      {tx("{count} ref.", { count: preference.references.length })}
                    </span>
                  </div>
                </div>
              </div>
              <AiPostingSettingsCardActions
                editLabel={tx("Edit preference {number}", { number: index + 1 })}
                onEdit={() => open({ ...preference })}
                deleteLabel={tx("Delete preference {number}", { number: index + 1 })}
                deleteTitle={tx("Delete preference")}
                onDelete={() =>
                  onChange(
                    preferences.filter((item) => item.id !== preference.id),
                  )
                }
              />
            </div>
          ))}
        </div>
      )}

      {draft ? (
        <Modal
          open
          onClose={() => {
            if (!uploading) open(null);
          }}
          title={
            isEditing ? tx("Edit preference") : tx("Add preference")
          }
          closeLabel={tx("Close")}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={uploading}
                onClick={() => open(null)}
              >
                {tx("Cancel")}
              </Button>
              <Button
                type="button"
                disabled={!draft.name.trim() || uploading || analyzing || iconPending}
                onClick={save}
              >
                {isEditing ? tx("Save") : tx("Add")}
              </Button>
            </div>
          }
        >
          <div className="space-y-4 pt-1">
            <IconNameField
              label={tx("Preference name")}
              picker={{
                compact: true, allowImages: true, disabled: uploading || analyzing,
                iconId: draft.emojiIconId,
                icon: draft.emojiIconId ? undefined : { type: "unicode", value: draft.emoji || "🎨" },
                onChange: (iconId, icon) => updateDraft({
                  emojiIconId: iconId ?? undefined,
                  emoji: icon?.type === "unicode" ? icon.value.slice(0, 16) : "🎨",
                }),
                onPendingChange: setIconPending,
                buttonLabel: tx("Choose an emoji"),
                ariaLabel: tx("Choose an emoji for the preference"),
              }}
              input={{
                "aria-label": tx("Preference name"), disabled: uploading || analyzing,
                value: draft.name, maxLength: 80,
                onChange: (event) => updateDraft({ name: event.target.value }),
                placeholder: tx("For example: hand-drawn business diagrams"),
              }}
              classic={(picker, input) => (
                <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
                  <div>
                    <span className="mb-1 block text-sm text-neutral-300">{tx("Emoji")}</span>
                    {picker}
                  </div>
                  <FormField label={tx("Preference name")}>{input}</FormField>
                </div>
              )}
            />
            <FormField label={tx("General concept")}>
              <Textarea
                aria-label={tx("General concept")}
                disabled={uploading || analyzing}
                value={draft.description}
                onChange={(event) =>
                  updateDraft({ description: event.target.value })
                }
                maxLength={500}
                rows={3}
                placeholder={tx("Which scenes and mood fit this preference")}
              />
            </FormField>
            <div className="space-y-2">
              <SegmentedControl
                ariaLabel={tx("Media descriptions")}
                value={guidanceTab}
                options={[
                  { value: "generationDescription", label: tx("Generation") },
                  { value: "searchDescription", label: tx("Search") },
                ]}
                onChange={setGuidanceTab}
              />
              <FormField
                label={
                  guidanceTab === "generationDescription"
                    ? tx("For generation")
                    : tx("For search")
                }
              >
                <Textarea
                  aria-label={
                    guidanceTab === "generationDescription"
                      ? tx("For generation")
                      : tx("For search")
                  }
                  disabled={uploading || analyzing}
                  value={draft[guidanceTab] ?? ""}
                  onChange={(event) =>
                    updateDraft({ [guidanceTab]: event.target.value })
                  }
                  maxLength={TELEGRAM_AI_POSTING_MAX_MEDIA_GUIDANCE_LENGTH}
                  rows={4}
                  placeholder={
                    guidanceTab === "generationDescription"
                      ? tx("How to use the references and choose the angle, light and texture")
                      : tx("What a good photo looks like, what to leave out and which queries to try")
                  }
                />
              </FormField>
            </div>
            <FormField label={tx("Use the preference for")}>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-neutral-800 bg-neutral-950 p-1">
                {(
                  [
                    ["SEARCH", "Searching"],
                    ["GENERATION", "Generating"],
                    ["BOTH", "Both"],
                  ] as const
                ).map(([purpose, label]) => (
                  <button
                    key={purpose}
                    type="button"
                    aria-pressed={(draft.purpose ?? "BOTH") === purpose}
                    onClick={() => updateDraft({ purpose })}
                    className={`rounded-md px-2 py-2 text-xs transition ${
                      (draft.purpose ?? "BOTH") === purpose
                        ? "bg-blue-600 text-white"
                        : "text-neutral-400 hover:bg-neutral-800 hover:text-white"
                    }`}
                  >
                    {tx(label)}
                  </button>
                ))}
              </div>
            </FormField>
            <div>
              <p className="mb-1 text-sm font-medium text-neutral-200">
                {tx("Visual references · up to {count}", { count: TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES })}
              </p>
              <TelegramPostMediaUpload
                value={draft.references.map((url) => ({
                  kind: "PHOTO" as const,
                  url,
                }))}
                disabled={analyzing}
                onUploadingChange={setUploading}
                onChange={(items) => {
                  const references = items.map((item) => item.url);
                  const next = { ...draft, references };
                  updateDraft({ references });
                  if (
                    references.some((url) => !draft.references.includes(url))
                  ) {
                    void analyze(next);
                  } else {
                    setAnalysisStatus("idle");
                  }
                }}
                allowedKinds={["PHOTO"]}
                maxItems={TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES}
                maxFileSizeBytes={TELEGRAM_AI_POSTING_MAX_REFERENCE_IMAGE_BYTES}
                label={tx("Add references")}
                dropAreaLabel={tx("Reference area of the preference")}
                dropPrompt={tx("Drop an image here or paste it with ⌘/Ctrl+V")}
                browseLabel={tx("Choose files")}
                sizeHint={tx("JPEG, PNG or WebP up to 10 MB · up to {count} images", { count: TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES })}
                removeLabel={tx("Delete reference")}
                showUrlInput={false}
              />
              {analysisStatus !== "idle" && (
                <p
                  role="status"
                  className={
                    analysisStatus === "failed"
                      ? "mt-2 text-sm text-rose-300"
                      : "mt-2 text-sm text-neutral-300"
                  }
                >
                  {analyzing
                    ? tx("AI is studying the references…")
                    : analysisStatus === "complete"
                      ? tx("AI updated the descriptions for generation and search.")
                      : tx("The analysis did not finish. The references and previous descriptions are still in the form.")}
                </p>
              )}
              {channelId && draft.references.length > 0 && !analyzing && (
                <Button
                  className="mt-2 !px-2 !py-1.5 text-xs"
                  variant="secondary"
                  disabled={uploading}
                  onClick={() => void analyze(draft)}
                >
                  {analysisStatus === "failed"
                    ? tx("Repeat the analysis")
                    : tx("Update descriptions from the references")}
                </Button>
              )}
            </div>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
