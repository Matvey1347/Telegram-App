import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearFolderActivationCommand,
  folderActivationCommandId,
} from "./folder-activation-command";

afterEach(() => {sessionStorage.clear();localStorage.clear();});
describe("Folder activation retry identity", () => {
  it("reuses the unconfirmed command across a reload and isolates workspace, account and folder", async () => {
    const scope = {
      workspaceId: crypto.randomUUID(),
      actorId: crypto.randomUUID(),
    };
    const folder = crypto.randomUUID();
    const command = folderActivationCommandId(scope, folder);
    expect(folderActivationCommandId(scope, folder)).toBe(command);
    sessionStorage.clear();
    vi.resetModules();
    const afterReload = await import("./folder-activation-command");
    expect(afterReload.folderActivationCommandId(scope, folder)).toBe(command);
    expect(
      afterReload.folderActivationCommandId(
        { ...scope, workspaceId: crypto.randomUUID() },
        folder,
      ),
    ).not.toBe(command);
    expect(
      afterReload.folderActivationCommandId(
        { ...scope, actorId: crypto.randomUUID() },
        folder,
      ),
    ).not.toBe(command);
    expect(
      afterReload.folderActivationCommandId(scope, crypto.randomUUID()),
    ).not.toBe(command);
  });
  it("clears only the confirmed matching command", () => {
    const scope = {
      workspaceId: crypto.randomUUID(),
      actorId: crypto.randomUUID(),
    };
    const folder = crypto.randomUUID();
    const command = folderActivationCommandId(scope, folder);
    clearFolderActivationCommand(scope, folder, crypto.randomUUID());
    expect(folderActivationCommandId(scope, folder)).toBe(command);
    clearFolderActivationCommand(scope, folder, command);
    expect(folderActivationCommandId(scope, folder)).not.toBe(command);
  });
});
