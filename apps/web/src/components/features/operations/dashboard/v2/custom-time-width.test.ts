import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// TimeInput: 12 px left padding, 44 px under the clock icon (pr-11), two 1 px borders.
const TIME_INPUT_CHROME = 58;
// "16:17" measures 45 px at 16 px, the font size every input gets on a phone (globals.css).
const TIME_TEXT_ON_PHONE = 45;

it("leaves room for a whole custom time at the phone font size", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(__dirname, "day-board.module.css"), "utf8");
  document.head.append(style);
  const row = document.createElement("div");
  row.className = "custom";
  row.innerHTML = "<div></div><div></div><button></button>";
  document.body.append(row);
  try {
    const time = getComputedStyle(row.children[1]);
    expect(time.flexShrink).toBe("0");
    expect(parseFloat(time.width) - TIME_INPUT_CHROME).toBeGreaterThan(TIME_TEXT_ON_PHONE);
  } finally {
    row.remove();
    style.remove();
  }
});
