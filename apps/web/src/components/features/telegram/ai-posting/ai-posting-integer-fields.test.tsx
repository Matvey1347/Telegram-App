import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AiPostingSphereWeights } from "./ai-posting-sphere-weights";

describe("AI Posting integer fields", () => {
  it("renders a shared integer input (text, numeric keypad) and keeps the value", () => {
    const onChange = vi.fn();
    render(<AiPostingSphereWeights spheres={[{ id: "a", name: "A" }, { id: "b", name: "B" }] as never} weights={{}} onChange={onChange} />);
    const input = screen.getAllByRole("textbox")[0]!;
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("type")).toBe("text");
    fireEvent.change(input, { target: { value: "42x" } });
    expect(onChange).toHaveBeenCalledWith({ a: 42 });
  });
});
