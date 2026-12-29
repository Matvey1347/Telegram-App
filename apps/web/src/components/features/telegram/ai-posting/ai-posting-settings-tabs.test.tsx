import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderInRussian } from "@/test/render-with-i18n";
import { AiPostingSettingsTabs } from "./ai-posting-settings-tabs";

describe("AiPostingSettingsTabs", () => {
  it("shows current settings tabs and reports the selected section", () => {
    const onChange = vi.fn();
    renderInRussian(<AiPostingSettingsTabs value="idea" onChange={onChange} />);

    expect(
      screen.getByRole("group", { name: "Разделы AI Posting" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Идея канала" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Импорт / экспорт" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Источники" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Автопилот" }));
    expect(onChange).toHaveBeenCalledWith("autopilot");
    fireEvent.click(screen.getByRole("link", { name: "Медиа" }));
    expect(onChange).toHaveBeenCalledWith("images");
    expect(screen.getByRole("link", { name: "Медиа" })).toHaveAttribute("href", "?aiPostingTab=images");
  });

  it("has no chat tab and keeps every remaining settings section", () => {
    renderInRussian(<AiPostingSettingsTabs value="idea" onChange={vi.fn()} />);

    expect(screen.queryByRole("link", { name: "Чат" })).not.toBeInTheDocument();
    for (const name of ["Автопилот", "Идея канала", "Как писать", "Медиа", "Импорт / экспорт"])
      expect(screen.getByRole("link", { name })).toBeVisible();
  });
});
