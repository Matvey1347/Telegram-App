import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { IconAvatar } from "./icon-avatar";

const emoji = { type: "unicode" as const, value: "💰", name: "money" };

it("draws an emoji without a tile behind it in v2", () => {
  const { container } = render(<>
    <IconAvatar icon={emoji} label="Cash" />
    <IconAvatar icon={{ ...emoji, telegramCustomEmojiKind: "STATIC", telegramCustomEmojiAssetUrl: "https://cdn.test/e.png" }} label="Card" />
    <IconAvatar label="Plain" />
  </>);
  expect(container.querySelectorAll("[data-emoji]")).toHaveLength(2);
  // A letter placeholder keeps its tile: only emoji lose it.
  expect(container.lastElementChild).not.toHaveAttribute("data-emoji");
  const css = readFileSync(resolve(__dirname, "../../app/(internal)/nexeloq-v2/components.css"), "utf8");
  expect(css).toMatch(/html\[data-design="v2"\] \[data-emoji\] \{ background: none !important; border-radius: 0 !important; \}/);
});
