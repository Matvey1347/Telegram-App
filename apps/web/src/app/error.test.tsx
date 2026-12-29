import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AppError from "./error";
import { isChunkLoadError } from "@/lib/chunk-load-error";
import { reloadPage } from "@/lib/error-recovery";
vi.mock("@/lib/error-recovery", () => ({ reloadPage: vi.fn(), reportBoundaryError: vi.fn(async () => {}) }));

afterEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  document.cookie = "nexeloq-design-choice=; Max-Age=0; Path=/";
  window.history.replaceState(null, "", "/");
});

it("offers recovery in Russian for the new design even outside the app providers", async () => {
  document.cookie = "nexeloq-design-choice=v2.dark; Path=/";
  window.history.pushState(null, "", "/new");
  const reset = vi.fn();
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  render(<AppError reset={reset} />);
  const retry = await screen.findByRole("button", { name: "Повторить" });
  expect(screen.getByText("Что-то пошло не так")).toBeInTheDocument();
  fireEvent.click(retry);
  expect(reloadPage).toHaveBeenCalledOnce();
  expect(reset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Назад" }));
  expect(back).toHaveBeenCalledOnce();
  await waitFor(() => expect(document.querySelector('[data-error-theme="dark"]')).toBeInTheDocument());
  back.mockRestore();
});

it("is in the new design for a browser that never chose one", async () => {
  render(<AppError reset={vi.fn()} />);
  expect(await screen.findByText("Что-то пошло не так")).toBeInTheDocument();
});

it("keeps the neutral screen in Groshly, but not on the Finance page of the app", async () => {
  window.history.replaceState(null, "", "/finance/bot-1/accounts");
  const { unmount } = render(<AppError reset={vi.fn()} />);
  expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
  expect(document.querySelector("[data-error-theme]")).toBeNull();
  unmount();
  window.history.replaceState(null, "", "/finance");
  render(<AppError reset={vi.fn()} />);
  expect(await screen.findByText("Что-то пошло не так")).toBeInTheDocument();
});

it("keeps the classic error screen for a member who chose the old design", () => {
  document.cookie = "nexeloq-design-choice=classic.light; Path=/";
  render(<AppError reset={vi.fn()} />);
  expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
});

it("recognizes failed lazy chunks so retry can reload the page", () => {
  expect(isChunkLoadError(Object.assign(new Error("Loading chunk 42 failed"), { name: "ChunkLoadError" }))).toBe(true);
  expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
  expect(isChunkLoadError(new Error("Other error"))).toBe(false);
});

it("automatically reloads a failed chunk only once in the session", async () => {
  document.cookie = "nexeloq-design-choice=classic.light; Path=/";
  const error = new Error("Loading CSS chunk 42 failed");
  const first = render(<AppError error={error} reset={vi.fn()} />);
  await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
  first.unmount();
  render(<AppError error={error} reset={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("Something went wrong.")).toBeInTheDocument());
  expect(reloadPage).toHaveBeenCalledTimes(1);
});

it("does not consume the automatic retry while offline", async () => {
  document.cookie = "nexeloq-design-choice=classic.light; Path=/";
  vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false);
  render(<AppError error={new Error("Loading chunk 42 failed")} reset={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("Something went wrong.")).toBeInTheDocument());
  expect(reloadPage).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("nexeloq-chunk-reload")).toBeNull();
});
