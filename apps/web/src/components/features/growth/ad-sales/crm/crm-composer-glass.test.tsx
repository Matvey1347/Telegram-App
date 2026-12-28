import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChatThread } from "@/components/chat/chat-thread";
import { CrmChatMediaControls } from "./crm-chat-media-controls";
import { CrmAiEditorButton } from "./crm-composer-control";
import { CrmMessageComposer } from "./crm-message-composer";

function setup() {
  render(<QueryClientProvider client={new QueryClient()}><CrmMessageComposer workspaceId="w" conversationId="c" sending={false} onSend={vi.fn()}
    extraControls={() => <><CrmChatMediaControls capabilities={{ canUpload: true } as never} disabled={false} onUpload={vi.fn()} /><CrmAiEditorButton onClick={vi.fn()} /></>} /></QueryClientProvider>);
}
/** Resting colour utilities that ignore the chat theme (dark-only palette shades). */
const fixedColours = (element: HTMLElement) => element.className.split(/\s+/).filter((name) => /^(hover:)?(text|bg)-(neutral|blue)-\d+$/.test(name));

describe("CRM composer glass bar", () => {
  it("exposes one labelled composer group with attachment control, text field and emoji inside the capsule", () => {
    setup();
    const group = screen.getByRole("group", { name: "Message composer" });
    const field = screen.getByRole("textbox", { name: "Message text" });
    expect(group).toContainElement(screen.getByRole("button", { name: "Attach file" }));
    expect(group).toContainElement(field);
    const capsule = field.parentElement!;
    expect(capsule).toContainElement(screen.getByRole("button", { name: "Formatting" }));
  });

  it.each([["Attach file", "--chat-icon"], ["Record audio", "--chat-icon"], ["Formatting", "--chat-icon"], ["AI editor", "--chat-source"]])(
    "colours %s from the chat theme, so it stays visible on light glass", (name, token) => {
      setup();
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain(`text-[color:var(${token},`);
      expect(fixedColours(button)).toEqual([]);
    });

  it("overrides the picker's own dark-theme colour on the emoji button", () => {
    setup();
    expect(screen.getByRole("button", { name: /emoji/i }).className).toContain("!text-[color:var(--chat-icon,");
  });

  it("puts the formatting icons on a surface of the same theme", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Formatting" }));
    const toolbar = screen.getByRole("toolbar", { name: "Message formatting" });
    expect(toolbar.className).toContain("bg-[color:var(--chat-chrome-bg,");
    expect(fixedColours(toolbar)).toEqual([]);
  });

  it("themes the button that loads older messages", () => {
    render(<ChatThread threadId="t" presentation="telegram" messages={[]} hasOlder onLoadOlder={vi.fn()} capabilities={{} as never} />);
    const { className } = screen.getByRole("button", { name: "Load older messages" });
    expect(className).toContain("!text-[color:var(--chat-icon)]");
    expect(className).toContain("!bg-[color:var(--chat-chrome-bg)]");
  });
});

describe("chat icon tokens", () => {
  const css = readFileSync(resolve(__dirname, "../../../../chat/telegram-chat-colors.module.css"), "utf8");
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
  };
  const rules = [...css.matchAll(/\{([^{}]*--chat-icon:[^{}]*)\}/g)].map(([, body]) => body);
  const token = (body: string, name: string) => body.match(new RegExp(`${name}: (#[0-9a-f]{6});`))![1];

  it("keeps icons readable on every surface in the dark and both light blocks", () => {
    expect(rules).toHaveLength(3);
    for (const body of rules) {
      for (const surface of ["--chat-chrome-bg", "--chat-icon-hover"]) {
        expect(contrast(token(body, "--chat-icon"), token(body, surface))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(token(body, "--chat-source"), token(body, surface))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
