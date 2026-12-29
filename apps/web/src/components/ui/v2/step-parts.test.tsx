import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CurrencyAmountInput } from "../currency-amount-input";
import { TimeInput } from "../time-input";
import { StepField, StepFold, StepRefusal, StepSwitch } from "./step-parts";

it("uses the shared green switch and toggles from the entire row", () => {
  const onChange = vi.fn();
  const { rerender } = render(<StepSwitch label="Free" checked={false} onChange={onChange} />);
  const row = screen.getByRole("switch", { name: "Free" });
  expect(row.querySelector('[data-shared-switch]')).toHaveClass("bg-neutral-600");
  fireEvent.click(row);
  expect(onChange).toHaveBeenCalledWith(true);
  rerender(<StepSwitch label="Free" checked onChange={onChange} />);
  expect(row.querySelector('[data-shared-switch]')).toHaveClass("bg-emerald-600");
});

it("names the control by the label in the border and says it only once", () => {
  const { container } = render(<StepField label="Client" hint="As in Telegram"><input /></StepField>);
  expect(screen.getByRole("textbox", { name: "Client" })).toBeVisible();
  expect(screen.getAllByText("Client")).toHaveLength(1);
  // The border with the gap is decoration: neither a group nor a second label for a screen reader.
  expect(screen.queryByRole("group")).toBeNull();
  expect(container.querySelector("fieldset legend")).toHaveAttribute("data-label", "Client");
});

it("shows a time without the clock only where it is asked for", () => {
  const { container, rerender } = render(<TimeInput aria-label="Time" />);
  expect(container.querySelector("svg")).not.toBeNull();
  rerender(<TimeInput noIcon aria-label="Time" />);
  expect(container.querySelector("svg")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Time" })).not.toHaveAttribute("noIcon");
});

it("links a wrong answer to its message once the question refuses it", () => {
  const field = <StepFold title="Paid" invalid><StepField label="Paid at" invalid><TimeInput /></StepField><StepField label="Note"><input /></StepField></StepFold>;
  const { container, rerender } = render(<StepRefusal value={null}>{field}</StepRefusal>);
  const fold = container.querySelector("details")!, input = () => fold.querySelector("input")!;
  expect(fold.open).toBe(false);
  expect(input()).not.toHaveAttribute("aria-invalid");
  rerender(<StepRefusal value="reason">{field}<p id="reason">No such time</p></StepRefusal>);
  // A folded field would hide what has to be corrected.
  expect(fold.open).toBe(true);
  expect(screen.getByRole("textbox", { name: "Paid at" })).toHaveAccessibleDescription("No such time");
  expect(container.querySelectorAll("[data-invalid]")).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: "Note" })).toBeValid();
});

it("stops a long sum before its currency", () => {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = readFileSync(resolve(__dirname, "../../../app/(internal)/nexeloq-v2/components.css"), "utf8");
  document.documentElement.dataset.design = "v2";
  render(<><StepField label="Sum"><CurrencyAmountInput currency="грн" /></StepField><StepField label="Time"><TimeInput noIcon /></StepField></>);
  expect(getComputedStyle(screen.getByRole("textbox", { name: /Sum/ })).paddingRight).toBe("48px");
  expect(getComputedStyle(screen.getByRole("textbox", { name: "Time" })).paddingRight).toBe("0px");
  delete document.documentElement.dataset.design;
  style.remove();
});
