import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DecimalInput } from "./decimal-input";

function Harness({ initial = 100 }: { initial?: number }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <DecimalInput aria-label="X" min={0} max={100} value={value} onValueChange={setValue} />
      <output>{value}</output>
    </>
  );
}

describe("DecimalInput", () => {
  const field = () => screen.getByLabelText("X") as HTMLInputElement;
  const type = (value: string) => fireEvent.change(field(), { target: { value } });

  it("is a text field with a decimal keypad and lets a fraction be typed", () => {
    render(<Harness />);
    expect(field()).toHaveAttribute("type", "text");
    expect(field()).toHaveAttribute("inputmode", "decimal");
    type("12.");
    expect(field().value).toBe("12.");
    type("12,5");
    expect(screen.getByRole("status")).toHaveTextContent("12.5");
  });

  it("accepts a fraction typed without the leading zero", () => {
    render(<Harness />);
    type("");
    type(".");
    expect(field().value).toBe(".");
    type(".5");
    expect(screen.getByRole("status")).toHaveTextContent("0.5");
    expect(field().value).toBe(".5");
  });

  it("clamps to the range, ignores an empty draft and restores it on blur", () => {
    render(<Harness initial={40} />);
    type("250");
    expect(screen.getByRole("status")).toHaveTextContent("100");
    type("");
    expect(screen.getByRole("status")).toHaveTextContent("100");
    fireEvent.blur(field());
    expect(field().value).toBe("100");
  });
});
