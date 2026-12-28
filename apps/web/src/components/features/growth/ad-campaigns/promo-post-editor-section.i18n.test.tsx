import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { PromoPostEditorSection } from "./promo-post-editor-section";

vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }),
}));

describe("promo post language", () => {
  it("loads Russian labels even when the page did not preload the promo catalog", async () => {
    render(<I18nProvider initialLocale="ru">
      <PromoPostEditorSection expanded={false} hasContent={false} connected={false}
        connectionLoading={false} importStatus="idle" sendStatus="idle" dots={0}
        onImport={vi.fn()} onSend={vi.fn()} onToggleEditor={vi.fn()}>{null}</PromoPostEditorSection>
    </I18nProvider>);
    expect(await screen.findByRole("heading", { name: "Пост промо" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Импортировать из бота" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Редактировать вручную" })).toBeVisible();
    expect(screen.getByText(/Подключите системного бота/)).toBeVisible();
  });
});
