import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Modal } from "./modal";

describe("Modal height contract", () => {
  it("caps the dialog at 80% of the viewport and scrolls the body inside", () => {
    render(
      <Modal open onClose={vi.fn()} title="Tall form" footer={<button type="button">Save</button>}>
        <div style={{ height: 4000 }}>Long content</div>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Tall form" });
    expect(dialog).toHaveClass("max-h-[80dvh]", "overflow-hidden");
    const body = screen.getByText("Long content").parentElement as HTMLElement;
    expect(body).toHaveClass("overflow-y-auto", "min-h-0", "flex-1");
  });

  it("keeps the footer actions outside the scrolling body", () => {
    render(
      <Modal open onClose={vi.fn()} title="Tall form" footer={<button type="button">Save</button>}>
        <p>Body</p>
      </Modal>,
    );
    const save = screen.getByRole("button", { name: "Save" });
    const body = screen.getByText("Body").parentElement as HTMLElement;
    expect(body).not.toContainElement(save);
    expect(save.closest("footer")).toHaveClass("shrink-0");
  });

  it("is the only place that hand-rolls a full-screen modal overlay", () => {
    const root = path.resolve(__dirname, "../..");
    // The notification panel is an anchored popover with a light backdrop, not a task modal.
    const allowed = ["components/ui/modal.tsx", "components/features/operations/notifications/notification-panel.tsx"];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) {
          const text = readFileSync(full, "utf8");
          if (/fixed inset-0[^"`]*bg-black\/\d+/.test(text) && /role="dialog"|aria-modal|z-\[?(50|90)\]?/.test(text) && !allowed.some((entry) => full.endsWith(entry))) {
            offenders.push(path.relative(root, full));
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
