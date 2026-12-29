"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  WORKSPACE_ROLE_PRESETS,
  type FeatureDefinition,
  WorkspaceRoleContract,
  type WorkspaceRoleMode,
} from "@telegram-system/shared";
import { Eye, EyeOff, ShieldCheck, UserRound } from "lucide-react";
import {
  Button,
  FormField,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { IconPicker } from "@/components/icons/icon-picker";
import type { WorkspaceRoleInput } from "@/lib/features/workspace/workspace-roles-api";
import { workspaceFeatureIcons } from "@/lib/features/workspace/workspace-feature-icons";
import {
  capabilityLabel,
  featureCopy,
  permissionIsEnabled,
  summarizeRole,
} from "./role-copy";
import { useWorkspaceText } from "../use-workspace-text";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { useIsV2 } from "@/components/layout/v2/section-tabs";

type Props = {
  open: boolean;
  role?: WorkspaceRoleContract | null;
  features: readonly FeatureDefinition[];
  saving: boolean;
  onClose: () => void;
  onSave: (input: WorkspaceRoleInput) => void;
};

/** Stored as written here; the screen shows the translation. */
const PRESET_NAMES = {
  investor: "Investor",
  seller: "Seller",
  contentManager: "Content manager",
} as const;

const LEVELS = [
  {
    id: "none",
    label: "common.roles.level.none",
    Icon: EyeOff,
    capabilities: [],
  },
  {
    id: "view",
    label: "common.roles.level.view",
    Icon: Eye,
    capabilities: ["view", "viewOwn"],
  },
  {
    id: "own",
    label: "common.roles.level.own",
    Icon: UserRound,
    capabilities: ["view", "viewOwn", "create", "editOwn", "deleteOwn", "manageOwn"],
  },
  {
    id: "manage",
    label: "common.roles.level.manage",
    Icon: ShieldCheck,
    capabilities: [
      "view",
      "viewOwn",
      "viewAny",
      "create",
      "editOwn",
      "editAny",
      "deleteOwn",
      "deleteAny",
      "manage",
      "manageOwn",
      "manageAny",
    ],
  },
] as const;

export function RoleEditor({
  open,
  role,
  features,
  saving,
  onClose,
  onSave,
}: Props) {
  const formId = useId();
  const isV2 = useIsV2();
  const { text, roleName, roleAbout } = useWorkspaceText();
  const [name, setName] = useState("");
  const [iconId, setIconId] = useState<string | null>(null);
  const [iconPending, setIconPending] = useState(false);
  const [description, setDescription] = useState("");
  // Until typed into, a field shows the translation of the stored value and saves the stored one.
  const [typed, setTyped] = useState({ name: false, description: false });
  const [mode, setMode] = useState<WorkspaceRoleMode>("ALLOWLIST");
  const [keys, setKeys] = useState<Set<string>>(new Set());
  const [advanced, setAdvanced] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // Opening the modal hydrates one isolated editable draft.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(role?.name ?? "");
    setIconId(role?.iconId ?? null);
    setIconPending(false);
    setDescription(role?.description ?? "");
    setMode(role?.mode ?? "ALLOWLIST");
    setKeys(new Set(role?.permissionKeys ?? []));
    setTyped({ name: false, description: false });
    setAdvanced(null);
  }, [open, role]);

  const enabled = (id: string) => permissionIsEnabled(mode, keys, id);
  const setPermission = (id: string, value: boolean) =>
    setKeys((current) => {
      const next = new Set(current);
      const storeKey = mode === "ALLOWLIST" ? value : !value;
      if (storeKey) next.add(id);
      else next.delete(id);
      return next;
    });
  const setLevel = (
    feature: FeatureDefinition,
    capabilities: readonly string[],
    revokeSensitive: boolean,
  ) => {
    const levelPermissions = feature.permissions.filter(
      (item) => revokeSensitive || item.sensitivity === "standard" || item.capability === "viewAny" || item.capability === "manageOwn" || item.capability === "manageAny",
    );
    setKeys((current) => {
      const next = new Set(current);
      for (const permission of levelPermissions) {
        const value = capabilities.includes(permission.capability);
        const storeKey = mode === "ALLOWLIST" ? value : !value;
        if (storeKey) next.add(permission.id);
        else next.delete(permission.id);
      }
      return next;
    });
  };
  const changeMode = (nextMode: WorkspaceRoleMode) => {
    if (nextMode === mode) return;
    const inverted = new Set(
      features
        .flatMap((f) => f.permissions)
        .filter((p) => !keys.has(p.id))
        .map((p) => p.id),
    );
    setKeys(inverted);
    setMode(nextMode);
  };
  const applyPreset = (id: keyof typeof PRESET_NAMES) => {
    const preset = WORKSPACE_ROLE_PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setName(PRESET_NAMES[id]);
    setTyped((current) => ({ ...current, name: false }));
    setMode(preset.mode);
    setKeys(new Set(preset.permissionKeys));
  };
  const summary = useMemo(
    () => summarizeRole(features, mode, keys, text),
    [features, keys, mode, text],
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      loading={saving}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {text("common.roles.cancel")}
          </Button>
          <Button type="submit" form={formId} loading={saving} disabled={!name.trim() || iconPending}>
            {text("common.roles.save")}
          </Button>
        </div>
      }
      title={role ? text("common.roles.editTitle", { name: roleName(role.name) }) : text("common.roles.create")}
      size="xl"
    >
      <form
        id={formId}
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (iconPending || saving || !name.trim()) return;
          onSave({
            name: name.trim(),
            iconId,
            description: description.trim(),
            mode,
            permissionKeys: [...keys],
            version: role?.version,
          });
        }}
      >
        {!role && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-neutral-400">{text("common.roles.preset")}</span>
            {WORKSPACE_ROLE_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                variant="secondary"
                aria-label={text("common.roles.presetLabel", { name: roleName(PRESET_NAMES[preset.id]) })}
                onClick={() => applyPreset(preset.id)}
              >
                {roleName(PRESET_NAMES[preset.id])}
              </Button>
            ))}
          </div>
        )}
        {isV2 ? <IconNameField
          label={text("common.roles.name")}
          picker={{ iconId, icon: iconId === role?.iconId ? role?.iconPresentation : null, onChange: setIconId, onPendingChange: setIconPending, disabled: iconPending, ariaLabel: text("common.roles.chooseIcon") }}
          input={{ value: typed.name ? name : roleName(name), maxLength: 80, required: true, onChange: (event) => { setName(event.target.value); setTyped((current) => ({ ...current, name: true })); } }}
        /> : <div className="grid gap-3 sm:grid-cols-[44px_1fr]">
          <FormField label={text("common.roles.icon")}>
            <IconPicker
              compact
              iconId={iconId}
              icon={role?.iconPresentation}
              onChange={setIconId}
              iconOnly
              ariaLabel={text("common.roles.chooseIcon")}
              className="!h-10 !w-10"
            />
          </FormField>
          <FormField label={text("common.roles.name")} required>
            <Input
              value={typed.name ? name : roleName(name)}
              maxLength={80}
              onChange={(e) => {
                setName(e.target.value);
                setTyped((current) => ({ ...current, name: true }));
              }}
            />
          </FormField>
        </div>}
        <FormField label={text("common.roles.purpose")}>
          <Textarea
            value={typed.description ? description : roleAbout(role?.name ?? "", description)}
            maxLength={300}
            rows={2}
            onChange={(e) => {
              setDescription(e.target.value);
              setTyped((current) => ({ ...current, description: true }));
            }}
          />
        </FormField>

        <fieldset className="rounded-xl border border-neutral-800 bg-neutral-950/50 p-4">
          <legend className="px-1 text-sm font-medium text-white">
            {text("common.roles.strategy")}
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["ALLOWLIST", "DENYLIST"] as const).map((value) => (
              <label
                key={value}
                className={`cursor-pointer rounded-lg border p-3 ${mode === value ? "border-blue-600 bg-blue-950/30" : "border-neutral-800"}`}
              >
                <input
                  className="mr-2"
                  type="radio"
                  checked={mode === value}
                  onChange={() => changeMode(value)}
                />
                <span className="text-sm font-medium">
                  {text(value === "ALLOWLIST" ? "common.roles.allowlist" : "common.roles.denylist")}
                </span>
                <span className="mt-1 block text-xs text-neutral-400">
                  {text(value === "ALLOWLIST" ? "common.roles.allowlistHint" : "common.roles.denylistHint")}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-3">
          {features.map((feature) => {
            const copy = featureCopy(feature, text);
            const FeatureIcon =
              workspaceFeatureIcons[feature.id] ?? ShieldCheck;
            const standard = feature.permissions.filter(
              (item) => item.sensitivity === "standard",
            );
            const sensitive = feature.permissions.filter(
              (item) => item.sensitivity !== "standard",
            );
            const current =
              LEVELS.findLast((level) => {
                const present = level.capabilities.filter((capability) =>
                  feature.permissions.some((item) => item.capability === capability),
                );
                return (
                  (level.capabilities.length === 0 || present.length > 0) &&
                  present.every((capability) =>
                    enabled(
                      feature.permissions.find((item) => item.capability === capability)!.id,
                    ),
                  )
                );
              })?.id ?? "none";
            return (
              <section
                key={feature.id}
                className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-700 bg-neutral-950 text-neutral-300">
                      <FeatureIcon size={17} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-medium text-white">{copy.label}</h3>
                      <p className="text-xs text-neutral-400">
                        {copy.description}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1 sm:flex">
                    {LEVELS.map((level) => {
                      const LevelIcon = level.Icon;
                      return (
                        <button
                          key={level.id}
                          type="button"
                          onClick={() =>
                            setLevel(
                              feature,
                              level.id === "manage"
                                ? [
                                    ...standard.map(
                                      (item) => item.capability,
                                    ),
                                    ...(feature.permissions.some(
                                      (item) => item.capability === "viewAny",
                                    )
                                      ? ["viewAny"]
                                      : []),
                                    "manageOwn",
                                    "manageAny",
                                  ]
                                : level.capabilities,
                              level.id === "none" || level.id === "view",
                            )
                          }
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs ${current === level.id ? "bg-blue-600 text-white" : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"}`}
                        >
                          <LevelIcon size={14} aria-hidden="true" />
                          {text(level.label)}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {sensitive.length ? (
                  <div className="mt-3 border-t border-neutral-800 pt-3">
                    <button
                      type="button"
                      className="text-xs text-blue-300"
                      onClick={() =>
                        setAdvanced(advanced === feature.id ? null : feature.id)
                      }
                    >
                      {text(advanced === feature.id ? "common.roles.advancedHide" : "common.roles.advancedShow")}
                    </button>
                    {advanced === feature.id ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {sensitive.map((permission) => (
                          <label
                            key={permission.id}
                            className="flex items-start gap-2 rounded-lg bg-neutral-950/60 p-3 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={enabled(permission.id)}
                              onChange={(e) =>
                                setPermission(permission.id, e.target.checked)
                              }
                            />
                            <span>
                              <span className="block text-neutral-200">
                                {capabilityLabel(permission.capability, text)}
                              </span>
                              <span className="text-xs text-amber-300">
                                {permission.sensitivity === "standard" ? null : text(`common.roles.sensitivity.${permission.sensitivity}`)}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>

        <div className="rounded-xl border border-blue-900/70 bg-blue-950/20 p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-blue-300">
            {text("common.roles.overview")}
          </p>
          <p className="mt-2 text-sm text-neutral-200">{summary}</p>
        </div>
      </form>
    </Modal>
  );
}
