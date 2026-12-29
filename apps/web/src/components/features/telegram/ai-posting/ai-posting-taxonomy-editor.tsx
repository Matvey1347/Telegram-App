"use client";

import { useState } from "react";
import {
  Layers3,
  Plus,
  Target,
  Trash2,
  ChevronDown,
} from "lucide-react";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { ResolvedEmoji } from "@telegram-system/shared";
import {
  Button,
  Card,
  CustomSelect,
  FormField,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import type {
  AiPostingLength,
  AiPostingRubric,
  AiPostingSphere,
} from "./ai-posting-content-model";
import type { AiPostingMediaPreference } from "./ai-posting-media-preferences";

import {
  AiPostingSettingsCardActions,
  settingsCardContent,
  settingsCardDetails,
  settingsCardGrid,
  settingsCardRow,
  settingsCardTitle,
} from "./ai-posting-settings-card-layout";
import { AiPostingLengthEditor } from "./ai-posting-length-editor";
import { useUiText } from "@/i18n/ui-text";

const id = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `entity-${Date.now()}-${Math.random().toString(36).slice(2)}`;
type Section = "spheres" | "rubrics" | "lengths";

export function AiPostingTaxonomyEditor({
  spheres,
  rubrics,
  lengths,
  mediaPreferences,
  iconPresentations = {},
  onSpheres,
  onRubrics,
  onLengths,
}: {
  spheres: AiPostingSphere[];
  rubrics: AiPostingRubric[];
  lengths: AiPostingLength[];
  mediaPreferences: AiPostingMediaPreference[];
  iconPresentations?: Record<string, ResolvedEmoji>;
  onSpheres: (value: AiPostingSphere[]) => void;
  onRubrics: (value: AiPostingRubric[]) => void;
  onLengths: (value: AiPostingLength[]) => void;
}) {
  const tx = useUiText();
  const [section, setSection] = useState<Section>("spheres");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [editingSphereId, setEditingSphereId] = useState<string | null>(null);
  const [editingRubricId, setEditingRubricId] = useState<string | null>(null);
  // These windows have no Save: closing one keeps the edits, so it waits for the chosen emoji.
  const [iconPending, setIconPending] = useState(false);
  const roots = spheres.filter((sphere) => !sphere.parentId);
  const editingSphere =
    spheres.find((sphere) => sphere.id === editingSphereId) ?? null;
  const editingRubric =
    rubrics.find((rubric) => rubric.id === editingRubricId) ?? null;
  const addSphere = (parentId: string | null = null) => {
    const next = {
      id: id(),
      name: "",
      emoji: "✨",
      tier: (parentId ? "SECONDARY" : "PRIMARY") as AiPostingSphere["tier"],
      parentId,
      description: "",
      sources: [],
      mediaPreferenceId: null,
    };
    onSpheres([...spheres, next]);
    if (parentId)
      setExpanded((value) =>
        value.includes(parentId) ? value : [...value, parentId],
      );
    setEditingSphereId(next.id);
  };
  const addRubric = () => {
    const next = {
      id: id(),
      sphereId: roots[0]?.id ?? null,
      name: "",
      emoji: "📝",
      description: "",
      goal: "",
      lengthIds: lengths.map((item) => item.id),
    };
    onRubrics([...rubrics, next]);
    setEditingRubricId(next.id);
  };
  const patchSphere = (sphereId: string, patch: Partial<AiPostingSphere>) =>
    onSpheres(
      spheres.map((item) =>
        item.id === sphereId ? { ...item, ...patch } : item,
      ),
    );
  const patchRubric = (rubricId: string, patch: Partial<AiPostingRubric>) =>
    onRubrics(
      rubrics.map((item) =>
        item.id === rubricId ? { ...item, ...patch } : item,
      ),
    );
  const deleteSphere = (sphereId: string) => {
    const descendants = new Set([
      sphereId,
      ...spheres
        .filter((item) => item.parentId === sphereId)
        .map((item) => item.id),
    ]);
    onSpheres(spheres.filter((item) => !descendants.has(item.id)));
    onRubrics(
      rubrics.filter(
        (item) => !item.sphereId || !descendants.has(item.sphereId),
      ),
    );
    setEditingSphereId(null);
  };
  const sourceText = (sphere: AiPostingSphere) => sphere.sources.join("\n");
  const patchSources = (sphere: AiPostingSphere, value: string) =>
    patchSphere(sphere.id, {
      sources: value
        .split(/\n/)
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 10),
    });

  return (
    <div className="min-w-0 space-y-3">
      <div
        role="tablist"
        aria-label={tx("Content settings")}
        className="flex w-full flex-wrap gap-1 rounded-lg border border-neutral-800 bg-neutral-950 p-1"
      >
        {(
          [
            ["spheres", "Topic areas", Layers3],
            ["rubrics", "Rubrics", Target],
            ["lengths", "Lengths", null],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={section === key}
            onClick={() => setSection(key)}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm ${section === key ? "bg-blue-600 text-white" : "text-neutral-400 hover:bg-neutral-800"}`}
          >
            {Icon ? <Icon size={15} aria-hidden="true" /> : null}
            {tx(label)}
          </button>
        ))}
      </div>

      {section === "spheres" ? (
        <Card className="space-y-3 bg-neutral-900/60">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">{tx("Topic areas and subareas")}</h3>
              <p className="text-xs text-neutral-400">
                {tx("Open an area to see its subareas. You can edit each one separately.")}
              </p>
            </div>
            <Button type="button" onClick={() => addSphere()}>
              <Plus size={15} /> {" "}{tx("Add area")}
            </Button>
          </div>
          {!roots.length ? (
            <p className="text-sm text-neutral-500">{tx("No topic areas yet.")}</p>
          ) : (
            <div className={settingsCardGrid}>
              {roots.map((sphere) => {
                const children = spheres.filter(
                  (item) => item.parentId === sphere.id,
                );
                const isExpanded = expanded.includes(sphere.id);
                return (
                  <div
                    key={sphere.id}
                    className={`min-w-0 overflow-hidden rounded-xl border ${sphere.tier === "PRIMARY" ? "border-blue-700/70 bg-blue-950/25" : "border-neutral-700 bg-neutral-950/70"}`}
                  >
                    <div className={settingsCardRow}>
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpanded((value) =>
                            isExpanded
                              ? value.filter((entry) => entry !== sphere.id)
                              : [...value, sphere.id],
                          )
                        }
                        className={settingsCardContent}
                      >
                        {sphere.emojiIconId &&
                        iconPresentations[sphere.emojiIconId] ? (
                          <IconAvatar
                            icon={iconPresentations[sphere.emojiIconId]}
                            label={sphere.name}
                            size="md"
                          />
                        ) : (
                          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-neutral-800 text-xl">
                            {sphere.emoji || "✨"}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className={settingsCardTitle} title={sphere.name}>
                            {sphere.name || tx("New area")}
                          </span>
                          <span className={settingsCardDetails}>
                            {sphere.tier === "PRIMARY"
                              ? tx("Primary")
                              : tx("Secondary")}{" "}
                            · {tx("{count} subareas", { count: children.length })}
                          </span>
                        </span>
                        <ChevronDown
                          size={16}
                          className={`shrink-0 text-neutral-400 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                        />
                      </button>
                      <AiPostingSettingsCardActions
                        editLabel={tx("Edit area {name}", { name: sphere.name || tx("without a name") })}
                        onEdit={() => setEditingSphereId(sphere.id)}
                        deleteLabel={tx("Delete area {name} and its subareas", { name: sphere.name || tx("without a name") })}
                        deleteTitle={tx("Delete the area with its subareas")}
                        onDelete={() => deleteSphere(sphere.id)}
                      />
                    </div>
                    {isExpanded ? (
                      <div className="space-y-2 border-t border-neutral-800/80 p-2">
                        {children.map((child) => (
                          <div
                            key={child.id}
                            className={`${settingsCardRow} rounded-lg border border-neutral-800 bg-neutral-900/80`}
                          >
                            <div className={settingsCardContent}>
                              {child.emojiIconId &&
                              iconPresentations[child.emojiIconId] ? (
                                <IconAvatar
                                  icon={iconPresentations[child.emojiIconId]}
                                  label={child.name}
                                  size="sm"
                                />
                              ) : (
                                <span className="grid size-9 shrink-0 place-items-center rounded-md bg-neutral-800 text-lg">
                                  {child.emoji || "✨"}
                                </span>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className={`text-sm ${settingsCardTitle}`} title={child.name}>{child.name || tx("New subarea")}</p>
                                <p className={`line-clamp-2 ${settingsCardDetails}`}>{child.description || tx("No description")}</p>
                              </div>
                            </div>
                            <AiPostingSettingsCardActions
                              editLabel={tx("Edit subarea {name}", { name: child.name || tx("without a name") })}
                              onEdit={() => setEditingSphereId(child.id)}
                              deleteLabel={tx("Delete subarea {name}", { name: child.name || tx("without a name") })}
                              onDelete={() => deleteSphere(child.id)}
                            />
                          </div>
                        ))}
                        <Button type="button" className="h-9 px-3 text-sm" onClick={() => addSphere(sphere.id)}>
                          <Plus size={14} /> {" "}{tx("Add subarea")}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      ) : null}

      {section === "rubrics" ? (
        <Card className="space-y-3 bg-neutral-900/60">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">{tx("Rubrics")}</h3>
              <p className="text-xs text-neutral-400">
                {tx("Rubrics are shown in short form. Open one for editing to see all its fields.")}
              </p>
            </div>
            <Button type="button" onClick={addRubric}>
              <Plus size={15} /> {" "}{tx("Add rubric")}
            </Button>
          </div>
          {!rubrics.length ? (
            <p className="text-sm text-neutral-500">{tx("No rubrics yet.")}</p>
          ) : (
            <div className={settingsCardGrid}>
              {rubrics.map((rubric) => {
                const sphere = spheres.find((item) => item.id === rubric.sphereId);
                return (
                  <div key={rubric.id} className={`${settingsCardRow} rounded-xl border border-neutral-700 bg-neutral-950/70`}>
                    <div className={settingsCardContent}>
                      {rubric.emojiIconId && iconPresentations[rubric.emojiIconId] ? (
                        <IconAvatar icon={iconPresentations[rubric.emojiIconId]} label={rubric.name} size="sm" />
                      ) : (
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-neutral-800 text-lg">
                          {rubric.emoji || "📝"}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className={`text-sm ${settingsCardTitle}`} title={rubric.name}>{rubric.name || tx("New rubric")}</span>
                        <span className={settingsCardDetails}>
                          {sphere ? `${sphere.emoji} ${sphere.name}` : tx("Any area")} · {tx("{count} lengths", { count: rubric.lengthIds.length })}
                        </span>
                      </span>
                    </div>
                    <AiPostingSettingsCardActions
                      editLabel={tx("Edit rubric {name}", { name: rubric.name })}
                      onEdit={() => setEditingRubricId(rubric.id)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      ) : null}

      {section === "lengths" ? (
        <AiPostingLengthEditor
          lengths={lengths}
          onLengths={onLengths}
          onLengthRemoved={(lengthId) =>
            onRubrics(
              rubrics.map((item) => ({
                ...item,
                lengthIds: item.lengthIds.filter((itemId) => itemId !== lengthId),
              })),
            )
          }
        />
      ) : null}

      <Modal
        open={Boolean(editingSphere)}
        onClose={() => {
          if (iconPending) return;
          if (editingSphere && !editingSphere.name.trim()) deleteSphere(editingSphere.id);
          else setEditingSphereId(null);
        }}
        title={
          editingSphere?.parentId
            ? tx("Edit subarea")
            : tx("Edit area")
        }
        size="md"
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            {editingSphere ? (
              <Button
                type="button"
                variant="danger"
                onClick={() => deleteSphere(editingSphere.id)}
              >
                <Trash2 size={15} /> {editingSphere.parentId ? tx("Delete the subarea") : tx("Delete the area and its subareas")}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={iconPending}
              onClick={() =>
                editingSphere && !editingSphere.name.trim()
                  ? deleteSphere(editingSphere.id)
                  : setEditingSphereId(null)
              }
            >
              {tx("Done")}
            </Button>
          </div>
        }
      >
        {editingSphere ? (
          <div className="space-y-3">
            <IconNameField
              label={editingSphere.parentId ? tx("Subarea name") : tx("Area name")}
              picker={{
                iconId: editingSphere.emojiIconId,
                icon: editingSphere.emojiIconId ? undefined : { type: "unicode", value: editingSphere.emoji || "✨" },
                onChange: (iconId, icon) => patchSphere(editingSphere.id, {
                  emojiIconId: iconId ?? undefined,
                  emoji: icon?.type === "unicode" ? icon.value : editingSphere.emoji,
                }),
                onPendingChange: setIconPending,
                buttonLabel: editingSphere.emoji || "✨",
                ariaLabel: tx("Choose an emoji for the area"),
                allowImages: true,
                className: "!h-11 !w-14 !min-w-14",
              }}
              input={{
                autoFocus: true, value: editingSphere.name, placeholder: tx("Name"),
                onChange: (event) => patchSphere(editingSphere.id, { name: event.target.value }),
              }}
              classic={(picker, input) => (
                <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)]">
                  <FormField label={tx("Emoji or icon")}>
                    {picker}
                    <span className="mt-1 block text-xs text-neutral-500">
                      {tx("Choose an emoji or upload an image.")}
                    </span>
                  </FormField>
                  <FormField label={editingSphere.parentId ? tx("Subarea name") : tx("Area name")}>{input}</FormField>
                </div>
              )}
            />
            {!editingSphere.parentId ? (
              <FormField label={tx("Priority")}>
                <CustomSelect
                  value={editingSphere.tier}
                  onChange={(tier) =>
                    patchSphere(editingSphere.id, {
                      tier: tier as AiPostingSphere["tier"],
                    })
                  }
                  options={[
                    {
                      value: "PRIMARY",
                      label: tx("Primary"),
                      icon: <Target size={15} className="text-emerald-300" />,
                    },
                    {
                      value: "SECONDARY",
                      label: tx("Secondary"),
                      icon: <Layers3 size={15} className="text-sky-300" />,
                    },
                  ]}
                />
              </FormField>
            ) : null}
            <FormField label={tx("Description")}>
              <Textarea
                rows={3}
                value={editingSphere.description}
                onChange={(event) =>
                  patchSphere(editingSphere.id, {
                    description: event.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={tx("Sources (one URL per line, optional)")}>
              <Textarea
                rows={3}
                value={sourceText(editingSphere)}
                onChange={(event) =>
                  patchSources(editingSphere, event.target.value)
                }
                placeholder="https://example.com/news"
              />
            </FormField>
            <FormField label={tx("Media preference")}>
              <CustomSelect
                value={editingSphere.mediaPreferenceId ?? ""}
                onChange={(mediaPreferenceId) =>
                  patchSphere(editingSphere.id, {
                    mediaPreferenceId: mediaPreferenceId || null,
                  })
                }
                options={[
                  { value: "", label: tx("Any preference") },
                  ...mediaPreferences.map((item) => ({
                    value: item.id,
                    label: `${item.emoji} ${item.name}`,
                  })),
                ]}
              />
            </FormField>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(editingRubric)}
        onClose={() => { if (!iconPending) setEditingRubricId(null); }}
        title={tx("Edit rubric")}
        size="md"
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            {editingRubric ? (
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  onRubrics(
                    rubrics.filter((item) => item.id !== editingRubric.id),
                  );
                  setEditingRubricId(null);
                }}
              >
                <Trash2 size={15} /> {" "}{tx("Delete rubric")}
              </Button>
            ) : null}
            <Button type="button" disabled={iconPending} onClick={() => setEditingRubricId(null)}>
              {tx("Done")}
            </Button>
          </div>
        }
      >
        {editingRubric ? (
          <div className="space-y-3">
            <IconNameField
              label={tx("Name")}
              picker={{
                iconId: editingRubric.emojiIconId,
                icon: editingRubric.emojiIconId ? undefined : { type: "unicode", value: editingRubric.emoji || "📝" },
                onChange: (iconId, icon) => patchRubric(editingRubric.id, {
                  emojiIconId: iconId ?? undefined,
                  emoji: icon?.type === "unicode" ? icon.value : editingRubric.emoji,
                }),
                onPendingChange: setIconPending,
                buttonLabel: editingRubric.emoji || "📝",
                ariaLabel: tx("Rubric emoji"),
                allowImages: true,
                className: "!h-10 !w-12 !min-w-12",
              }}
              input={{
                autoFocus: true, value: editingRubric.name, placeholder: tx("Rubric name"),
                onChange: (event) => patchRubric(editingRubric.id, { name: event.target.value }),
              }}
              classic={(picker, input) => (
                <div className="grid grid-cols-[48px_minmax(0,1fr)] items-end gap-2 sm:grid-cols-[56px_minmax(0,1fr)]">
                  <div className="flex justify-center pb-1">{picker}</div>
                  <FormField label={tx("Name")}>{input}</FormField>
                </div>
              )}
            />
            <FormField label={tx("Topic area")}>
              <CustomSelect
                value={editingRubric.sphereId ?? ""}
                onChange={(sphereId) =>
                  patchRubric(editingRubric.id, { sphereId: sphereId || null })
                }
                options={[
                  { value: "", label: tx("Any area") },
                  ...spheres.map((item) => ({
                    value: item.id,
                    label: `${item.emoji} ${item.name || tx("Untitled")}`,
                  })),
                ]}
              />
            </FormField>
            <FormField label={tx("Description")}>
              <Textarea
                rows={2}
                value={editingRubric.description}
                onChange={(event) =>
                  patchRubric(editingRubric.id, {
                    description: event.target.value,
                  })
                }
                placeholder={tx("What the rubric is about")}
              />
            </FormField>
            <FormField label={tx("Goal")}>
              <Input
                value={editingRubric.goal}
                onChange={(event) =>
                  patchRubric(editingRubric.id, { goal: event.target.value })
                }
                placeholder={tx("For example, invite the reader to leave a comment")}
              />
            </FormField>
            <fieldset className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
              <legend className="mb-1 text-xs text-neutral-400">
                {tx("Available lengths")}
              </legend>
              {lengths.map((length) => (
                <label
                  key={length.id}
                  className="flex min-h-9 min-w-0 items-center gap-1.5 rounded border border-neutral-800 px-2 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={editingRubric.lengthIds.includes(length.id)}
                    onChange={(event) =>
                      patchRubric(editingRubric.id, {
                        lengthIds: event.target.checked
                          ? [...editingRubric.lengthIds, length.id]
                          : editingRubric.lengthIds.filter(
                              (id) => id !== length.id,
                            ),
                      })
                    }
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {length.emoji} {length.name}
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
