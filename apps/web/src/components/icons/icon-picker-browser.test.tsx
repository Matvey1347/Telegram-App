import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { uiCopy } from "@/lib/ui-i18n";
import { IconPickerBrowser } from "./icon-picker-browser";

function renderBrowser(locale: "ru" | "en") {
  return render(
    <IconPickerBrowser
      scrollAreaRef={createRef<HTMLDivElement>()}
      setSectionRef={vi.fn()}
      ui={uiCopy(locale)}
      activeSection="custom"
      allowImages
      customIcons={[]}
      emojiByCategory={{
        people: [],
        nature: [],
        food: [],
        activity: [],
        travel: [],
        objects: [],
        symbols: [],
        flags: [],
      }}
      filteredStandardIcons={[]}
      hasRecentItems={false}
      isSearching={false}
      loadingCustomIcons={false}
      savedRecent={[]}
      scrollToSection={vi.fn()}
      selectCustomIcon={vi.fn()}
      selectRecentSaved={vi.fn()}
      selectRecentStandard={vi.fn()}
      selectStandardIcon={vi.fn()}
      standardIconsReady
      standardRecent={[]}
      totalSearchResults={0}
    />,
  );
}

describe("IconPickerBrowser custom section caption", () => {
  it("shows the count in Russian, not the English word", () => {
    renderBrowser("ru");
    const caption = screen.getByText("Свои").parentElement;
    expect(caption).toHaveTextContent("0 результаты");
    expect(caption).not.toHaveTextContent("results");
  });

  it("keeps the English count on the English interface", () => {
    renderBrowser("en");
    const caption = screen.getByText("Custom").parentElement;
    expect(caption).toHaveTextContent("0 results");
  });
});
