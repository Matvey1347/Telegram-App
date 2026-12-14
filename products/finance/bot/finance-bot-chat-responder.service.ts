import { Injectable } from "@nestjs/common";
import { TelegramBotInteractiveReplyService } from "@api/telegram/shared/bot/telegram-bot-interactive-reply.service";
import type { TelegramBotApplicationContext } from "@api/domains/telegram/telegram-bots/core/telegram-bot-update.types";
import { FinanceHistoryQueryDto } from "@consumer-finance/api/http/finance.dto";
import { FinanceLedgerService } from "@consumer-finance/api/ledger/finance-ledger.service";
import { FinanceCoreService } from "@consumer-finance/api/catalog/finance-core.service";
import {
  financeCategoryLabel,
  t,
  type FinanceChatLocale,
} from "@consumer-finance/api/i18n/finance-chat-i18n";
import { financeCategoryEmoji } from "@consumer-finance/api/catalog/finance-entity-emoji";
import {
  financeChatMenuButton,
  financeMainMenu,
  financeMiniAppUrl,
} from "@consumer-finance/api/telegram-presentation/finance-telegram-menu";
import { TelegramBotApiClient } from "@api/telegram/shared/bot/telegram-bot-api.client";
import {
  TELEGRAM_BOT_ACTION_TEXT,
  telegramBotActionRow,
  telegramBotEditButtonText,
} from "@api/telegram/shared/bot/telegram-bot-action-buttons";
import { emojiMark, renderEmojiText } from "./finance-bot-emoji-text";
export { financeCategoryEmoji } from "@consumer-finance/api/catalog/finance-entity-emoji";

function rowsOfTwo<T>(items: T[]) {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += 2)
    rows.push(items.slice(index, index + 2));
  return rows;
}

function unicodeEmoji(
  icon: { type: string; value?: string } | null | undefined,
  fallback: string,
) {
  return icon?.type === "unicode" ? icon.value || fallback : fallback;
}

@Injectable()
export class FinanceBotChatResponderService {
  constructor(
    private readonly interactive: TelegramBotInteractiveReplyService,
    private readonly ledger: FinanceLedgerService,
    private readonly core: FinanceCoreService,
    private readonly botApi: TelegramBotApiClient,
  ) {}

  proposalButtons(token: string) {
    return [
      telegramBotActionRow({
        cancel: `fin:cancel:${token}`,
        confirm: `fin:save:${token}`,
      }),
    ];
  }

  batchPreview(
    items: Array<{
      payload: {
        type: "INCOME" | "EXPENSE";
        amount: string;
        currency: string;
        description: string | null;
      };
      accountName: string;
      categoryName: string | null;
    }>,
    locale: FinanceChatLocale = "en",
  ) {
    return items
      .map((item, index) =>
        t(locale, "batchItem", {
          index: index + 1,
          type: `${item.payload.type === "EXPENSE" ? "💸" : "💰"} ${t(locale, item.payload.type === "EXPENSE" ? "expense" : "incomeLabel")}`,
          amount: item.payload.amount,
          currency: item.payload.currency,
          category: `${financeCategoryEmoji(item.categoryName)} ${item.categoryName || t(locale, "other")}`,
          account: item.accountName,
          description: item.payload.description || t(locale, "notProvided"),
        }),
      )
      .join("\n\n");
  }

  async sendSafe(
    context: TelegramBotApplicationContext,
    userId: string,
    chatId: string,
    text: string,
    idempotencyKey: string,
  ) {
    void idempotencyKey;
    await this.interactive.send(context.token, chatId, { text });
  }

  async sendMainMenu(
    context: TelegramBotApplicationContext,
    userId: string,
    chatId: string,
    locale: FinanceChatLocale = "en",
  ) {
    const [message] = await Promise.allSettled([
      this.interactive.send(context.token, chatId, {
        text: t(locale, "welcome"),
        replyKeyboard: financeMainMenu(context.bot.id, locale),
      }),
      this.botApi.setChatMenuButton(
        context.token,
        financeChatMenuButton(context.bot.id, locale),
        chatId,
      ),
    ]);
    if (message.status === "rejected") throw message.reason;
  }

  async sendFinanceCta(
    context: TelegramBotApplicationContext,
    userId: string,
    chatId: string,
    idempotencyKey: string,
    locale: FinanceChatLocale = "en",
  ) {
    await this.interactive.send(context.token, chatId, {
      text: financeMiniAppUrl(context.bot.id)
        ? t(locale, "openFinance")
        : t(locale, "noMiniApp"),
      replyKeyboard: financeMainMenu(context.bot.id, locale),
    });
  }

  async sendRecentTransactions(
    context: TelegramBotApplicationContext,
    userId: string,
    profileId: string,
    chatId: string,
    locale: FinanceChatLocale = "en",
  ) {
    try {
      const history = await this.ledger.history(
        profileId,
        Object.assign(new FinanceHistoryQueryDto(), { limit: 5 }),
      );
      const text = history.items.length
        ? `${t(locale, "recentTitle")}\n\n${history.items.map((item) => `${item.type === "EXPENSE" ? "−" : "+"}${item.amount} ${item.currency} · ${item.category ? unicodeEmoji(item.category.iconPresentation, financeCategoryEmoji(item.category.name)) : financeCategoryEmoji(null)} ${item.category?.name || t(locale, "other")}\n${unicodeEmoji(item.account?.iconPresentation, "💰")} ${item.account?.name || t(locale, "unavailable")}${item.description ? ` · ${item.description}` : ""}`).join("\n\n")}`
        : t(locale, "noTransactions");
      await this.sendSafe(
        context,
        userId,
        chatId,
        text,
        `finance-recent:${context.updateLogId}`,
      );
    } catch {
      await this.sendSafe(
        context,
        userId,
        chatId,
        t(locale, "recentError"),
        `finance-recent-error:${context.updateLogId}`,
      );
    }
  }

  async sendAccounts(
    context: TelegramBotApplicationContext,
    userId: string,
    profile: { id: string; defaultCurrency: string; workspaceId: string },
    chatId: string,
    locale: FinanceChatLocale = "en",
  ) {
    try {
      const accounts = await this.ledger.accounts(
        profile.id,
        profile.defaultCurrency,
        profile.workspaceId,
      );
      const active = accounts.filter((account) => !account.archivedAt);
      const text = active.length
        ? `${t(locale, "accountsTitle")}\n\n${active
            .slice(0, 8)
            .map(
              (account) =>
                `${emojiMark(account.iconPresentation, "💰")} ${account.name}\n${account.balance} ${account.currency}`,
            )
            .join("\n\n")}`
        : t(locale, "noAccounts");
      await this.interactive.send(context.token, chatId, {
        ...renderEmojiText(text),
        inlineButtons: [
          [
            {
              text: t(locale, "addAccount"),
              callbackData: "fin:flow:start-account",
            },
          ],
          ...rowsOfTwo(
            active.slice(0, 8).map((account) => ({
              text: `${unicodeEmoji(account.iconPresentation, "💰")} ${account.name}`,
              callbackData: `fin:flow:edit-account:${account.id}`,
              ...(account.iconPresentation?.type === "unicode" &&
              account.iconPresentation.telegramCustomEmojiId
                ? {
                    iconCustomEmojiId:
                      account.iconPresentation.telegramCustomEmojiId,
                  }
                : {}),
            })),
          ),
          ...(financeMiniAppUrl(context.bot.id, undefined, "accounts")
            ? [
                [
                  {
                    text: t(locale, "manageInFinance"),
                    webAppUrl: financeMiniAppUrl(
                      context.bot.id,
                      undefined,
                      "accounts",
                    )!,
                  },
                ],
              ]
            : []),
        ],
        replyKeyboard: financeMainMenu(context.bot.id, locale),
      });
    } catch {
      await this.sendSafe(
        context,
        userId,
        chatId,
        t(locale, "accountsError"),
        `finance-accounts-error:${context.updateLogId}`,
      );
    }
  }

  async sendCategories(
    context: TelegramBotApplicationContext,
    userId: string,
    profileId: string,
    chatId: string,
    locale: FinanceChatLocale = "en",
  ) {
    try {
      const active = (await this.core.categories(profileId)).filter(
        (category) => !category.archivedAt,
      );
      const visible = active.slice(0, 20);
      const list = (type: "EXPENSE" | "INCOME") =>
        visible
          .filter((category) => category.type === type)
          .map(
            (category) =>
              `${emojiMark(category.iconPresentation, financeCategoryEmoji(category.name))} ${financeCategoryLabel(locale, category.key, category.name)}`,
          )
          .join(" · ");
      const text = active.length
        ? `${t(locale, "categoriesTitle")}\n\n${t(locale, "expenses")}\n${list("EXPENSE") || t(locale, "none")}\n\n${t(locale, "income")}\n${list("INCOME") || t(locale, "none")}`
        : t(locale, "noCategories");
      await this.interactive.send(context.token, chatId, {
        ...renderEmojiText(text),
        inlineButtons: [
          [
            {
              text: t(locale, "addCategory"),
              callbackData: "fin:flow:start-category",
            },
          ],
          ...active.slice(0, 8).map((category) => {
            const label = financeCategoryLabel(
              locale,
              category.key,
              category.name,
            );
            const customEmojiId =
              category.iconPresentation?.type === "unicode"
                ? category.iconPresentation.telegramCustomEmojiId
                : null;
            return [
              {
                text: telegramBotEditButtonText(
                  customEmojiId
                    ? label
                    : `${unicodeEmoji(category.iconPresentation, financeCategoryEmoji(category.name))} ${label}`,
                ),
                callbackData: `fin:flow:edit-category:${category.id}`,
                ...(customEmojiId
                  ? {
                      iconCustomEmojiId: customEmojiId,
                    }
                  : {}),
              },
              {
                text: TELEGRAM_BOT_ACTION_TEXT.delete,
                callbackData: `fin:flow:archive-category:${category.id}`,
              },
            ];
          }),
          ...(financeMiniAppUrl(context.bot.id, undefined, "categories")
            ? [
                [
                  {
                    text: t(locale, "manageInFinance"),
                    webAppUrl: financeMiniAppUrl(
                      context.bot.id,
                      undefined,
                      "categories",
                    )!,
                  },
                ],
              ]
            : []),
        ],
        replyKeyboard: financeMainMenu(context.bot.id, locale),
      });
    } catch {
      await this.sendSafe(
        context,
        userId,
        chatId,
        t(locale, "categoriesError"),
        `finance-categories-error:${context.updateLogId}`,
      );
    }
  }

  async sendTransfer(
    context: TelegramBotApplicationContext,
    userId: string,
    profileId: string,
    chatId: string,
    locale: FinanceChatLocale = "en",
    accountCount = 0,
  ) {
    const missing = Math.max(0, 2 - accountCount);
    const text = `${t(locale, "transfer")}\n\n${t(locale, "transferMissingAccounts", { count: missing })}`;
    const accountsUrl = financeMiniAppUrl(
      context.bot.id,
      undefined,
      "accounts",
    );
    await this.interactive.send(context.token, chatId, {
      text,
      inlineButtons: [
        [
          {
            text: t(locale, "addAccount"),
            callbackData: "fin:flow:start-account",
          },
        ],
        ...(accountsUrl
          ? [[{ text: t(locale, "manageAccounts"), webAppUrl: accountsUrl }]]
          : []),
      ],
      replyKeyboard: financeMainMenu(context.bot.id, locale),
    });
  }

  async sendSettings(
    context: TelegramBotApplicationContext,
    chatId: string,
    locale: FinanceChatLocale,
    defaultCurrency: string,
  ) {
    const settingsUrl = financeMiniAppUrl(
      context.bot.id,
      undefined,
      "settings",
    );
    const subscriptionUrl = financeMiniAppUrl(
      context.bot.id,
      undefined,
      "billing",
    );
    await this.interactive.send(context.token, chatId, {
      text: t(locale, "settingsSummary", { currency: defaultCurrency }),
      inlineButtons: [
        [
          {
            text: t(locale, "changeLanguage"),
            callbackData: "fin:flow:start-language",
          },
        ],
        ...(settingsUrl
          ? [
              [
                { text: t(locale, "fullSettings"), webAppUrl: settingsUrl },
                ...(subscriptionUrl
                  ? [
                      {
                        text: t(locale, "subscription"),
                        webAppUrl: subscriptionUrl,
                      },
                    ]
                  : []),
              ],
            ]
          : []),
      ],
      replyKeyboard: financeMainMenu(context.bot.id, locale),
    });
  }
}
