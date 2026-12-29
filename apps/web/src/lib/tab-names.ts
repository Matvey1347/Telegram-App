import { normalizeUiLocale } from "@/lib/ui-i18n";

/** Browser tab names by their English name: [Ukrainian, Russian]. A name missing here stays as is. */
const TAB_NAMES: Record<string, readonly [uk: string, ru: string]> = {
  Dashboard: ["Огляд", "Обзор"],
  Analytics: ["Аналітика", "Аналитика"],
  Finance: ["Фінанси", "Финансы"],
  Accounts: ["Акаунти", "Аккаунты"],
  "Money accounts": ["Рахунки", "Счета"],
  Transactions: ["Транзакції", "Транзакции"],
  Categories: ["Категорії", "Категории"],
  Transfers: ["Перекази", "Переводы"],
  Networks: ["Мережі", "Сети"],
  People: ["Люди", "Люди"],
  Bot: ["Бот", "Бот"],
  Catalog: ["Каталог", "Каталог"],
  Channels: ["Канали", "Каналы"],
  "Publication calendar": ["Календар публікацій", "Календарь публикаций"],
  Groups: ["Групи", "Группы"],
  Calendar: ["Календар", "Календарь"],
  Posts: ["Публікації", "Публикации"],
  Ads: ["Реклама", "Реклама"],
  Campaign: ["Кампанія", "Кампания"],
  "Ad Sales Pricing": ["Ціни на рекламу", "Цены на рекламу"],
  "Ad Sales Analytics": ["Аналітика продажу реклами", "Аналитика продажи рекламы"],
  "Ad Sales Settings": ["Налаштування продажу реклами", "Настройки продажи рекламы"],
  "Ad Sales Clients": ["Клієнти реклами", "Клиенты рекламы"],
  "Ad Sales": ["Продаж реклами", "Продажа рекламы"],
  Notifications: ["Сповіщення", "Уведомления"],
  Settings: ["Налаштування", "Настройки"],
  Members: ["Учасники", "Участники"],
  Profile: ["Профіль", "Профиль"],
  "Sign in": ["Вхід", "Вход"],
  Register: ["Реєстрація", "Регистрация"],
  Sources: ["Джерела", "Источники"],
  Bots: ["Боти", "Боты"],
  Network: ["Мережа", "Сеть"],
  Promos: ["Промо", "Промо"],
};

/** `key` tells apart two sections with one English name. */
export function tabName(english: string, locale?: string | null, key = english) {
  const language = normalizeUiLocale(locale);
  if (language === "en") return english;
  return TAB_NAMES[key]?.[language === "uk" ? 0 : 1] ?? english;
}
