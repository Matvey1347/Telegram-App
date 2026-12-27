import { I18nProvider } from "@/providers/i18n-provider";
import russianAds from "@/i18n/locales/ru/ad-sales/common";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PromoPostEditorSection } from "./promo-post-editor-section";

const appearance = vi.hoisted(() => ({ design: "classic" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: appearance.design, theme: "light" } }),
}));
afterEach(() => { appearance.design = "classic"; });

const baseProps = {
  expanded: false,
  hasContent: false,
  connected: true,
  connectionLoading: false,
  importStatus: "idle" as const,
  sendStatus: "idle" as const,
  dots: 1,
  onImport: vi.fn(),
  onSend: vi.fn(),
  onToggleEditor: vi.fn(),
};

describe("PromoPostEditorSection", () => {
  it("shows Russian post actions in a Russian workspace", () => {
    appearance.design = "v2";
    render(
      <I18nProvider initialLocale="ru" preloadedCatalogs={{ "ad-sales/common": russianAds }}>
        <PromoPostEditorSection {...baseProps} hasContent>
          <div>Post editor</div>
        </PromoPostEditorSection>
      </I18nProvider>,
    );

    expect(screen.getByRole("region", { name: "Пост промо" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Импортировать из бота" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Отправить себе в бот" })).toBeEnabled();
  });

  it("keeps the editor collapsed behind manual and bot actions", () => {
    const onImport = vi.fn();
    const onToggleEditor = vi.fn();
    const onSend = vi.fn();
    render(
      <PromoPostEditorSection
        {...baseProps}
        onImport={onImport}
        onToggleEditor={onToggleEditor}
        onSend={onSend}
        hasContent
      >
        <div>Post editor</div>
      </PromoPostEditorSection>,
    );

    expect(screen.getByRole("region", { name: "Promo post" })).toHaveClass(
      "p-3",
    );
    expect(screen.queryByText("Post editor")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Import from bot/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send to bot" }));
    fireEvent.click(screen.getByRole("button", { name: /Edit manually/ }));
    expect(onImport).toHaveBeenCalledOnce();
    expect(onSend).toHaveBeenCalledOnce();
    expect(onToggleEditor).toHaveBeenCalledOnce();
  });

  it("renders the same editor after it is expanded", () => {
    render(
      <PromoPostEditorSection {...baseProps} expanded hasContent>
        <div>Post editor</div>
      </PromoPostEditorSection>,
    );

    expect(screen.getByText("Post editor")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Send to bot" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Hide editor/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("keeps quick send stable while unavailable or sending", () => {
    const { rerender } = render(
      <PromoPostEditorSection
        {...baseProps}
        hasContent
        sendStatus="working"
      >
        <div>Post editor</div>
      </PromoPostEditorSection>,
    );

    expect(screen.getByRole("button", { name: /Sending/ })).toBeDisabled();

    rerender(
      <PromoPostEditorSection {...baseProps} connected={false} hasContent>
        <div>Post editor</div>
      </PromoPostEditorSection>,
    );
    expect(screen.getByRole("button", { name: "Send to bot" })).toBeDisabled();
  });

  it("handles an unavailable bot and a failed import", () => {
    const onImport = vi.fn();
    const { rerender } = render(
      <PromoPostEditorSection
        {...baseProps}
        connected={false}
        onImport={onImport}
      >
        <div>Post editor</div>
      </PromoPostEditorSection>,
    );

    expect(
      screen.getByRole("button", { name: /Import from bot/ }),
    ).toBeDisabled();
    expect(screen.getByText(/Connect the workspace system bot/)).toBeVisible();

    rerender(
      <PromoPostEditorSection
        {...baseProps}
        error="Could not start import."
        onImport={onImport}
      >
        <div>Post editor</div>
      </PromoPostEditorSection>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onImport).toHaveBeenCalledOnce();
  });
});
