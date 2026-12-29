import { WORKSPACE_PERMISSION_REGISTRY } from "./registry";
import type { WorkspaceRoleMode } from "./types";

export type WorkspaceRolePresetId = "investor" | "seller" | "contentManager";

export type WorkspaceRolePreset = {
  id: WorkspaceRolePresetId;
  mode: WorkspaceRoleMode;
  permissionKeys: readonly string[];
};

/** Capabilities that only read data: the only ones an investor may hold. */
const READ_ONLY_CAPABILITIES = new Set(["view", "viewOwn", "viewAny"]);

const INVESTOR_FEATURES = new Set([
  "dashboard",
  "channels",
  "advertising",
  "adSales.sales",
  "finance",
]);

const SELLER_FEATURES = new Set(["adSales.sales", "adSales.crm", "advertising"]);

const CONTENT_FEATURES = new Set(["posts", "channels"]);

function keys(
  features: ReadonlySet<string>,
  accept: (capability: string) => boolean,
) {
  return WORKSPACE_PERMISSION_REGISTRY.filter(
    (item) => features.has(item.featureId) && accept(item.capability),
  ).map((item) => item.id);
}

/**
 * Investor: numbers and charts only, no create/edit/delete/manage.
 * Seller: sells ads and VP (own records), reads the rest of the sales area.
 * Content manager: posts and channel content only, no finance.
 * Owner is the system OWNER role (all permissions) and needs no preset.
 */
export const WORKSPACE_ROLE_PRESETS: readonly WorkspaceRolePreset[] = [
  {
    id: "investor",
    mode: "ALLOWLIST",
    permissionKeys: keys(INVESTOR_FEATURES, (c) => READ_ONLY_CAPABILITIES.has(c)),
  },
  {
    id: "seller",
    mode: "ALLOWLIST",
    permissionKeys: [
      ...keys(SELLER_FEATURES, (c) =>
        ["view", "viewOwn", "create", "editOwn", "deleteOwn"].includes(c),
      ),
      "dashboard.view",
      "channels.view",
      // A promotion is put into the channels' schedule; without it a seller only keeps drafts.
      "posts.schedule",
    ],
  },
  {
    id: "contentManager",
    mode: "ALLOWLIST",
    permissionKeys: keys(CONTENT_FEATURES, (c) => c !== "manage"),
  },
];
