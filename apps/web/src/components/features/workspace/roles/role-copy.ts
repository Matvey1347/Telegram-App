import type {
  FeatureDefinition,
  WorkspaceRoleContract,
} from "@telegram-system/shared";
import { englishWorkspaceText, type WorkspaceTextKey } from "../use-workspace-text";
import roles from "@/i18n/locales/en/workspace-roles";

const has = (key: string): key is WorkspaceTextKey => key in roles;

export function featureCopy(feature: FeatureDefinition, text = englishWorkspaceText) {
  const label = `common.roles.feature.${feature.id}`;
  const about = `${label}.about`;
  return has(label) && has(about)
    ? { label: text(label), description: text(about) }
    : { label: feature.id, description: text("common.roles.featureFallback") };
}

export function capabilityLabel(capability: string, text = englishWorkspaceText) {
  const key = `common.roles.capability.${capability}`;
  return has(key) ? text(key) : capability.replace(/([A-Z])/g, " $1");
}

export function configuredKeys(
  role: Pick<WorkspaceRoleContract, "mode" | "permissionKeys">,
) {
  return new Set(role.permissionKeys);
}

export function permissionIsEnabled(
  mode: WorkspaceRoleContract["mode"],
  keys: Set<string>,
  id: string,
) {
  return mode === "ALLOWLIST" ? keys.has(id) : !keys.has(id);
}

export function summarizeRole(
  features: readonly FeatureDefinition[],
  mode: WorkspaceRoleContract["mode"],
  keys: Set<string>,
  text = englishWorkspaceText,
) {
  const enabled = features.flatMap((feature) =>
    feature.permissions.filter((item) =>
      permissionIsEnabled(mode, keys, item.id),
    ),
  );
  if (!enabled.length) return text("common.roles.summary.none");
  const areas = features
    .filter((feature) =>
      feature.permissions.some((item) => enabled.includes(item)),
    )
    .map((feature) => featureCopy(feature, text).label);
  const ownOnly =
    enabled.some((item) => item.capability === "editOwn") &&
    !enabled.some((item) => item.capability === "editAny");
  const hidden = features
    .filter(
      (feature) => !feature.permissions.some((item) => enabled.includes(item)),
    )
    .map((feature) => featureCopy(feature, text).label);
  const main = text(ownOnly ? "common.roles.summary.own" : "common.roles.summary.has", { areas: areas.join(", ") });
  const rest = hidden.length
    ? text("common.roles.summary.hidden", { areas: hidden.join(", ") })
    : text("common.roles.summary.full");
  return `${main} ${rest}`;
}
