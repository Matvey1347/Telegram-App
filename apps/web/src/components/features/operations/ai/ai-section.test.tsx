import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiAgentsPage, AiLimitsPage } from "./ai-section-pages";
import { AiUsagePage } from "./ai-usage-page";

const replace = vi.fn();
const redirect = vi.fn();
let pathname = "/ai/agents";
let permissionKeys: string[] = ["operations.manageAi"];

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace }),
  redirect: (path: string) => redirect(path),
}));
vi.mock("@/lib/features/operations/ai-api", () => ({
  aiApi: { configuration: vi.fn(), usage: vi.fn(), operations: vi.fn() },
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/api", () => ({
  authApi: {
    me: vi.fn(() =>
      Promise.resolve({
        workspace: {
          id: "one",
          access: { isOwner: false, permissionKeys },
        },
      }),
    ),
  },
}));
vi.mock("./content-agent-panel", () => ({
  ContentAgentPanel: () => <p>content-panel</p>,
}));

const wrap = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>,
  );

describe("AI section", () => {
  beforeEach(() => {
    replace.mockClear();
    redirect.mockClear();
    pathname = "/ai/agents";
    permissionKeys = ["operations.manageAi"];
  });

  it("shows Spending, Connections, Limits and Agents sub-tabs as links with the active one marked", async () => {
    wrap(<AiAgentsPage />);
    expect(await screen.findByRole("link", { name: "Spending" })).toHaveAttribute("href", "/ai/usage");
    expect(screen.getByRole("link", { name: "Limits" })).toHaveAttribute("href", "/ai/limits");
    expect(screen.getByRole("link", { name: "Connections" })).toHaveAttribute("href", "/ai/connections");
    const agents = screen.getByRole("link", { name: "Agents" });
    expect(agents).toHaveAttribute("href", "/ai/agents");
    expect(agents).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Spending" })).not.toHaveAttribute("aria-current");
  });

  it("opens the agents tab with operations.manageAi alone", async () => {
    wrap(<AiAgentsPage />);
    expect(await screen.findByText("content-panel")).toBeTruthy();
  });

  it("sends a manage-only user from Spending to Limits", async () => {
    pathname = "/ai/usage";
    wrap(<AiUsagePage />);
    await screen.findByRole("link", { name: "Limits" });
    expect(replace).toHaveBeenCalledWith("/ai/limits");
  });

  it("keeps the limits tab available without the view permission", async () => {
    pathname = "/ai/limits";
    wrap(<AiLimitsPage />);
    const limits = await screen.findByRole("link", { name: "Limits" });
    expect(limits).toHaveAttribute("aria-current", "page");
  });
});

describe("legacy AI routes", () => {
  it("redirects /settings/ai-usage and /ai to the new Spending tab", async () => {
    const legacy = (await import("../../../../app/(internal)/(workspace)/settings/ai-usage/page")).default;
    const root = (await import("../../../../app/(internal)/(workspace)/ai/page")).default;
    legacy();
    root();
    expect(redirect).toHaveBeenNthCalledWith(1, "/ai/usage");
    expect(redirect).toHaveBeenNthCalledWith(2, "/ai/usage");
  });
});
