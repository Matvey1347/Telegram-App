import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiAgentsPage } from "./agents/ai-agents-page";

const redirect = vi.fn();
let permissionKeys: string[] = ["operations.manageAi"];

const newDesign = vi.hoisted(() => ({ on: false }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: newDesign.on ? "v2" : "classic" } }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(newDesign.on ? { "x-nexeloq-new-design": "1" } : {}),
  cookies: async () => ({ get: (name: string) => (newDesign.on || name !== "nexeloq-design-choice" ? undefined : { value: "classic.light" }) }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("from=link&tab=agents&tag=a&tag=b"),
  redirect: (path: string) => redirect(path),
}));
vi.mock("@/lib/features/operations/ai-api", () => ({
  aiApi: { configuration: vi.fn(), usage: vi.fn() },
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
vi.mock("./agents/agents-panel", () => ({
  AgentsPanel: () => <p>agents-panel</p>,
}));

const wrap = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>,
  );

describe("AI section", () => {
  beforeEach(() => {
    redirect.mockClear();
    permissionKeys = ["operations.manageAi"];
  });

  it("shows Spending, Agents and Settings sub-tabs as links with the active one marked", async () => {
    wrap(<AiAgentsPage />);
    expect(await screen.findByRole("link", { name: "Spending" })).toHaveAttribute("href", "/ai/usage");
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Spending", "Agents", "Settings"]);
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/ai/settings");
    const agents = screen.getByRole("link", { name: "Agents" });
    expect(agents).toHaveAttribute("href", "/ai/agents");
    expect(agents).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Spending" })).not.toHaveAttribute("aria-current");
  });

  it("shows the agents panel and no plan or draft forms", async () => {
    wrap(<AiAgentsPage />);
    expect(await screen.findByText("agents-panel")).toBeVisible();
    for (const role of ["textbox", "combobox", "checkbox", "button"])
      expect(screen.queryByRole(role)).toBeNull();
  });
});

describe("AI in v2", () => {
  it.each(["usage", "agents", "settings"])("keeps /ai/%s equivalent to the corresponding tab", async (tab) => {
    newDesign.on = true;
    try {
      const root = (await import("../../../../app/(internal)/(workspace)/ai/page")).default;
      const direct = (await import(`../../../../app/(internal)/(workspace)/ai/${tab}/page.tsx`)).default;
      const selected = await root({ searchParams: Promise.resolve({ tab }) });
      expect(selected.type).toBe((await direct()).type);
      if (tab === "usage") expect((await root({ searchParams: Promise.resolve({}) })).type).toBe(selected.type);
    } finally {
      newDesign.on = false;
    }
  });

  it("opens Agents and changes only tab while preserving repeated query parameters", async () => {
    newDesign.on = true;
    try {
      const root = (await import("../../../../app/(internal)/(workspace)/ai/page")).default;
      wrap(await root({ searchParams: Promise.resolve({ tab: "agents" }) }));
      expect(await screen.findByText("agents-panel")).toBeVisible();
      expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute("aria-current", "page");
      expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
        "/ai?from=link&tab=usage&tag=a&tag=b", "/ai?from=link&tab=agents&tag=a&tag=b", "/ai?from=link&tab=settings&tag=a&tag=b",
      ]);
    } finally {
      newDesign.on = false;
    }
  });
});

describe("AI limits", () => {
  it("opens spending for old limits links in the new design", async () => {
    redirect.mockClear();
    newDesign.on = true;
    const Limits = (await import("../../../../app/(internal)/(workspace)/ai/limits/page")).default;
    await Limits();
    const root = (await import("../../../../app/(internal)/(workspace)/ai/page")).default;
    const page = await root({ searchParams: Promise.resolve({ tab: "limits" }) });
    newDesign.on = false;
    expect(redirect).toHaveBeenCalledWith("/new/ai/usage");
    expect(page.type).toBe((await import("./ai-usage-page")).AiUsagePage);
  });
});

describe("legacy AI routes", () => {
  it("redirects /settings/ai-usage, /ai and /ai/limits to the new Spending tab", async () => {
    redirect.mockClear();
    const legacy = (await import("../../../../app/(internal)/(workspace)/settings/ai-usage/page")).default;
    const root = (await import("../../../../app/(internal)/(workspace)/ai/page")).default;
    const limits = (await import("../../../../app/(internal)/(workspace)/ai/limits/page")).default;
    await legacy();
    await root({ searchParams: Promise.resolve({}) });
    await limits();
    expect(redirect).toHaveBeenNthCalledWith(1, "/ai/usage");
    expect(redirect).toHaveBeenNthCalledWith(2, "/ai/usage");
    expect(redirect).toHaveBeenNthCalledWith(3, "/ai/usage");
  });
});
