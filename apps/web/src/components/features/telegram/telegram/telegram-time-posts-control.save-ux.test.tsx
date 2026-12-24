import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { AddTimePostButton, TimePostsControl } from "./telegram-time-posts-control";

const calls = vi.hoisted(() => ({
  count: 0,
  impl: (() => Promise.resolve({})) as () => Promise<unknown>,
  pushToast: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  telegramChannelsApi: {
    updateQuiet: () => {
      calls.count += 1;
      return calls.impl();
    },
  },
}));
vi.mock("@/lib/features/telegram/telegram-channel-cache", () => ({
  patchTelegramChannelCaches: vi.fn(),
}));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: calls.pushToast }),
}));

const loader = () => document.querySelector("[data-modal-loader]");
const timePost = { id: "t1", title: "Morning", time: "09:00", iconId: null, iconPresentation: null };

function renderControl(kind: "manage" | "add") {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      {kind === "manage" ? (
        <TimePostsControl channelId="c1" timePosts={[timePost]} />
      ) : (
        <AddTimePostButton channelId="c1" timePosts={[]} />
      )}
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: kind === "manage" ? "Time posts" : "Add new time" }));
}

describe.each([
  { kind: "manage" as const, primary: "Save times", field: "Morning" },
  { kind: "add" as const, primary: "Add time", field: "" },
])("time posts $kind modal save UX", ({ kind, primary }) => {
  beforeEach(() => {
    calls.count = 0;
    calls.pushToast.mockReset();
  });

  it("shows the body loader with a disabled footer while saving, then closes", async () => {
    let release: (value: unknown) => void = () => undefined;
    calls.impl = () => new Promise((resolve) => { release = resolve; });
    renderControl(kind);
    fireEvent.click(screen.getByRole("button", { name: primary }));
    await waitFor(() => expect(loader()).not.toBeNull());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(calls.pushToast).not.toHaveBeenCalledWith(expect.anything(), "loading");
    release({ id: "c1", timePosts: [] });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.pushToast).toHaveBeenCalledWith(expect.any(String), "success");
  });

  it("stays open with the typed value and no loader when saving fails", async () => {
    calls.impl = () => Promise.reject(new Error("nope"));
    renderControl(kind);
    const title = screen.getAllByPlaceholderText("Optional label")[0];
    fireEvent.change(title, { target: { value: "Evening" } });
    fireEvent.click(screen.getByRole("button", { name: primary }));
    await waitFor(() => expect(calls.pushToast).toHaveBeenCalledWith(expect.any(String), "error"));
    await waitFor(() => expect(loader()).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText("Optional label")[0]).toHaveValue("Evening");
    expect(screen.getByRole("button", { name: primary })).toBeEnabled();
  });
});
