import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { memberKeys, workspaceCreativeKeys, workspaceJobKeys, workspaceKeys } from "./query-keys";
import { isWorkspaceScopedQuery } from "../providers/query-provider";

describe("workspace query key compatibility", () => {
  it("preserves public key arrays and the member alias", () => {
    expect(workspaceKeys.workspaces()).toEqual(["workspaces"]);
    expect(workspaceKeys.members()).toEqual(["workspace-members"]);
    expect(workspaceKeys.membersSelect()).toEqual(["workspace-members", "select"]);
    expect(workspaceKeys.roles()).toEqual(["workspace-roles"]);
    expect(workspaceKeys.role("r1")).toEqual(["workspace-roles", "r1"]);
    expect(workspaceKeys.roleRegistry()).toEqual(["workspace-roles", "registry"]);
    expect(workspaceKeys.telegramCustomEmojiPacks()).toEqual(["workspace", "telegram-custom-emoji-packs"]);
    expect(memberKeys).toBe(workspaceKeys);
    expect(workspaceCreativeKeys.list("w1", "good")).toEqual(["workspace-creatives", "w1", "list", "good"]);
    expect(workspaceCreativeKeys.detail("w1", null)).toEqual(["workspace-creatives", "w1", "detail", null]);
    expect(workspaceJobKeys.all).toEqual(["workspace-jobs"]);
    expect(workspaceJobKeys.active()).toEqual(["workspace-jobs", "active"]);
    expect(workspaceJobKeys.detail("j1")).toEqual(["workspace-jobs", "detail", "j1"]);
  });

  it("invalidates member selections with their prefix without touching roles", async () => {
    const client = new QueryClient();
    client.setQueryData(workspaceKeys.membersSelect(), ["member"]);
    client.setQueryData(workspaceKeys.roles(), ["role"]);
    await client.invalidateQueries({ queryKey: memberKeys.members() });
    expect(client.getQueryState(workspaceKeys.membersSelect())?.isInvalidated).toBe(true);
    expect(client.getQueryState(workspaceKeys.roles())?.isInvalidated).toBe(false);
    client.clear();
  });

  it("clears workspace-scoped cached data on switch and invalidates the workspace list", async () => {
    const client = new QueryClient();
    const creative = workspaceCreativeKeys.list("w1", "good");
    client.setQueryData(creative, ["old workspace"]);
    client.setQueryData(workspaceKeys.members(), ["old member"]);
    client.setQueryData(workspaceKeys.workspaces(), ["w1", "w2"]);
    client.removeQueries({ predicate: (query) => isWorkspaceScopedQuery(query.queryKey) });
    await client.invalidateQueries({ queryKey: workspaceKeys.workspaces() });
    expect(client.getQueryData(creative)).toBeUndefined();
    expect(client.getQueryData(workspaceKeys.members())).toBeUndefined();
    expect(client.getQueryState(workspaceKeys.workspaces())?.isInvalidated).toBe(true);
    client.clear();
  });
});
