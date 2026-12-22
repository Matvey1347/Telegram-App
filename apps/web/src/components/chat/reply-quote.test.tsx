import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ReplyQuote } from "./reply-quote";

it("clamps the quoted text to three lines until it is expanded", () => {
  render(<ReplyQuote reply={{ id: "1", text: "long quoted text" }} telegram />);
  const quote = screen.getByRole("button", { name: "long quoted text" });

  // `block` overrides the display that line-clamp needs, so the two never combine.
  expect(quote).toHaveClass("line-clamp-3");
  expect(quote).not.toHaveClass("block");

  fireEvent.click(quote);
  expect(quote).not.toHaveClass("line-clamp-3");
  expect(quote).toHaveClass("block");
});
