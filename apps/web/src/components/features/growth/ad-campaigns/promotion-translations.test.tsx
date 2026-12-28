import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useUiText } from "@/i18n/ui-text";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { adsSectionHeader } from "./ads-section-header";
import { PromotionTypeBadge } from "./cross-promotion-create-steps";
import { crossPromotionModalTitle } from "./cross-promotion-modal-title";
import { CrossPromotionPlanStatusTabs } from "./cross-promotion-plan-status-tabs";
import { formatInvalidCrossPromotionFields } from "./cross-promotion-submit-validation";
import { PromoPicker } from "./promo-picker";

const emptyPost = { fields: ["Post text", "Outbound post"] };

function Copy() {
  const tx = useUiText();
  const header = adsSectionHeader("promo");
  return <>
    <h1>{tx(header.title)}</h1>
    <button type="button">{tx(header.actionLabel)}</button>
    <h2>{tx(crossPromotionModalTitle("create", "DIRECT_MUTUAL"))}</h2>
    <h2>{tx(crossPromotionModalTitle("create", "OWN_CHANNELS"))}</h2>
    <p>{formatInvalidCrossPromotionFields(emptyPost.fields, tx)}</p>
  </>;
}

describe("promotion copy", () => {
  it.each([
    ["ru", "Промо-креативы", "Создать промо", "Моя сторона → Текст поста, Сторона партнёра → Исходящий пост", "Статус продвижения", "Залив", ["Новое ВП", "Новое продвижение своего канала"]],
    ["en", "Promo creatives", "Create promo", "My side → Post text, Partner side → Outbound post", "Promotion status", "Залив", ["New Direct VP", "New own-channel promo"]],
  ] as const)("follows the interface language (%s)", (locale, title, action, fields, status, promo, windows) => {
    renderWithProviders(<I18nProvider initialLocale={locale}>
      <Copy />
      <PromotionTypeBadge kind="DIRECT_MUTUAL" />
      <CrossPromotionPlanStatusTabs plans={[]} value="DRAFT" onChange={() => {}} />
      <PromoPicker promos={[{ id: "p1", title: promo, text: "" } as never]} placeholder={title} value="p1" onChange={() => {}} />
    </I18nProvider>);
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText(locale === "ru" ? "ВП" : "VP")).toBeInTheDocument();
    for (const name of windows) expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: action })).toBeInTheDocument();
    expect(screen.getByText(fields)).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: status })).toBeInTheDocument();
    // A name the user gave stays as it is.
    expect(screen.getAllByText(promo).length).toBeGreaterThan(0);
  });
});
