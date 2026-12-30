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

  it.each(["div", "label"] as const)("names every control after the field around it (%s)", (as) => {
    const unnamed: [string, string, ReactNode][] = [
      ["textbox", "Name", <Input key="i" />], ["textbox", "Name", <Textarea key="a" />], ["textbox", "Name", <Input key="p" placeholder="0" />],
      ["textbox", "Name", <TimeInput key="t" />], ["spinbutton", "Name", <CurrencyAmountInput key="m" type="number" currency="UAH" />],
      ["button", "Name: A", <Select key="s" value="a" onChange={noop}><option value="a">A</option></Select>],
      ["button", "Name: A", <SelectV2 key="v" value="a" onChange={noop}><option value="a">A</option></SelectV2>],
      ["button", "Name: A", <CustomSelect key="c" value="a" onChange={noop} options={[{ value: "a", label: "A" }]} />],
      ["button", "Name: A", <MultiSelect key="u" value={["a"]} onChange={noop} options={[{ value: "a", label: "A" }]} />],
      ["button", "Name: 02.01.2027", <DateInput key="d" value="2027-01-02" onChange={noop} />],
      ["button", "Name: 02.01.2027", <DateRangeInput key="r" from="2027-01-02" to="2027-01-02" onChange={noop} />],
    ];
    for (const [role, name, control] of unnamed) {
      const view = render(<FormField as={as} label="Name">{control}</FormField>);
      expect(screen.getByRole(role, { name })).toBeVisible();
      view.unmount();
    }
  });

  it("keeps a name of the control's own", () => {
    show(<FormField label="Channels"><Input aria-label="Search channels" /></FormField>);
    expect(screen.getByRole("textbox", { name: "Search channels" })).toBeVisible();
  });

  it("says that the field is required and what is wrong with it", () => {
    show(<><FormField label="Name" required error="Enter a name"><Input aria-describedby="hint" /></FormField><p id="hint">Shown to everyone</p>
      <FormField label="Kind" error="Choose a kind"><Select value="" onChange={noop}><option value="">None</option></Select></FormField></>);
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(name).toBeRequired();
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription("Shown to everyone Enter a name");
    expect(screen.getByRole("button", { name: "Kind: None" })).toHaveAccessibleDescription("Choose a kind");
  });

  it("does not carry the field over to a window opened from it", () => {
    show(<FormField label="Name" required error="Enter a name"><Modal open title="Window" onClose={noop}><Input aria-label="Search" /></Modal></FormField>);
    const search = screen.getByRole("textbox", { name: "Search" });
    expect(search).not.toBeRequired();
    expect(search).toBeValid();
  });

  it("announces the surrounding field label and selected value for both selectors", () => {
    show(<><FormField label="Member"><Select value="a" onChange={noop}><option value="a">Agent Test</option></Select></FormField><FormField label="Category"><CustomSelect value="a" onChange={noop} options={[{ value: "a", label: "Own promo" }]} /></FormField></>);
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
