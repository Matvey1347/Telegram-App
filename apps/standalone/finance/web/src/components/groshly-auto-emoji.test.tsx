import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import type { ComponentType } from "react";
import { GroshlyApp } from "@finance-web/groshly/main";
import { initial } from "@finance-web/groshly/data";

const App = GroshlyApp as ComponentType<{
  initialData: ReturnType<typeof initial>;
  previewScreen: string;
}>;

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["accounts", "Add account", "e.g. Cash", "фруктики"],
  ["categories", "Add category", "e.g. Travel", "owoce"],
  ["recurring", "Add recurring", "Netflix / Rent", "owoce"],
  ["debts", "New debt", "e.g. Alex", "owoce"],
  ["investments", "Add investment", "e.g. ETF or deposit", "owoce"],
  ["home", "Expense", "e.g. Coffee", "owoce"],
  ["home", "Income", "e.g. Coffee", "owoce"],
  ["home", "Transfer", "Between accounts", "owoce"],
])("suggests an emoji from the name in %s / %s", (page, action, placeholder, name) => {
  const data = initial();
  data.onboarded = true;
  data.lang = "en";
  render(<App initialData={data} previewScreen={page} />);
  fireEvent.click(screen.getByRole("button", { name: action }));
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: name } });
  expect(screen.getByRole("button", { name: "Choose emoji" })).toHaveTextContent("🍎");
});

it("keeps the saved account emoji when renaming an existing account", () => {
  const data = initial();
  data.onboarded = true;
  data.lang = "en";
  data.accounts[0] = { ...data.accounts[0], name: "R139 test account", emoji: "🌻" };
  render(<App initialData={data} previewScreen="accounts" />);
  fireEvent.click(screen.getByRole("button", { name: /R139 test account/ }));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Account name *" }), {
    target: { value: "owoce" },
  });
  expect(screen.getByRole("button", { name: "Choose emoji" })).toHaveTextContent("🌻");
});

it.each([[false, "🍎"], [true, "🚀"]] as const)(
  "uses the right emoji when renaming a payment occurrence (saved emoji: %s)",
  (hasSavedEmoji, expected) => {
    const data = initial();
    data.onboarded = true;
    data.lang = "en";
    const payment = {
      ...data.recurring[0],
      title: "Test plan",
      emoji: hasSavedEmoji ? "🚀" : "🔁",
      hasSavedEmoji,
    };
    data.recurring = [payment];
    render(<App initialData={data} previewScreen="recurring" />);
    fireEvent.click(screen.getByRole("button", { name: /Test plan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "owoce" },
    });
    expect(screen.getByRole("button", { name: "Choose emoji" })).toHaveTextContent(expected);
  },
);
