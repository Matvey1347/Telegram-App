import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TelegramAdvertiserLink } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { clientRegionalGridsKey } from "./crm-client-link-text";
import { CrmClientLinks } from "./crm-client-links";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  channels: vi.fn(),
  grids: vi.fn(),
  gridDraft: vi.fn(),
  inspect: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  restore: vi.fn(),
  remove: vi.fn(),
}));

const design = vi.hoisted(() => ({ value: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: design.value } }) }));

vi.mock("@/lib/api", () => ({
  telegramAdSalesApi: {
    listAdvertiserChannels: mocks.channels,
    listRegionalGrids: mocks.grids,
    createRegionalGridDraft: mocks.gridDraft,
    inspectRegionalChannel: mocks.inspect,
    listAdvertiserLinks: mocks.list,
    createAdvertiserLink: mocks.create,
    updateAdvertiserLink: mocks.update,
    archiveAdvertiserLink: mocks.archive,
    restoreAdvertiserLink: mocks.restore,
    deleteAdvertiserLink: mocks.remove,
  },
}));

const link = (over: Partial<TelegramAdvertiserLink>): TelegramAdvertiserLink => ({
  id: "link-1",
  advertiserId: "client-1",
  channelName: "Cooking",
  addedOn: "2026-12-01",
  url: "t.me/cooking",
  archivedAt: null,
  lastUsedAt: null,
  plannedAt: null,
  ...over,
});

function show(canEdit = true, locale: "en" | "ru" = "en") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return { client, ...render(
    <I18nProvider initialLocale={locale} preloadedCatalogs={{}}><QueryClientProvider client={client}>
      <CrmClientLinks advertiserId="client-1" canEdit={canEdit} />
    </QueryClientProvider></I18nProvider>,
  ) };
}

describe("CrmClientLinks", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    design.value = "v2";
    mocks.grids.mockResolvedValue([]);
    // An API without channels: the links stay one list.
    mocks.channels.mockRejectedValue({ response: { status: 404 } });
    mocks.list.mockResolvedValue([
      link({}),
      link({
        id: "link-2",
        channelName: "Travel",
        url: "https://t.me/travel",
        lastUsedAt: "2026-12-12T10:00:00.000Z",
        plannedAt: "2026-12-25T10:00:00.000Z",
      }),
    ]);
  });

  it("adds one or several channels from one window", async () => {
    mocks.channels.mockResolvedValue([]);
    mocks.list.mockResolvedValue([]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add channel" }));
    expect(screen.getByLabelText("Link to the channel")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Several channels" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.queryByLabelText("Link to the channel")).toBeNull();
    expect(screen.getByLabelText("Regional channels")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check channels" })).toBeDisabled();
  });

  it("keeps a list that waits for Telegram when the grids fail to load again", async () => {
    window.localStorage.clear();
    mocks.channels.mockResolvedValue([]);
    mocks.list.mockResolvedValue([]);
    mocks.gridDraft.mockResolvedValue({ id: "draft" });
    mocks.inspect.mockResolvedValue({ state: "flood", retryAfterSeconds: 60 });
    const { client } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Add channel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Several channels" }));
    fireEvent.change(screen.getByLabelText("Regional channels"), { target: { value: "Київ - https://t.me/+Abcdefgh" } });
    fireEvent.click(screen.getByRole("button", { name: "Check channels" }));
    await screen.findByRole("button", { name: "Continue" });
    mocks.grids.mockRejectedValue({ response: { status: 502 } });
    await client.refetchQueries({ queryKey: clientRegionalGridsKey("client-1") });
    expect(await screen.findByText("Links could not be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change the list" }));
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeEnabled();
  });

  it("keeps existing channel controls usable while the API has not deployed regional grids", async () => {
    mocks.channels.mockResolvedValue([]);
    mocks.list.mockResolvedValue([]);
    mocks.grids.mockRejectedValue({ response: { status: 404 } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add channel" }));
    await waitFor(() => expect(mocks.grids).toHaveBeenCalled());
    expect(screen.getByLabelText("Link to the channel")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Several channels" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows each link with when it was last used and when it is planned", async () => {
    show();
    expect(await screen.findByRole("link", { name: "t.me/cooking" })).toHaveAttribute(
      "href",
      "https://t.me/cooking",
    );
    expect(screen.getByText("Not used yet")).toBeInTheDocument();
    expect(screen.getByText(/Last used: 12 Dec/)).toBeInTheDocument();
    expect(screen.getByText(/Planned for 25 Dec/)).toBeInTheDocument();
  });

  it("adds a link for the client", async () => {
    mocks.create.mockResolvedValue(link({ id: "link-3" }));
    show();
    fireEvent.change(await screen.findByLabelText("Client's channel"), {
      target: { value: " Books " },
    });
    fireEvent.change(screen.getByLabelText("Link"), { target: { value: "t.me/books" } });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith("client-1", {
        channelName: "Books",
        url: "t.me/books",
      }),
    );
  });

  it.each(["ru", "en"] as const)("asks for no date when a link is added or edited: %s", async (locale) => {
    const view = show(true, locale);
    await screen.findByRole("link", { name: "t.me/cooking" });
    expect(screen.queryByRole("button", { name: /Выбрать дату|Select date/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /(Edit|Изменить|Редактировать).*Cooking/ }));
    expect(view.container).not.toHaveTextContent(/Given on|Выбрать дату|Select date/);
  });

  it("says the client already has the link", async () => {
    mocks.create.mockRejectedValue({ response: { status: 409 } });
    show();
    fireEvent.change(await screen.findByLabelText("Client's channel"), {
      target: { value: "Books" },
    });
    fireEvent.change(screen.getByLabelText("Link"), { target: { value: "t.me/cooking" } });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This client already has this link",
    );
  });

  it("edits a link in place and archives it", async () => {
    mocks.update.mockResolvedValue(link({}));
    mocks.archive.mockResolvedValue(link({}));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Cooking" }));
    fireEvent.change(screen.getByDisplayValue("Cooking"), { target: { value: "Recipes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("client-1", "link-1", {
        channelName: "Recipes",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Archive Travel" }));
    await waitFor(() => expect(mocks.archive).toHaveBeenCalledWith("client-1", "link-2"));
  });

  it("draws edit, archive and delete with the design system's row buttons", async () => {
    show();
    await screen.findByRole("link", { name: "t.me/cooking" });
    const button = (name: string) => screen.getByRole("button", { name: `${name} Cooking` });
    expect(button("Edit")).toHaveClass("h-8", "w-8", "bg-blue-600");
    expect(button("Archive")).toHaveClass("h-8", "w-8", "border-neutral-700");
    expect(button("Delete")).toHaveClass("h-8", "w-8", "border-red-700");
  });

  it("restores an archived link", async () => {
    mocks.restore.mockResolvedValue(link({}));
    show();
    await screen.findByRole("link", { name: "t.me/cooking" });
    mocks.list.mockResolvedValue([link({ archivedAt: "2026-12-20T00:00:00.000Z" })]);
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore Cooking" }));
    await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith("client-1", "link-1"));
    expect(mocks.list).toHaveBeenCalledWith("client-1", true);
  });

  it("deletes a link only after a question", async () => {
    mocks.remove.mockResolvedValue({ id: "link-1" });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Cooking" }));
    expect(await screen.findByText("The link is deleted for good. It can be added again.")).toBeInTheDocument();
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith("client-1", "link-1"));
    await waitFor(() => expect(screen.queryByText(/deleted for good/)).toBeNull());
  });

  it("offers no changes to someone who may only read", async () => {
    show(false);
    await screen.findByRole("link", { name: "t.me/cooking" });
    expect(screen.queryByRole("button", { name: "Add link" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Cooking" })).toBeNull();
  });

  it("shows the given day itself west of UTC", async () => {
    vi.stubEnv("TZ", "America/New_York");
    mocks.list.mockResolvedValue([link({ addedOn: "2026-12-12" })]);
    show();
    expect(await screen.findByText(/12 Dec/)).toBeInTheDocument();
  });

  it("leaves the classic contact window as it was and asks the API nothing", () => {
    design.value = "classic";
    expect(show().container).toBeEmptyDOMElement();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("shows nothing against an API that has no client links", async () => {
    mocks.list.mockRejectedValue({ response: { status: 404 } });
    const view = show();
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    await waitFor(() => expect(view.container).toBeEmptyDOMElement());
  });
});
