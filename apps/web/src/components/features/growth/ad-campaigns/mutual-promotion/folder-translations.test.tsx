import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { MutualPromotionFolderDetails } from "./mutual-promotion-folder-details";
import { MutualPromotionParticipantRoleBadge } from "./mutual-promotion-participant-role-badge";
import type { FolderDraft } from "./mutual-promotion-form-types";

const draft = { title: "Осень", startsDate: "", startsTime: "", endsDate: "", endsTime: "", notes: "", participants: [] } as unknown as FolderDraft;

describe("promotion folder copy", () => {
  it.each([
    ["ru", "Название папки", "Конец и удаление постов", "Начало", "💳 Платит"],
    ["en", "Folder title", "Ends and removes posts", "Starts", "💳 Paid"],
  ] as const)("follows the interface language (%s)", (locale, ...texts) => {
    renderWithProviders(<I18nProvider initialLocale={locale}>
      <MutualPromotionFolderDetails draft={draft} titlePreview="Осень" editing={false} allPaid={false} onChange={() => {}} />
      <MutualPromotionParticipantRoleBadge role="PAID" />
    </I18nProvider>);
    for (const text of texts) expect(screen.getByText(text, { exact: false })).toBeInTheDocument();
  });
});
