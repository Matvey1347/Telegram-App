import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { OwnPromotionInviteLinks } from "./own-promotion-invite-links";

const mocks = vi.hoisted(() => ({
  sources: vi.fn(),
  createInviteLink: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    inviteLinkAccounts: mocks.sources,
    createInviteLink: mocks.createInviteLink,
  },
}));

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }),
}));

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
});

const publisher = { id: "publisher", title: "Publisher" } as never;

function renderWindow(onChange = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <OwnPromotionInviteLinks
        value={{ telegramChannelId: "promoted" } as never}
        publishers={[publisher]}
        placementDateFor={() => "2026-12-01"}
        onChange={onChange}
      />
    </QueryClientProvider>,
  );
  return onChange;
}

async function openAndFill() {
  mocks.sources.mockResolvedValue([
    { sourceId: "account-1", isPreferredInviteLinkAccount: true, role: "OWNER", displayName: "@creator" },
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Publisher" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Create and select" })).toBeTruthy());
  fireEvent.change(screen.getByPlaceholderText("e.g. Mutual promotion October"), {
    target: { value: "Promo link" },
  });
}

describe("OwnPromotionInviteLinks create window", () => {
  it("blocks the whole window with a body loader while Telegram creates the link", async () => {
    let finish!: (value: unknown) => void;
    mocks.createInviteLink.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    renderWindow();
    await openAndFill();

    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));

    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      finish({ id: "created", name: "Promo link", url: "https://t.me/+created" });
    });
  });

  it("keeps the window open with typed data and no loader after a failed create", async () => {
    mocks.createInviteLink.mockRejectedValueOnce(new Error("telegram down"));
    renderWindow();
    await openAndFill();

    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));

    await waitFor(() => expect(screen.getByText(/Telegram could not create the invite link/)).toBeTruthy());
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect((screen.getByPlaceholderText("e.g. Mutual promotion October") as HTMLInputElement).value).toBe("Promo link");
  });

  it("closes the window and reports the created link on success", async () => {
    mocks.createInviteLink.mockResolvedValueOnce({ id: "created", name: "Promo link", url: "https://t.me/+created" });
    const onChange = renderWindow();
    await openAndFill();

    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));

    await waitFor(() => expect(screen.queryByText("Create channel tracking link")).toBeNull());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      publisherInviteLinks: { publisher: { id: "created", url: "https://t.me/+created" } },
    }));
  });
});
