import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { CurrencyAmountInput } from "./currency-amount-input";
import { CustomSelect, DateInput, DateRangeInput, FormField, Input, Modal, MultiSelect, Select, Textarea, TimeInput } from "./primitives";
import { Select as SelectV2 } from "./v2/select";
import { StepField } from "./v2/step-parts";

const noop = () => undefined;
const controls: Record<string, ReactNode> = {
  text: <Input aria-label="Name" />,
  password: <Input aria-label="Name" type="password" />,
  area: <Textarea aria-label="Name" />,
  select: <Select aria-label="Name" value="a" onChange={noop}><option value="a">A</option></Select>,
  selectV2: <SelectV2 aria-label="Name" value="a" onChange={noop}><option value="a">A</option></SelectV2>,
  custom: <CustomSelect ariaLabel="Name" value="a" onChange={noop} options={[{ value: "a", label: "A" }]} />,
  multi: <MultiSelect ariaLabel="Name" value={[]} onChange={noop} options={[]} />,
  date: <DateInput aria-label="Name" value="" onChange={noop} />,
  period: <DateRangeInput ariaLabel="Name" onChange={noop} />,
  time: <TimeInput aria-label="Name" />,
  money: <CurrencyAmountInput aria-label="Name" currency="UAH" currencies={["UAH"]} onCurrencyChange={noop} />,
  placeholder: <Input placeholder="Name" />,
};
const show = (node: ReactNode, design: "v2" | "classic" = "v2") =>
  render(<AppearanceProvider initialAppearance={{ design, theme: "light" }}>{node}</AppearanceProvider>).container;
const labels = (root: ParentNode) => [...root.querySelectorAll(".nx-frame-label")].map((label) => label.textContent);

describe("label in the border of a field that stands alone", () => {
  it.each(Object.entries(controls))("%s shows its own name once, only in the new design", (_, control) => {
    const root = show(control);
    expect(labels(root)).toEqual(["Name"]);
    expect(root.querySelector(".nx-frame-label")).toHaveAttribute("aria-hidden", "true");
    expect(labels(show(control, "classic"))).toEqual([]);
  });

  it("leaves the label to the field around it, but not across a window opened from that field", () => {
    expect(labels(show(<><FormField label="Name">{controls.text}</FormField><StepField label="Name">{controls.text}</StepField></>))).toEqual([]);
    show(<FormField label="Name"><Modal open title="Window" onClose={noop}>{controls.text}</Modal></FormField>);
    expect(labels(document)).toEqual(["Name"]);
  });

  it("shows a shorter label than the accessible name, or none", () => {
    const root = show(<><Input aria-label="Date: Channel" frameLabel="Date" /><Textarea aria-label="Message" frameLabel={false} /></>);
    expect(labels(root)).toEqual(["Date"]);
    expect(screen.getByRole("textbox", { name: "Date: Channel" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeVisible();
  });

  it("reads a select without a name of its own as its label with the chosen value", () => {
    show(<CustomSelect frameLabel="Channel" value="a" onChange={noop} options={[{ value: "a", label: "News" }]} />);
    expect(screen.getByRole("button", { name: "Channel: News" })).toBeVisible();
  });

  it("announces the surrounding field label and selected value for both selectors", () => {
    show(<><FormField label="Member" nameSelect><Select value="a" onChange={noop}><option value="a">Agent Test</option></Select></FormField><FormField label="Category" nameSelect><CustomSelect value="a" onChange={noop} options={[{ value: "a", label: "Own promo" }]} /></FormField></>);
    expect(screen.getByRole("button", { name: "Member: Agent Test" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Category: Own promo" })).toBeVisible();
  });

  it("keeps the size and place of the field in its row", () => {
    const root = show(<Input aria-label="Name" className="mt-2 max-w-xs flex-1 pl-9 sm:w-40" />);
    expect(root.firstElementChild).toHaveClass("mt-2", "max-w-xs", "flex-1", "sm:w-40");
    expect(screen.getByRole("textbox")).toHaveClass("pl-9");
    expect(screen.getByRole("textbox")).not.toHaveClass("mt-2");
  });
});
