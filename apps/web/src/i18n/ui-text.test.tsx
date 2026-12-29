import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { useUiLocale } from "./ui-text";

function Locale() {
  return <span>{useUiLocale()}</span>;
}

describe("useUiLocale", () => {
  it("names English explicitly, so dates never follow a Russian browser", () => {
    render(<I18nProvider initialLocale="en"><Locale /></I18nProvider>);
    expect(screen.getByText("en-US")).toBeInTheDocument();
  });

  it("is Russian, with its 24-hour clock, in the Russian interface", () => {
    render(<I18nProvider initialLocale="ru"><Locale /></I18nProvider>);
    expect(screen.getByText("ru-RU")).toBeInTheDocument();
  });
});
