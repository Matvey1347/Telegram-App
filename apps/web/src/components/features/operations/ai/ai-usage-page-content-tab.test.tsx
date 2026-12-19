import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { AiUsagePage } from "./ai-usage-page";

vi.mock("@/lib/features/operations/ai-api", () => ({
  aiApi: { configuration: vi.fn(), usage: vi.fn(), operations: vi.fn() },
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/api", () => ({
  authApi: {
    me: vi.fn().mockResolvedValue({
      workspace: {
        id: "one",
        access: { isOwner: false, permissionKeys: ["operations.manageAi"] },
      },
    }),
  },
}));
vi.mock("./content-agent-panel", () => ({
  ContentAgentPanel: () => <p>content-panel</p>,
}));

describe("AI page content agent tab", () => {
  it("opens with operations.manageAi alone", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AiUsagePage />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Content agent" }));
    expect(await screen.findByText("content-panel")).toBeTruthy();
  });
});
