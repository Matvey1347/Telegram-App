import { fireEvent, screen } from "@testing-library/react";
import { renderInRussian as render } from "@/test/render-with-i18n";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { AiPostingSphereWeights } from "./ai-posting-sphere-weights";

function Harness() {
  const [weights, setWeights] = useState<Record<string, number>>({});
  return (
    <AiPostingSphereWeights
      spheres={[{ id: "a", name: "A" }, { id: "b", name: "B" }] as never}
      weights={weights}
      onChange={setWeights}
    />
  );
}

describe("AI Posting integer fields", () => {
  it("keeps digits in the shared integer input and rejects a value out of range", () => {
    render(<Harness />);
    const input = screen.getAllByRole("textbox", { hidden: true })[0] as HTMLInputElement;
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("type", "text");
    fireEvent.change(input, { target: { value: "42x" } });
    expect(input).toHaveValue("42");
    fireEvent.change(input, { target: { value: "420" } });
    expect(input).toHaveValue("42");
    fireEvent.change(input, { target: { value: "" } });
    expect(input).toHaveValue("");
  });
});
