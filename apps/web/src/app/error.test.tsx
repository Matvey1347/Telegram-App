import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AppError from "./error";

afterEach(() => {
  document.cookie = "nexeloq-appearance=; Max-Age=0; Path=/";
  window.history.replaceState(null, "", "/");
});

it("offers recovery in Russian for the new design even outside the app providers", async () => {
  document.cookie = "nexeloq-appearance=v2.dark; Path=/";
  window.history.replaceState(null, "", "/new");
  const reset = vi.fn();
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  render(<AppError reset={reset} />);
  const retry = await screen.findByRole("button", { name: "Повторить" });
  expect(screen.getByText("Что-то пошло не так")).toBeInTheDocument();
  fireEvent.click(retry);
  expect(reset).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Назад" }));
  expect(back).toHaveBeenCalledOnce();
  await waitFor(() => expect(document.querySelector('[data-error-theme="dark"]')).toBeInTheDocument());
  back.mockRestore();
});

it("keeps the classic error screen", () => {
  render(<AppError reset={vi.fn()} />);
  expect(screen.getByText("Something went wrong.")).toBeInTheDocument();
});
