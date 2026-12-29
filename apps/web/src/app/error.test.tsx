import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AppError from "./error";
import { isChunkLoadError } from "@/lib/chunk-load-error";
import { reloadPage } from "@/lib/error-recovery";
vi.mock("@/lib/error-recovery", () => ({ reloadPage: vi.fn(), reportBoundaryError: vi.fn(async () => {}) }));

afterEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  document.cookie = "nexeloq-appearance=; Max-Age=0; Path=/";
  window.history.replaceState(null, "", "/");
});

it("offers recovery in Russian for the new design even outside the app providers", async () => {
  document.cookie = "nexeloq-appearance=v2.dark; Path=/";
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

it("keeps the classic error screen", () => {
  render(<AppError reset={vi.fn()} />);
  expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
});

it("recognizes failed lazy chunks so retry can reload the page", () => {
  expect(isChunkLoadError(Object.assign(new Error("Loading chunk 42 failed"), { name: "ChunkLoadError" }))).toBe(true);
  expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
  expect(isChunkLoadError(new Error("Other error"))).toBe(false);
});

it("automatically reloads a failed chunk only once in the session", async () => {
  const error = new Error("Loading CSS chunk 42 failed");
  const first = render(<AppError error={error} reset={vi.fn()} />);
  await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
  first.unmount();
  render(<AppError error={error} reset={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("Something went wrong.")).toBeInTheDocument());
  expect(reloadPage).toHaveBeenCalledTimes(1);
});

it("does not consume the automatic retry while offline", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false);
  render(<AppError error={new Error("Loading chunk 42 failed")} reset={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("Something went wrong.")).toBeInTheDocument());
  expect(reloadPage).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("nexeloq-chunk-reload")).toBeNull();
});
