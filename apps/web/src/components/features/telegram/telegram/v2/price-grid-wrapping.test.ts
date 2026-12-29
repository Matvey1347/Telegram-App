import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("allows long price labels, amounts and view counts to wrap within their tiles", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(__dirname, "channels-v2.module.css"), "utf8");
  document.head.append(style);
  const grid = document.createElement("div");
  grid.className = "prices";
  grid.innerHTML = "<span><small>24 часа</small><b>12 345 678 ₴</b><small>600 000 просм.</small></span>";
  document.body.append(grid);
  try {
    for (const element of grid.querySelectorAll("small, b")) {
      const css = getComputedStyle(element);
      expect(css.whiteSpace).not.toBe("nowrap");
      expect(css.overflowWrap).toBe("anywhere");
      expect(css.textOverflow).not.toBe("ellipsis");
    }
  } finally {
    grid.remove();
    style.remove();
  }
});

it("moves the second sum of a card to a new line when both do not fit", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(__dirname, "channels-v2.module.css"), "utf8");
  document.head.append(style);
  const sums = document.createElement("div");
  sums.className = "sums";
  document.body.append(sums);
  try {
    expect(getComputedStyle(sums).flexWrap).toBe("wrap");
  } finally {
    sums.remove();
    style.remove();
  }
});
