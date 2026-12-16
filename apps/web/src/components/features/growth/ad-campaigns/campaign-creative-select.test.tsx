import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { workspaceCreativesApi } from "@/lib/features/workspace/workspace-creatives-api";
import { AppShellWorkspaceContext } from "@/providers/app-shell-workspace";
import { CampaignCreativeSelect } from "./campaign-creative-select";

const entry = (id: string, title: string) => ({ id, title, section: "good", target: null, text: "", sourceUrl: null, attachment: null, comments: [] });

describe("CampaignCreativeSelect", () => {
  it("lists creatives of the workspace and reports the chosen id or null", async () => {
    const list = vi.spyOn(workspaceCreativesApi, "list").mockImplementation((_w, section, cursor) =>
      Promise.resolve(
        section === "good" && !cursor ? { items: [entry("c0", "First page")], nextCursor: "c0" }
        : section === "good" ? { items: [entry("c1", "Digest ad")], nextCursor: null }
        : { items: [], nextCursor: null }) as never);
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AppShellWorkspaceContext.Provider value={{ workspaceId: "w1", availableWorkspaces: [], onSwitchWorkspace: vi.fn() }}>
          <CampaignCreativeSelect value={null} onChange={onChange} />
        </AppShellWorkspaceContext.Provider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(list).toHaveBeenCalledWith("w1", "good", "c0"));
    await userEvent.click(screen.getByRole("button", { name: /Creative|No creative/ }));
    await userEvent.click(await screen.findByText("Digest ad"));
    expect(onChange).toHaveBeenCalledWith("c1");
  });
});
