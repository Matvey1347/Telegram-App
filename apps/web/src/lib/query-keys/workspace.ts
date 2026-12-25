import type { CreativeSection } from "@telegram-system/shared";

export const workspaceKeys = {
  workspaces: () => ["workspaces"] as const,
  members: () => ["workspace-members"] as const,
  investors: () => ["workspace-members", "investors"] as const,
  membersSelect: () => ["workspace-members", "select"] as const,
  roles: () => ["workspace-roles"] as const,
  role: (roleId: string) => ["workspace-roles", roleId] as const,
  roleRegistry: () => ["workspace-roles", "registry"] as const,
  telegramCustomEmojiPacks: () =>
    ["workspace", "telegram-custom-emoji-packs"] as const,
};

export const workspaceCreativeKeys = {
  list: (workspaceId: string, section: CreativeSection) =>
    ["workspace-creatives", workspaceId, "list", section] as const,
  detail: (workspaceId: string, id: string | null) =>
    ["workspace-creatives", workspaceId, "detail", id] as const,
};

export const workspaceJobKeys = {
  all: ["workspace-jobs"] as const,
  active: () => ["workspace-jobs", "active"] as const,
  detail: (id: string) => ["workspace-jobs", "detail", id] as const,
};

export const memberKeys = workspaceKeys;
