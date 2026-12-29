"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { Button, Card, FormField, Input } from "@/components/ui/primitives";
import { IntegerInput } from "@/components/ui/integer-input";
import type { AiPostingLength } from "./ai-posting-content-model";
import {
  AiPostingSettingsCardActions,
  settingsCardContent,
  settingsCardDetails,
  settingsCardGrid,
  settingsCardRow,
  settingsCardTitle,
} from "./ai-posting-settings-card-layout";
import { useUiText } from "@/i18n/ui-text";

const id = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `entity-${Date.now()}-${Math.random().toString(36).slice(2)}`;

type LengthDraft = {
  id: string;
  name: string;
  emoji: string;
  min: string;
  max: string;
};

export function AiPostingLengthEditor({
  lengths,
  onLengths,
  onLengthRemoved,
}: {
  lengths: AiPostingLength[];
  onLengths: (value: AiPostingLength[]) => void;
  /** Called after a length is deleted so the parent can drop its id from rubrics. */
  onLengthRemoved: (lengthId: string) => void;
}) {
  const tx = useUiText();
  const [draft, setDraft] = useState<LengthDraft | null>(null);
  const saveLength = () => {
    if (!draft || !draft.name.trim() || draft.min === "") return;
    const item = {
      id: draft.id || id(),
      name: draft.name.trim(),
      emoji: draft.emoji || "✍️",
      minCharacters: Number(draft.min),
      maxCharacters: draft.max === "" ? null : Number(draft.max),
    };
    if (
      !Number.isInteger(item.minCharacters) ||
      item.minCharacters < 0 ||
      (item.maxCharacters !== null &&
        (!Number.isInteger(item.maxCharacters) ||
          item.maxCharacters < item.minCharacters))
    )
      return;
    onLengths(
      draft.id
        ? lengths.map((length) => (length.id === draft.id ? item : length))
        : [...lengths, item],
    );
    setDraft(null);
  };
  const startLengthEdit = (item: AiPostingLength) =>
    setDraft({
      id: item.id,
      name: item.name,
      emoji: item.emoji,
      min: String(item.minCharacters),
      max: item.maxCharacters === null ? "" : String(item.maxCharacters),
    });
  return (
    <Card className="space-y-3 bg-neutral-900/60">
      <div>
        <h3 className="font-semibold">{tx("Post lengths")}</h3>
        <p className="text-xs text-neutral-400">
          {tx("Set the allowed length ranges.")}
        </p>
      </div>
      <ul className={settingsCardGrid}>
        {lengths.map((length) => (
          <li
            key={length.id}
            className={`${settingsCardRow} rounded-xl border border-neutral-700 bg-neutral-950/70`}
          >
            <div className={settingsCardContent}>
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-neutral-800 text-lg">
                {length.emoji}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`text-sm ${settingsCardTitle}`} title={length.name}>
                  {length.name}
                </span>
                <span className={settingsCardDetails}>
                  {tx("{range} characters", { range: `${length.minCharacters}–${length.maxCharacters ?? "∞"}` })}
                </span>
              </span>
            </div>
            <AiPostingSettingsCardActions
              editLabel={tx("Edit length {name}", { name: length.name })}
              onEdit={() => startLengthEdit(length)}
              deleteLabel={tx("Delete length {name}", { name: length.name })}
              deleteTitle={tx("Delete length")}
              onDelete={() => {
                onLengths(lengths.filter((item) => item.id !== length.id));
                onLengthRemoved(length.id);
                if (draft?.id === length.id) setDraft(null);
              }}
            />
          </li>
        ))}
      </ul>
      {draft ? (
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-end gap-2">
          <div className="col-span-full"><IconNameField
            label={tx("Name")}
            picker={{
              compact: true, allowImages: false, icon: { type: "unicode", value: draft.emoji },
              onChange: () => undefined,
              onEmojiChange: (emoji) => setDraft({ ...draft, emoji: emoji ?? "✍️" }),
              ariaLabel: tx("Choose an emoji for the length"),
              className: "!h-10 !w-12 !min-w-12",
            }}
            input={{ value: draft.name, onChange: (e) => setDraft({ ...draft, name: e.target.value }) }}
            classic={(picker, input) => (
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2">
                <FormField label={tx("Emoji")}>{picker}</FormField>
                <FormField label={tx("Name")}>{input}</FormField>
              </div>
            )}
          /></div>
          <FormField label={tx("From, characters")}>
            <IntegerInput
              min="0"
              value={draft.min}
              onChange={(e) => setDraft({ ...draft, min: e.target.value })}
            />
          </FormField>
          <FormField label={tx("To (empty = ∞)")}>
            <IntegerInput
              min={draft.min || 0}
              value={draft.max}
              onChange={(e) => setDraft({ ...draft, max: e.target.value })}
            />
          </FormField>
          <Button
            type="button"
            onClick={saveLength}
            disabled={!draft.name.trim() || draft.min === ""}
          >
            {tx("Save")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setDraft(null)}
          >
            {tx("Cancel")}
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          onClick={() =>
            setDraft({ id: "", name: "", emoji: "✍️", min: "", max: "" })
          }
        >
          <Plus size={14} /> {" "}{tx("Add length")}
        </Button>
      )}
    </Card>
  );
}
