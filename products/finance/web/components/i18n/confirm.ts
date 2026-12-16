import { financeCoreCopy, type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
const copy = {
  en: {
    confirmAction: "Confirm action",
    confirmInstruction: "Type the name below to confirm.",
    confirming: "Confirming…",
    confirmDone: "Done.",
    confirmError: "Could not complete this action. Try again.",
  },
  uk: {
    confirmAction: "Підтвердження дії",
    confirmInstruction: "Введіть назву нижче для підтвердження.",
    confirming: "Підтверджуємо…",
    confirmDone: "Готово.",
    confirmError: "Не вдалося виконати дію. Спробуйте ще раз.",
  },
  ru: {
    confirmAction: "Подтверждение действия",
    confirmInstruction: "Введите название ниже для подтверждения.",
    confirming: "Подтверждаем…",
    confirmDone: "Готово.",
    confirmError: "Не удалось выполнить действие. Попробуйте ещё раз.",
  },
} as const;
export const financeConfirmCopy = (locale: FinanceLocale) => ({
  ...financeCoreCopy(locale),
  ...copy[locale],
});
