import "./v2/dialog-test";
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FilterButton, FilterSurface } from "./filter-presentation";

// Only the common namespace is loaded on every page that shows this button.
vi.mock("@/providers/i18n-provider", async () => {
  const { default: common } = await import("@/i18n/locales/ru/common");
  return {
    useI18n: () => ({ t: (key: string) => (common as Record<string, string>)[key] ?? key }),
    useOptionalI18n: () => null,
  };
});

function Harness({ mobile, design }: { mobile: boolean; design?: "v2" }) {
  const [open, setOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [search, setSearch] = useState("");
  const presentation = { isMobile: mobile, open, setOpen, design };
  return <>
    <FilterButton presentation={presentation} desktopOpen={desktopOpen} toggleDesktop={() => setDesktopOpen(!desktopOpen)} />
    <FilterSurface presentation={presentation} desktopOpen={desktopOpen}>
      <button onClick={() => setSearch("")}>Clear</button>
      <input aria-label="Поиск" value={search} onChange={(event) => setSearch(event.target.value)} />
    </FilterSurface>
  </>;
}

describe("filter presentation", () => {
  it.each(["campaigns", "hypotheses", "promo"])("opens a full-width mobile modal for %s and keeps the chosen filters", () => {
    render(<Harness mobile />);
    const button = screen.getByRole("button", { name: "Фильтры" });
    expect(button).toHaveClass("w-full");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Фильтры" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "канал" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByRole("textbox")).toHaveValue("канал");
  });

  it.each([390, 1440])("uses the CRM dialog at %i px, keeps values and restores focus", (width) => {
    render(<Harness mobile={width === 390} design="v2" />);
    const trigger = screen.getByRole("button", { name: "Фильтры" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Фильтры" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "канал" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Готово" }));
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole("textbox")).toHaveValue("канал");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("keeps a focused field's outline inside the scrollable filter dialog", () => {
    render(<Harness mobile design="v2" />);
    fireEvent.click(screen.getByRole("button", { name: "Фильтры" }));
    const field = screen.getByRole("textbox");
    field.focus();
    expect(field).toHaveFocus();
    const body = field.closest(".nx-body")!;
    const content = body.firstElementChild!;
    expect(content).toContainElement(field);
    const inset = getComputedStyle(content);
    expect(parseFloat(inset.paddingLeft)).toBeGreaterThanOrEqual(3);
    expect(parseFloat(inset.paddingRight)).toBeGreaterThanOrEqual(3);
  });

  it("keeps desktop filters inline", () => {
    render(<Harness mobile={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Фильтры" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Скрыть фильтры" })).toHaveAttribute("aria-expanded", "true");
  });
});
