import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { workspacesApi, type WorkspaceInfo } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { WorkspaceSelectorSettings } from "./workspace-selector-settings";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
  useOptionalI18n: () => null,
}));

function setup() {
  const available: WorkspaceInfo[] = [
    { id: "studio", name: "Studio", role: "member" },
    { id: "office", name: "Office", role: "owner" },
  ];
  const queryClient = new QueryClient();
  queryClient.setQueryData(workspaceKeys.workspaces(), available);
  const switchWorkspace = vi.fn().mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={queryClient}>
      <AppShellWorkspaceContext.Provider value={{
        availableWorkspaces: available,
        workspaceId: "studio",
        onSwitchWorkspace: switchWorkspace,
      }}>
        <WorkspaceSelectorSettings />
      </AppShellWorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  return { switchWorkspace, queryClient };
}

it("lets a member switch to another workspace from settings", () => {
  const { switchWorkspace } = setup();
  fireEvent.click(screen.getByLabelText("navigation.selectWorkspace"));
  fireEvent.click(screen.getByText("Office"));
  expect(switchWorkspace).toHaveBeenCalledWith("office");
});

it("creates a workspace, adds it to the cached list and switches to it", async () => {
  const { queryClient, switchWorkspace } = setup();
  const created = { id: "new", name: "New workspace", role: "owner" } as const;
  const create = vi.spyOn(workspacesApi, "create").mockResolvedValueOnce(created);
  fireEvent.click(screen.getByRole("button", { name: "navigation.createWorkspace" }));
  const form = within(screen.getByRole("dialog"));
  fireEvent.change(form.getByLabelText("navigation.workspaceName"), { target: { value: "  New workspace  " } });
  fireEvent.click(form.getByRole("button", { name: "navigation.createWorkspace" }));
  await waitFor(() => expect(switchWorkspace).toHaveBeenCalledWith(created.id));
  expect(create).toHaveBeenCalledWith({ name: "New workspace" });
  expect(queryClient.getQueryData(workspaceKeys.workspaces())).toContainEqual(created);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the form open after a failed create so the same name can be retried", async () => {
  const { switchWorkspace } = setup();
  vi.spyOn(workspacesApi, "create").mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "navigation.createWorkspace" }));
  const form = within(screen.getByRole("dialog"));
  const input = form.getByLabelText("navigation.workspaceName");
  fireEvent.change(input, { target: { value: "My workspace" } });
  fireEvent.click(form.getByRole("button", { name: "navigation.createWorkspace" }));
  expect(await form.findByRole("alert")).toHaveTextContent("navigation.createWorkspaceError");
  expect(input).toHaveValue("My workspace");
  expect(switchWorkspace).not.toHaveBeenCalled();
});
