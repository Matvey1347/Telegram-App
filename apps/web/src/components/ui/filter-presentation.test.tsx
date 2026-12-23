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

function Harness({ mobile }: { mobile: boolean }) {
  const [open, setOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [search, setSearch] = useState("");
  const presentation = { isMobile: mobile, open, setOpen };
  return <>
    <FilterButton presentation={presentation} desktopOpen={desktopOpen} toggleDesktop={() => setDesktopOpen(!desktopOpen)} />
    <FilterSurface presentation={presentation} desktopOpen={desktopOpen}>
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

  it("keeps desktop filters inline", () => {
    render(<Harness mobile={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Фильтры" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Скрыть фильтры" })).toHaveAttribute("aria-expanded", "true");
  });
});
