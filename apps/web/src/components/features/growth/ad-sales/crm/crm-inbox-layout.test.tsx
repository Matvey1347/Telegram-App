import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ChatShell } from "@/components/chat/chat-shell";

const locale = vi.hoisted(() => ({ current: "ru" }));
vi.mock("@/i18n/ui-text", () => ({
  useUiText: () => (text: string) => locale.current === "ru"
    ? ({ Conversations: "Переписки", Conversation: "Переписка" }[text] ?? text)
    : text,
}));

function renderInbox(selected: boolean) {
  const css = readFileSync(resolve(process.cwd(), "src/components/features/growth/ad-sales/crm/crm-inbox.module.css"), "utf8")
    .replace(/:global\(([^()]*)\)/g, "$1");
  const style = document.createElement("style");
  style.id = "crm-layout-test-css";
  style.textContent = css;
  document.head.append(style);
  render(<div className="inbox" data-v2><ChatShell list="List" thread="Chat" details={<aside>Client</aside>} selected={selected} /></div>);
  return style;
}

afterEach(() => document.getElementById("crm-layout-test-css")?.remove());

it.each([["ru", "Переписки"], ["en", "Conversations"]])(
  "keeps the desktop conversation list wide in the %s interface",
  (language, name) => {
    locale.current = language;
    renderInbox(true);
    expect(getComputedStyle(screen.getByRole("complementary", { name })).flexBasis).toBe("clamp(22rem, 38%, 30rem)");
  },
);

it.each([[false, "flex", "none"], [true, "none", "flex"]])(
  "switches mobile panes for the Russian interface when selected is %s",
  (selected, listDisplay, threadDisplay) => {
    locale.current = "ru";
    const style = renderInbox(selected);
    const media = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule =>
      rule instanceof CSSMediaRule && rule.conditionText === "(max-width: 1023px)")!;
    const display = (element: Element) => Array.from(media.cssRules)
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && !!rule.style.display && element.matches(rule.selectorText))
      .map((rule) => rule.style.display).at(-1);
    expect(display(screen.getByRole("complementary", { name: "Переписки" })) ?? "flex").toBe(listDisplay);
    expect(display(screen.getByRole("region", { name: "Переписка" }))).toBe(threadDisplay);
  },
);
