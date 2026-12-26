import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/http/api-client";
import { createAppQueryClient } from "@/providers/query-provider";
import { CrmContactList } from "./crm-contact-list";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/ad-sales",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("hides clients that may not match a newly selected group until it loads", async () => {
  let requested = false;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      if (config?.params?.segment === "TAGGED") { requested = true; return new Promise(() => {}); }
      return { data: { items: [{ id: "old", workspaceId: "w", displayName: "Untagged client", tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 1 }, pagination: { totalPages: 1, totalItems: 1 } } } as never;
    }
    return { data: [] } as never;
  });
  render(<QueryClientProvider client={createAppQueryClient()}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Untagged client")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Client segment" }));
  fireEvent.click(screen.getByRole("option", { name: /with tags/i }));
  await waitFor(() => expect(requested).toBe(true));
  expect(screen.queryByText("Untagged client")).toBeNull();
});

it("shows the first clients while the next page is still loading", async () => {
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      if (config?.params?.page === 1) return { data: {
        items: [{ id: "one", workspaceId: "w", displayName: "First client", tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }],
        availableTags: [], counts: { tagged: 0, untagged: 101 }, pagination: { totalPages: 2, totalItems: 101 },
      } } as never;
      return new Promise(() => {});
    }
    return { data: [] } as never;
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrmContactList view="cards" />
  </QueryClientProvider>);
  expect(await screen.findByText("First client")).toBeVisible();
  expect(screen.getByText(/101 all clients/)).toBeVisible();
  expect(screen.getByRole("status")).toBeVisible();
});


it("retains loaded clients and retries a failed later page", async () => {
  let attempts = 0;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      if (page === 3 && ++attempts === 1) throw new Error("offline");
      return { data: { items: [{ id: `${page}`, workspaceId: "w", displayName: `Client ${page}`, tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 201 }, pagination: { totalPages: 3, totalItems: 201 } } } as never;
    }
    return { data: [] } as never;
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrmContactList view="cards" />
  </QueryClientProvider>);
  expect(await screen.findByText("Client 1")).toBeVisible();
  expect(await screen.findByText("Client 2")).toBeVisible();
  const retry = await screen.findByRole("button", { name: /retry/i });
  expect(screen.getByText("Client 1")).toBeVisible();
  fireEvent.click(retry);
  expect(await screen.findByText("Client 3")).toBeVisible();
  await waitFor(() => expect(attempts).toBe(2));
});

it("cancels the old page load when the search changes", async () => {
  let oldSignal: AbortSignal | undefined;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const { page, search } = config?.params ?? {};
      if (page === 2 && !search) {
        oldSignal = config?.signal as AbortSignal;
        return new Promise(() => {});
      }
      return { data: { items: [{ id: search || "old", workspaceId: "w", displayName: search ? "Matching client" : "Old client", tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 101 }, pagination: { totalPages: search ? 1 : 2, totalItems: 101 } } } as never;
    }
    return { data: [] } as never;
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrmContactList view="cards" />
  </QueryClientProvider>);
  expect(await screen.findByText("Old client")).toBeVisible();
  await waitFor(() => expect(oldSignal).toBeDefined());
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "match" } });
  expect(await screen.findByText("Matching client")).toBeVisible();
  expect(oldSignal?.aborted).toBe(true);
  expect(screen.queryByText("Old client")).toBeNull();
});

it("never loads more than two later pages at once", async () => {
  let active = 0;
  let maximum = 0;
  const pending: Array<() => void> = [];
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      if (page > 1) {
        active++;
        maximum = Math.max(active, maximum);
        await new Promise<void>((resolve) => pending.push(resolve));
        active--;
      }
      return { data: { items: [{ id: `${page}`, workspaceId: "w", displayName: `Client ${page}`, tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 401 }, pagination: { totalPages: 5, totalItems: 401 } } } as never;
    }
    return { data: [] } as never;
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CrmContactList view="cards" />
  </QueryClientProvider>);
  expect(await screen.findByText("Client 1")).toBeVisible();
  await waitFor(() => expect(pending).toHaveLength(2));
  pending.shift()?.();
  await waitFor(() => expect(pending).toHaveLength(2));
  pending.shift()?.();
  await waitFor(() => expect(pending).toHaveLength(2));
  pending.splice(0).forEach((finish) => finish());
  expect(await screen.findByText("Client 5")).toBeVisible();
  expect(maximum).toBe(2);
});

it("reloads all pages when the contact list is refreshed", async () => {
  let pageTwoCalls = 0;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      if (page === 2) pageTwoCalls++;
      return { data: { items: [{ id: `${page}`, workspaceId: "w", displayName: `Client ${page}`, tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 101 }, pagination: { totalPages: 2, totalItems: 101 } } } as never;
    }
    return { data: [] } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Client 2")).toBeVisible();
  await act(async () => { await client.invalidateQueries({ queryKey: ["telegram-crm", "contacts", "list"] }); });
  await waitFor(() => expect(pageTwoCalls).toBe(2));
  expect(screen.getByText("Client 2")).toBeVisible();
});

it("keeps previously loaded clients when a refresh fails, and removes stale clients after a successful retry", async () => {
  let refresh = false;
  let failed = false;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      if (refresh && page === 2 && !failed) { failed = true; throw new Error("offline"); }
      const name = page === 1 ? "First" : refresh ? "New" : "Old";
      return { data: { items: [{ id: name, workspaceId: "w", displayName: name, tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 101 }, pagination: { totalPages: 2, totalItems: 101 } } } as never;
    }
    return { data: [] } as never;
  });
  const client = createAppQueryClient();
  render(<QueryClientProvider client={client}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Old")).toBeVisible();
  refresh = true;
  await act(async () => { await client.invalidateQueries({ queryKey: ["telegram-crm", "contacts", "list"] }); });
  const retry = await screen.findByRole("button", { name: /retry/i });
  expect(screen.getByText("Old")).toBeVisible();
  fireEvent.click(retry);
  expect(await screen.findByText("New")).toBeVisible();
  await waitFor(() => expect(screen.queryByText("Old")).toBeNull());
});

it("cancels the old page requests before refreshing page one", async () => {
  let active = 0;
  let maximum = 0;
  let aborted = 0;
  let refreshing = false;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      active++; maximum = Math.max(maximum, active);
      if (page > 1 && !refreshing) {
        await new Promise<void>((resolve) => config?.signal?.addEventListener?.("abort", () => { aborted++; resolve(); }));
      }
      active--;
      return { data: { items: [{ id: `${page}`, workspaceId: "w", displayName: `Client ${page}`, tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 201 }, pagination: { totalPages: 3, totalItems: 201 } } } as never;
    }
    return { data: [] } as never;
  });
  const client = createAppQueryClient();
  render(<QueryClientProvider client={client}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Client 1")).toBeVisible();
  await waitFor(() => expect(active).toBe(2));
  refreshing = true;
  await act(async () => { await client.invalidateQueries({ queryKey: ["telegram-crm", "contacts", "list"] }); });
  await waitFor(() => expect(aborted).toBe(2));
  expect(await screen.findByText("Client 3")).toBeVisible();
  expect(maximum).toBeLessThanOrEqual(2);
});

it("marks the previous board incomplete while a new search is loading", async () => {
  let requested = false;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: false, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      if (config?.params?.search) { requested = true; return new Promise(() => {}); }
      if (config?.params?.page === 2) return new Promise(() => {});
      return { data: { items: [{ id: "old", workspaceId: "w", displayName: "Old client", tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 101 }, pagination: { totalPages: 2, totalItems: 101 } } } as never;
    }
    return { data: [] } as never;
  });
  const client = createAppQueryClient();
  render(<QueryClientProvider client={client}><CrmContactList /></QueryClientProvider>);
  expect(await screen.findByText("Old client")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "new" } });
  await waitFor(() => expect(requested).toBe(true));
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.getByText("Old client")).toBeVisible();
  expect(screen.getAllByText(/≥/).length).toBeGreaterThan(0);
});

it("continues loading after leaving and reopening the client list", async () => {
  let pageTwoCalls = 0;
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      if (page === 2 && ++pageTwoCalls === 1) return new Promise(() => {});
      return { data: { items: [{ id: `${page}`, workspaceId: "w", displayName: `Client ${page}`, tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 101 }, pagination: { totalPages: 2, totalItems: 101 } } } as never;
    }
    return { data: [] } as never;
  });
  const client = createAppQueryClient();
  const view = render(<QueryClientProvider client={client}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Client 1")).toBeVisible();
  await waitFor(() => expect(pageTwoCalls).toBe(1));
  view.unmount();
  render(<QueryClientProvider client={client}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Client 2")).toBeVisible();
});

it("offers retry when one later page fails while another is stalled", async () => {
  vi.spyOn(api, "get").mockImplementation(async (url, config) => {
    if (url === "/auth/me") return { data: { workspace: { access: { role: "OWNER", isOwner: true, permissions: [] } } } } as never;
    if (url === "/telegram-crm/contacts") {
      const page = config?.params?.page ?? 1;
      if (page === 2) return new Promise((_resolve, reject) => config?.signal?.addEventListener?.("abort", () => reject(new Error("aborted"))));
      if (page === 3) throw new Error("offline");
      return { data: { items: [{ id: "1", workspaceId: "w", displayName: "Client 1", tags: [], contactChannels: [], replySummary: {}, salesSummary: { revenueByCurrency: [], dealMembers: [] } }], availableTags: [], counts: { tagged: 0, untagged: 201 }, pagination: { totalPages: 3, totalItems: 201 } } } as never;
    }
    return { data: [] } as never;
  });
  render(<QueryClientProvider client={createAppQueryClient()}><CrmContactList view="cards" /></QueryClientProvider>);
  expect(await screen.findByText("Client 1")).toBeVisible();
  expect(await screen.findByRole("button", { name: /retry/i })).toBeVisible();
});
