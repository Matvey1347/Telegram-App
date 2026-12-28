import type { CrossPromotionPlan } from "@telegram-system/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { expect, it, vi } from "vitest";
import commonEn from "@/i18n/locales/en/common";
import commonRu from "@/i18n/locales/ru/common";
import navigationEn from "@/i18n/locales/en/navigation";
import navigationRu from "@/i18n/locales/ru/navigation";
import { I18nProvider } from "@/providers/i18n-provider";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";

vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));

const post = { title: "", text: "Partner copy", imageUrls: [], buttonRows: [] };
const scheduledAt = "2026-12-20T12:00:00.000Z";
const draft: CrossPromotionPlan = {
  id: "saved-promotion",
  kind: "DIRECT_MUTUAL",
  title: "Saved mutual promotion",
  status: "DRAFT",
  publicationPost: {
    ...post,
    formDraft: {
      title: "Saved mutual promotion",
      publisherIds: [],
      post,
      date: "2026-12-20",
      time: "12:00",
    },
  },
  scheduledAt,
  createdAt: scheduledAt,
  updatedAt: scheduledAt,
  iconPresentation: null,
  activeJob: null,
  placementPostIds: [],
  publisherChannelIds: [],
  partnerChannelIds: [],
  targets: [],
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  targetResults: [],
  publisherResults: [],
  partnerResults: [],
} as unknown as CrossPromotionPlan;

/** What the API answers when it refuses a save: a status, a stable code and an English message. */
function refusal(status: number, code: string, message: string) {
  return new AxiosError(
    "Request failed with status code " + status,
    String(status),
    undefined,
    undefined,
    { status, data: { statusCode: status, code, message } } as AxiosResponse,
  );
}

const catalogs = {
  en: { common: commonEn, navigation: navigationEn },
  ru: { common: commonRu, navigation: navigationRu },
};

/** Saving the draft is refused; returns the text the modal shows for it. */
async function shownRefusal(locale: "en" | "ru", error: AxiosError, expected: string) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  render(
    <I18nProvider initialLocale={locale} preloadedCatalogs={catalogs[locale]}>
      <QueryClientProvider client={client}>
        <CrossPromotionPlanModal
          open
          kind="DIRECT_MUTUAL"
          initial={draft}
          mode="edit"
          channels={[]}
          networks={[]}
          loading={false}
          saving={false}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
          onSaveDraft={vi.fn().mockRejectedValue(error)}
        />
      </QueryClientProvider>
    </I18nProvider>,
  );
  await act(async () => {});
  fireEvent.click(await screen.findByRole("button", { name: locale === "ru" ? "Сохранить черновик" : "Save draft" }));
  // The refusal is shown once the rejected save settles; wait for the expected text itself.
  await waitFor(() => expect(document.body.textContent).toContain(expected));
  return document.body.textContent ?? "";
}

it("shows a VP refusal in Russian inside the modal in the Russian interface", async () => {
  const text = await shownRefusal(
    "ru",
    refusal(409, "CROSS_PROMOTION_PLAN_HELD", "The promotion is being changed right now, try again in a moment"),
    commonRu["telegramPosts.errors.crossPromotionPlanHeld"],
  );
  expect(text).toContain(commonRu["telegramPosts.errors.crossPromotionPlanHeld"]);
  expect(text).not.toContain("being changed right now");
  expect(text).not.toMatch(/telegramPosts\.|CROSS_PROMOTION_|Request failed/);
});

it("shows the unsent-slot refusal in Russian, not its English text or key", async () => {
  const text = await shownRefusal(
    "ru",
    refusal(400, "CROSS_PROMOTION_UNSENT_SLOT_CHANGE", "This post has not been published yet, so it can't be moved"),
    commonRu["telegramPosts.errors.crossPromotionUnsentSlotChange"],
  );
  expect(text).toContain(commonRu["telegramPosts.errors.crossPromotionUnsentSlotChange"]);
  expect(text).not.toContain("has not been published yet");
  expect(text).not.toMatch(/telegramPosts\.|CROSS_PROMOTION_/);
});

it("never shows the server's English text for a code the interface does not know in Russian", async () => {
  const text = await shownRefusal(
    "ru",
    refusal(400, "NEW_SERVER_CODE", "Some English server detail"),
    commonRu["telegram.posts.error.generic"],
  );
  expect(text).toContain(commonRu["telegram.posts.error.generic"]);
  expect(text).not.toContain("Some English server detail");
  expect(text).not.toMatch(/NEW_SERVER_CODE|Request failed/);
});

it("shows the plain English refusal in the English interface", async () => {
  const text = await shownRefusal(
    "en",
    refusal(409, "CROSS_PROMOTION_PLAN_HELD", "The promotion is being changed right now, try again in a moment"),
    commonEn["telegramPosts.errors.crossPromotionPlanHeld"],
  );
  expect(text).toContain(commonEn["telegramPosts.errors.crossPromotionPlanHeld"]);
  expect(text).not.toMatch(/telegramPosts\.|CROSS_PROMOTION_|Request failed/);
});
