import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "@api/prisma/prisma.service";
import { acquirePostgresTransactionLock } from "@api/prisma/postgres-advisory-lock";
import type {
  CreateFinanceAccountDto,
  CreateFinanceCategoryDto,
  CreateFinanceReminderDto,
  UpdateFinanceCategoryDto,
  UpdateFinanceAccountDto,
  UpdateFinanceSettingsDto,
  UpsertFinanceLimitDto,
} from "@consumer-finance/api/http/finance.dto";
import { financeChatLocale } from "@consumer-finance/api/i18n/finance-chat-i18n";
import { CurrencyConversionService } from "@api/common/currency-conversion.service";
import { FinanceLimitService } from "@consumer-finance/api/planning/finance-limit.service";
import {
  financeAccountEmoji,
  financeCategoryEmoji,
  financeIconPresentation,
} from "@consumer-finance/api/catalog/finance-entity-emoji";
import { exportFinanceData } from "@consumer-finance/api/catalog/finance-portability";
import { financeAccountAllocationLockKey } from "@consumer-finance/api/assets/finance-asset-locks";
import { lockFinancePreferencesAgainstImport, lockFinanceWriterAgainstImport } from "@consumer-finance/api/portability/finance-portability-settlements";
import {
  archiveFinanceAccount,
  assertFinanceCategoryArchivable,
} from "@consumer-finance/api/catalog/finance-obligation-archive-guards";

async function lockProfileCategoryPreferences(tx: Prisma.TransactionClient, profileId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM "FinanceProfile" WHERE id = ${profileId} FOR UPDATE`);
}

function categoryView<
  T extends { emoji: string | null; name: string; key: string | null },
>(row: T) {
  const { emoji, ...category } = row;
  return {
    ...category,
    iconPresentation: financeIconPresentation(
      emoji,
      financeCategoryEmoji(row.name, row.key),
    ),
  };
}

@Injectable()
export class FinanceCoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversion?: CurrencyConversionService,
  ) {}

  async profile(id: string) {
    const profile = await this.prisma.financeProfile.findUnique({
      where: { id },
      select: {
        id: true,
        defaultCurrency: true,
        classifyExpenses: true,
        splitExpenses: true,
        defaultExpenseCategoryId: true,
        defaultIncomeCategoryId: true,
        timezone: true,
        locale: true,
        onboardingCompletedAt: true,
        displayName: true,
        avatarMimeType: true,
        botIntegrationId: true,
        updatedAt: true,
        telegramUser: {
          select: {
            languageCode: true,
            username: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });
    if (!profile) return null;
    const localeOverride =
      profile.locale === "uk" ||
      profile.locale === "ru" ||
      profile.locale === "en"
        ? profile.locale
        : null;
    const telegramDisplayName =
      [profile.telegramUser.firstName, profile.telegramUser.lastName]
        .filter(Boolean)
        .join(" ") ||
      (profile.telegramUser.username
        ? `@${profile.telegramUser.username}`
        : "Telegram user");
    const displayName = profile.displayName?.trim() || telegramDisplayName;
    return {
      id: profile.id,
      displayNameOverride: profile.displayName,
      avatarUrl: profile.avatarMimeType
        ? `/finance-bots/${profile.botIntegrationId}/avatar?v=${encodeURIComponent(profile.updatedAt.toISOString())}`
        : null,
      defaultCurrency: profile.defaultCurrency,
      classifyExpenses: profile.classifyExpenses,
      splitExpenses: profile.splitExpenses,
      defaultExpenseCategoryId: profile.defaultExpenseCategoryId,
      defaultIncomeCategoryId: profile.defaultIncomeCategoryId,
      timezone: profile.timezone,
      locale: financeChatLocale(
        localeOverride,
        profile.telegramUser.languageCode,
      ),
      localeOverride,
      onboardingCompletedAt: profile.onboardingCompletedAt,
      telegramUser: {
        displayName,
        username: profile.telegramUser.username,
        avatarUrl: profile.telegramUser.username
          ? `https://t.me/i/userpic/320/${encodeURIComponent(profile.telegramUser.username)}.jpg`
          : null,
      },
    };
  }
  notificationTarget(profileId: string) {
    return this.prisma.financeProfile.findUnique({
      where: { id: profileId },
      select: {
        botIntegrationId: true,
        botIntegration: { select: { workspaceId: true } },
        telegramUser: {
          select: {
            id: true,
            telegramChatId: true,
            runtimeInstanceId: true,
            languageCode: true,
          },
        },
      },
    });
  }
  async categories(profileId: string) {
    const categories = await this.prisma.financeCategory.findMany({
      where: { profileId },
      select: {
        id: true,
        parentId: true,
        name: true,
        emoji: true,
        key: true,
        type: true,
        necessity: true,
        archivedAt: true,
      },
      orderBy: [{ archivedAt: "asc" }, { type: "asc" }, { name: "asc" }],
    });
    return categories.map(categoryView);
  }
  async limits(profileId: string, categoryId?: string) {
    return new FinanceLimitService(this.prisma, this.conversion).list(
      profileId,
      categoryId,
    );
  }
  reminders(profileId: string) {
    return this.prisma.financeReminder.findMany({
      where: { profileId },
      orderBy: { nextOccurrenceAt: "asc" },
    });
  }
  async updateSettings(profileId: string, dto: UpdateFinanceSettingsDto) {
    try {
      Intl.DateTimeFormat("en", { timeZone: dto.timezone }).format();
    } catch {
      throw new BadRequestException("Unknown timezone");
    }
    await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      await lockProfileCategoryPreferences(tx, profileId);
      const defaultCategoryIds = [
        ...(Object.prototype.hasOwnProperty.call(
          dto,
          "defaultExpenseCategoryId",
        ) && dto.defaultExpenseCategoryId
          ? [{ id: dto.defaultExpenseCategoryId, type: "EXPENSE" as const }]
          : []),
        ...(Object.prototype.hasOwnProperty.call(
          dto,
          "defaultIncomeCategoryId",
        ) && dto.defaultIncomeCategoryId
          ? [{ id: dto.defaultIncomeCategoryId, type: "INCOME" as const }]
          : []),
      ];
      if (defaultCategoryIds.length) {
        const validCategories = await tx.financeCategory.findMany({
          where: {
            profileId,
            archivedAt: null,
            OR: defaultCategoryIds.map(({ id, type }) => ({ id, type })),
          },
          select: { id: true, type: true },
        });
        const validIds = new Set(
          validCategories.map(({ id, type }) => `${type}:${id}`),
        );
        if (
          defaultCategoryIds.some(
            ({ id, type }) => !validIds.has(`${type}:${id}`),
          )
        ) {
          throw new BadRequestException(
            "Default category must be active and match its transaction type",
          );
        }
      }
      await tx.financeProfile.update({
        where: { id: profileId },
        data: {
          defaultCurrency: dto.defaultCurrency.toUpperCase(),
          timezone: dto.timezone,
          ...(Object.prototype.hasOwnProperty.call(dto, "locale")
            ? { locale: dto.locale ?? null }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(dto, "displayName")
            ? { displayName: dto.displayName?.trim() || null }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(dto, "classifyExpenses")
            ? { classifyExpenses: dto.classifyExpenses }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(dto, "splitExpenses")
            ? { splitExpenses: dto.splitExpenses }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(
            dto,
            "defaultExpenseCategoryId",
          )
            ? { defaultExpenseCategoryId: dto.defaultExpenseCategoryId || null }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(dto, "defaultIncomeCategoryId")
            ? { defaultIncomeCategoryId: dto.defaultIncomeCategoryId || null }
            : {}),
          onboardingCompletedAt: new Date(),
        },
      });
    });
    return this.profile(profileId);
  }

  async updateAvatar(profileId: string, file?: Express.Multer.File) {
    if (!file?.buffer?.length)
      throw new BadRequestException("Avatar image is required");
    if (file.buffer.length > 2 * 1024 * 1024)
      throw new BadRequestException("Avatar image exceeds the 2 MB limit");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype))
      throw new BadRequestException("Avatar must be a JPEG, PNG or WebP image");
    await this.prisma.financeProfile.update({
      where: { id: profileId },
      data: {
        avatarImage: new Uint8Array(file.buffer),
        avatarMimeType: file.mimetype,
      },
    });
    return this.profile(profileId);
  }

  async clearAvatar(profileId: string) {
    await this.prisma.financeProfile.update({
      where: { id: profileId },
      data: { avatarImage: null, avatarMimeType: null },
    });
    return this.profile(profileId);
  }

  async avatar(profileId: string) {
    const avatar = await this.prisma.financeProfile.findUnique({
      where: { id: profileId },
      select: { avatarImage: true, avatarMimeType: true },
    });
    if (!avatar?.avatarImage || !avatar.avatarMimeType)
      throw new NotFoundException("Finance profile avatar not found");
    return {
      bytes: Buffer.from(avatar.avatarImage),
      mimeType: avatar.avatarMimeType,
    };
  }

  async createAccount(
    profileId: string,
    dto: CreateFinanceAccountDto,
    id?: string,
  ) {
    const opening = new Prisma.Decimal(dto.openingBalance || 0);
    if (!opening.isFinite())
      throw new BadRequestException("Opening balance is invalid");
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      const profile = await tx.financeProfile.findUnique({
        where: { id: profileId },
        select: { defaultCurrency: true },
      });
      if (!profile) throw new NotFoundException("Finance profile not found");
      return tx.financeAccount
        .create({
          data: {
            ...(id ? { id } : {}),
            profileId,
            name: dto.name.trim(),
            emoji: dto.emoji || null,
            type: dto.type,
            currency: (dto.currency || profile.defaultCurrency).toUpperCase(),
            openingBalance: opening,
          },
          select: {
            id: true,
            name: true,
            emoji: true,
            type: true,
            currency: true,
            openingBalance: true,
            archivedAt: true,
          },
        })
        .then((account) => {
          const { emoji, ...rest } = account;
          return {
            ...rest,
            iconPresentation: financeIconPresentation(
              emoji,
              financeAccountEmoji(account.type),
            ),
          };
        });
    });
  }
  async updateAccount(
    profileId: string,
    id: string,
    dto: UpdateFinanceAccountDto,
  ) {
    const currency = dto.currency?.toUpperCase();
    const apply = async (tx: Prisma.TransactionClient) => {
      const row = await tx.financeAccount.findFirst({ where: { id, profileId } });
      if (!row) throw new NotFoundException("Finance account not found");
      if (currency && currency !== row.currency) {
        const [transactions, outgoingTransfers, incomingTransfers, debts] =
          await Promise.all([
            tx.financeTransaction.count({ where: { profileId, accountId: id } }),
            tx.financeTransfer.count({ where: { profileId, fromAccountId: id } }),
            tx.financeTransfer.count({ where: { profileId, toAccountId: id } }),
            tx.financeDebt.count({ where: { profileId, accountId: id } }),
          ]);
        if (transactions || outgoingTransfers || incomingTransfers || debts)
          throw new ConflictException(
            "Account currency cannot change after transactions, transfers or debts exist",
          );
      }
      return tx.financeAccount.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.type ? { type: dto.type } : {}),
          ...(currency ? { currency } : {}),
          ...(Object.prototype.hasOwnProperty.call(dto, "emoji")
            ? { emoji: dto.emoji || null }
            : {}),
        },
        select: { id: true },
      });
    };
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      // Share the account lock with settlements when changing its currency.
      if (currency)
        await acquirePostgresTransactionLock(
          tx, financeAccountAllocationLockKey(profileId, id),
        );
      return apply(tx);
    });
  }
  async archiveAccount(profileId: string, id: string) {
    const account = await archiveFinanceAccount(this.prisma, profileId, id);
    if (!account) throw new NotFoundException("Finance account not found");
    return account;
  }

  async restoreAccount(profileId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      const account = await tx.financeAccount.findFirst({
        where: { id, profileId, archivedAt: { not: null } },
        select: { id: true },
      });
      if (!account) throw new NotFoundException("Finance account not found");
      return tx.financeAccount.update({
        where: { id: account.id },
        data: { archivedAt: null },
        select: { id: true },
      });
    });
  }

  async createCategory(
    profileId: string,
    dto: CreateFinanceCategoryDto,
    id?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      if (dto.parentId) {
        const parent = await tx.financeCategory.findFirst({
          where: {
            id: dto.parentId,
            profileId,
            type: dto.type,
            archivedAt: null,
          },
        });
        if (!parent) throw new NotFoundException("Parent category not found");
      }
      return tx.financeCategory
        .create({
          data: {
            ...(id ? { id } : {}),
            profileId,
            name: dto.name.trim(),
            emoji: dto.emoji || null,
            type: dto.type,
            parentId: dto.parentId || null,
            key: null,
            necessity: dto.necessity ?? "UNSPECIFIED",
          },
          select: {
            id: true,
            parentId: true,
            name: true,
            emoji: true,
            key: true,
            type: true,
            necessity: true,
            archivedAt: true,
          },
        })
        .then(categoryView);
    });
  }
  async updateCategory(
    profileId: string,
    id: string,
    dto: UpdateFinanceCategoryDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      await lockProfileCategoryPreferences(tx, profileId);
      const existing = await tx.financeCategory.findFirst({
        where: { id, profileId },
        select: { id: true, parentId: true, name: true, key: true, type: true },
      });
      if (!existing) throw new NotFoundException("Finance category not found");
      if (dto.parentId === id)
        throw new BadRequestException("Category cannot be its own parent");
      if (dto.type !== existing.type) {
        const [transactions, limits, children, mappings] = await Promise.all([
          tx.financeTransaction.count({
            where: { profileId, categoryId: id },
          }),
          tx.financeSpendingLimit.count({
            where: { profileId, categoryId: id },
          }),
          tx.financeCategory.count({
            where: { profileId, parentId: id },
          }),
          tx.financeMerchantMapping.count({
            where: { profileId, categoryId: id },
          }),
        ]);
        if (transactions || limits || children || mappings)
          throw new ConflictException(
            "Category type cannot change while it is referenced",
          );
      }
      // ValidationPipe(transform) instantiates the DTO, so omitted fields exist
      // as own `undefined` properties: only `undefined` means "leave unchanged".
      const parentId =
        dto.parentId !== undefined ? dto.parentId : existing.parentId;
      if (parentId) {
        const categories = await tx.financeCategory.findMany({
          where: { profileId },
          select: { id: true, parentId: true, type: true, archivedAt: true },
        });
        const byId = new Map(
          categories.map((category) => [category.id, category]),
        );
        const parent = byId.get(parentId);
        if (!parent || parent.archivedAt || parent.type !== dto.type)
          throw new NotFoundException("Parent category not found");
        let ancestorId = parent.parentId;
        const visited = new Set<string>();
        while (ancestorId) {
          if (ancestorId === id || visited.has(ancestorId))
            throw new BadRequestException(
              "Category hierarchy cannot contain a cycle",
            );
          visited.add(ancestorId);
          ancestorId = byId.get(ancestorId)?.parentId || null;
        }
      }
      const categoryUpdate = {
        where: { id },
        data: {
          name: dto.name.trim(),
          type: dto.type,
          ...(dto.emoji !== undefined ? { emoji: dto.emoji || null } : {}),
          ...(existing.key && dto.name.trim() !== existing.name
            ? { key: null }
            : {}),
          ...(dto.parentId !== undefined
            ? { parentId: dto.parentId ?? null }
            : {}),
          ...(dto.necessity ? { necessity: dto.necessity } : {}),
        },
        select: {
          id: true,
          parentId: true,
          name: true,
          emoji: true,
          key: true,
          type: true,
          necessity: true,
          archivedAt: true,
        },
      } as const;
      const updated = await tx.financeCategory.update(categoryUpdate);
      if (dto.necessity && dto.necessity !== "UNSPECIFIED")
        await tx.financeTransaction.updateMany({
          where: {
            profileId,
            categoryId: id,
            type: "EXPENSE",
            purpose: "ORDINARY",
            deletedAt: null,
          },
          data: { necessity: dto.necessity },
        });
      if (dto.type !== existing.type) {
        await tx.financeProfile.updateMany({
          where: {
            id: profileId,
            ...(existing.type === "EXPENSE"
              ? { defaultExpenseCategoryId: id }
              : { defaultIncomeCategoryId: id }),
          },
          data: {
            ...(existing.type === "EXPENSE"
              ? { defaultExpenseCategoryId: null }
              : {}),
            ...(existing.type === "INCOME"
              ? { defaultIncomeCategoryId: null }
              : {}),
          },
        });
      }
      return categoryView(updated);
    });
  }
  async archiveCategory(profileId: string, id: string) {
    const archived = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      await lockProfileCategoryPreferences(tx, profileId);
      const category = await tx.financeCategory.findFirst({
        where: { id, profileId, archivedAt: null },
        select: { id: true, type: true },
      });
      if (!category) throw new NotFoundException("Finance category not found");
      await assertFinanceCategoryArchivable(tx, profileId, category.id);
      // An archived category is no longer a valid parent. Its direct children
      // remain usable as independent categories instead of retaining a broken link.
      await tx.financeCategory.updateMany({
        where: { profileId, parentId: category.id },
        data: { parentId: null },
      });
      await tx.financeProfile.updateMany({
        where: {
          id: profileId,
          OR: [
            { defaultExpenseCategoryId: category.id },
            { defaultIncomeCategoryId: category.id },
          ],
        },
        data: {
          ...(category.type === "EXPENSE"
            ? { defaultExpenseCategoryId: null }
            : {}),
          ...(category.type === "INCOME"
            ? { defaultIncomeCategoryId: null }
            : {}),
        },
      });
      return tx.financeCategory.update({
        where: { id: category.id },
        data: { archivedAt: new Date() },
        select: {
          id: true,
          parentId: true,
          name: true,
          emoji: true,
          key: true,
          type: true,
          necessity: true,
          archivedAt: true,
        },
      });
    });
    return categoryView(archived);
  }

  async restoreCategory(profileId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      const category = await tx.financeCategory.findFirst({
        where: { id, profileId, archivedAt: { not: null } },
        select: { id: true },
      });
      if (!category) throw new NotFoundException("Finance category not found");
      return tx.financeCategory
        .update({
          where: { id: category.id },
          data: { archivedAt: null },
          select: {
            id: true,
            parentId: true,
            name: true,
            emoji: true,
            key: true,
            type: true,
            necessity: true,
            archivedAt: true,
          },
        })
        .then(categoryView);
    });
  }

  async upsertLimit(profileId: string, dto: UpsertFinanceLimitDto) {
    const amount = new Prisma.Decimal(dto.amount);
    if (!amount.isFinite() || amount.lte(0))
      throw new BadRequestException("Limit amount must be positive");
    const categoryId = await this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      const category = await tx.financeCategory.findFirst({
        where: {
          id: dto.categoryId,
          profileId,
          type: "EXPENSE",
          archivedAt: null,
        },
        select: { id: true },
      });
      if (!category) throw new NotFoundException("Expense category not found");
      await tx.financeSpendingLimit.upsert({
        where: {
          profileId_categoryId_period: {
            profileId,
            categoryId: category.id,
            period: "MONTH",
          },
        },
        update: { amount, currency: dto.currency.toUpperCase() },
        create: {
          profileId,
          categoryId: category.id,
          amount,
          currency: dto.currency.toUpperCase(),
        },
        select: { id: true },
      });
      return category.id;
    });
    const [limit] = await this.limits(profileId, categoryId);
    if (!limit) throw new NotFoundException("Finance limit not found");
    return limit;
  }

  deleteLimit(profileId: string, id: string) {
    return new FinanceLimitService(this.prisma, this.conversion).delete(
      profileId,
      id,
    );
  }

  async createReminder(profileId: string, dto: CreateFinanceReminderDto) {
    const profile = await this.prisma.financeProfile.findUnique({
      where: { id: profileId },
      select: { timezone: true },
    });
    if (!profile) throw new NotFoundException("Finance profile not found");
    const nextOccurrenceAt = this.nextMonthly(dto.dayOfMonth, profile.timezone);
    return this.prisma.$transaction(async (tx) => {
      await lockFinancePreferencesAgainstImport(tx, profileId);
      return tx.financeReminder.create({
        data: {
          profileId,
          name: dto.name.trim(),
          amount: new Prisma.Decimal(dto.amount),
          currency: dto.currency.toUpperCase(),
          dayOfMonth: dto.dayOfMonth,
          reminderOffsetMinutes: dto.reminderOffsetMinutes,
          nextOccurrenceAt,
        },
      });
    });
  }

  async export(profileId: string) {
    return exportFinanceData(this.prisma, profileId);
  }
  async deleteData(profileId: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockFinanceWriterAgainstImport(tx, profileId);
      // Remove obligation rows first so their RESTRICT links to generated
      // transactions cannot interfere with the profile's remaining cascades.
      await tx.financeDebtSettlementReceipt.deleteMany({ where: { profileId } });
      await tx.financeDebtGrowth.deleteMany({ where: { profileId } });
      await tx.financeDebt.deleteMany({ where: { profileId } });
      await tx.financeRecurringPayment.deleteMany({ where: { profileId } });
      await tx.financeSavingsMovement.deleteMany({ where: { profileId } });
      await tx.financeSavingsGoal.deleteMany({ where: { profileId } });
      await tx.financeInvestmentValuation.updateMany({
        where: { profileId },
        data: { correctsValuationId: null },
      });
      await tx.financeInvestmentValuation.deleteMany({ where: { profileId } });
      await tx.financeInvestmentCashFlow.deleteMany({ where: { profileId } });
      await tx.financeInvestment.deleteMany({ where: { profileId } });
      await tx.financeProfile.delete({ where: { id: profileId } });
    });
    return { deleted: true };
  }

  private nextMonthly(day: number, timezone: string) {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const value = Object.fromEntries(
      parts.map((part) => [part.type, part.value]),
    );
    let year = Number(value.year);
    let month = Number(value.month);
    if (Number(value.day) >= day) {
      month += 1;
      if (month === 13) {
        month = 1;
        year += 1;
      }
    }
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1, Math.min(day, lastDay), 9));
  }
}
