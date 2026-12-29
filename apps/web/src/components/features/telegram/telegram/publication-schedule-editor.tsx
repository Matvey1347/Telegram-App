import { useEffect } from "react";
import { Plus, Trash2 } from "lucide-react";
import type {
  ResolvedEmoji,
  TelegramPublicationScheduleInput,
  TelegramPublicationSlotKind,
} from "@telegram-system/shared";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import {
  Button,
  FormField,
  Input,
  Select,
  TimeInput,
  canonicalizeTimeInputValue,
} from "@/components/ui/primitives";
import { usePublicationScheduleText } from "./use-publication-schedule-text";

const PUBLICATION_SLOT_KINDS = ["CONTENT", "AD", "AD_VP"] as const;

/** What a slot is for: an advertising slot may be kept for mutual promotion. */
export const publicationSlotPurpose = (slot: { kind: TelegramPublicationSlotKind; isForVp?: boolean }) =>
  slot.kind === "AD" && slot.isForVp ? "AD_VP" as const : slot.kind;

export function sortPublicationSlots<T extends { time: string }>(
  slots: readonly T[],
): T[] {
  return [...slots].sort((a, b) =>
    (canonicalizeTimeInputValue(a.time) ?? "99:99").localeCompare(
      canonicalizeTimeInputValue(b.time) ?? "99:99",
    ),
  );
}

export function PublicationScheduleEditor({
  draft,
  icon,
  onIconChange,
  onIconPending,
  onChange,
}: {
  draft: TelegramPublicationScheduleInput;
  icon: ResolvedEmoji | null;
  onIconChange: (iconId: string | null, icon?: ResolvedEmoji | null) => void;
  /** A chosen emoji is saved first: until then the schedule would be saved without it. */
  onIconPending?: (pending: boolean) => void;
  onChange: (next: TelegramPublicationScheduleInput) => void;
}) {
  const { say } = usePublicationScheduleText();
  useEffect(() => () => onIconPending?.(false), [onIconPending]);
  const patchSlot = (
    index: number,
    patch: Partial<TelegramPublicationScheduleInput["slots"][number]>,
  ) =>
    onChange({
      ...draft,
      slots: draft.slots.map((slot, i) =>
        i === index ? { ...slot, ...patch } : slot,
      ),
    });
  return (
    <section className="space-y-5">
      <IconNameField
        label={say("publicationSchedules.name")}
        picker={{
          compact: true, iconOnly: true, iconId: draft.iconId, icon, onChange: onIconChange, onPendingChange: onIconPending,
          buttonLabel: say("publicationSchedules.addEmoji"),
        }}
        input={{
          required: true, value: draft.name, placeholder: say("publicationSchedules.namePlaceholder"),
          onChange: (event) => onChange({ ...draft, name: event.target.value }),
        }}
        classic={(picker, input) => (
          <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)]">
            <FormField label={say("publicationSchedules.emoji")}>{picker}</FormField>
            <FormField label={say("publicationSchedules.name")} required>{input}</FormField>
          </div>
        )}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-neutral-100">
            {say("publicationSchedules.slots")}
          </h3>
          <p className="text-xs text-neutral-500">
            {say("publicationSchedules.slotsHint")}
          </p>
        </div>
        <Button
          type="button"
          onClick={() =>
            onChange({
              ...draft,
              slots: sortPublicationSlots([
                ...draft.slots,
                { title: say("publicationSchedules.newSlot"), kind: "CONTENT" as const, time: "12:00" },
              ]),
            })
          }
        >
          <Plus size={16} /> {say("publicationSchedules.addSlot")}
        </Button>
      </div>
      <div className="space-y-2">
        {draft.slots.map((slot, index) => (
          <div
            key={slot.id ?? index}
            className="grid gap-2 rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 sm:grid-cols-[minmax(0,1fr)_180px_150px_120px_44px]"
          >
            <Input
              aria-label={say("publicationSchedules.slotTitle", { number: index + 1 })}
              value={slot.title}
              onChange={(event) =>
                patchSlot(index, { title: event.target.value })
              }
            />
            <Select
              aria-label={say("publicationSchedules.slotType", { number: index + 1 })}
              value={publicationSlotPurpose(slot)}
              onChange={(event) =>
                patchSlot(index, {
                  kind: event.target.value === "CONTENT" ? "CONTENT" : "AD",
                  isForVp: event.target.value === "AD_VP",
                  isOptional:
                    event.target.value === "CONTENT" ? slot.isOptional : false,
                })
              }
            >
              {PUBLICATION_SLOT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {say(`publicationSchedules.kind.${kind}`)}
                </option>
              ))}
            </Select>
            {slot.kind === "CONTENT" ? (
              <Select
                aria-label={say("publicationSchedules.slotRequirement", { number: index + 1 })}
                value={slot.isOptional ? "optional" : "required"}
                onChange={(event) =>
                  patchSlot(index, {
                    isOptional: event.target.value === "optional",
                  })
                }
              >
                <option value="required">{say("publicationSchedules.required")}</option>
                <option value="optional">{say("publicationSchedules.optional")}</option>
              </Select>
            ) : (
              <span aria-hidden="true" />
            )}
            <TimeInput
              aria-label={say("publicationSchedules.slotTime", { number: index + 1 })}
              value={slot.time}
              onChange={(event) =>
                patchSlot(index, { time: event.target.value })
              }
              onBlur={(event) => {
                const time = canonicalizeTimeInputValue(event.target.value);
                if (!time) return;
                const slots = draft.slots.map((item, i) =>
                  i === index ? { ...item, time } : item,
                );
                onChange({ ...draft, slots: sortPublicationSlots(slots) });
              }}
            />
            <Button
              type="button"
              variant="danger"
              aria-label={say("publicationSchedules.removeSlot", { number: index + 1 })}
              onClick={() =>
                onChange({
                  ...draft,
                  slots: draft.slots.filter((_, i) => i !== index),
                })
              }
            >
              <Trash2 size={16} />
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}
