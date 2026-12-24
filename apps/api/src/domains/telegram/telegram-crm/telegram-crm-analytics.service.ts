import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import type { CrmAnalyticsSummary } from '@telegram-system/shared';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueCurrentMoney } from '../../../common/value-dated-money';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { CRM_VISIBLE_TAG_WHERE } from './telegram-crm-system-tags.service';

@Injectable()
export class TelegramCrmAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  async analytics(userId: string, displayCurrency?: string): Promise<CrmAnalyticsSummary> {
    const access = await this.authorization.require(userId, 'adSales.crm.view');
    const ownership = await this.authorization.scope(
      userId,
      'adSales.crm.viewOwn',
      'adSales.crm.viewAny',
    );
    const ownedWhere =
      'assignedMemberId' in ownership
        ? { ownerMemberId: ownership.assignedMemberId }
        : {};
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: access.workspaceId },
      select: { primaryCurrency: true },
    });
    const contacts = await this.prisma.telegramAdvertiser.findMany({
      where: {
        workspaceId: access.workspaceId,
        archivedAt: null,
        ...ownedWhere,
      },
      select: {
        id: true,
        createdAt: true,
        tags: {
          where: { tag: CRM_VISIBLE_TAG_WHERE },
          select: { tagId: true },
          take: 1,
        },
      },
    });
    const taggedContacts = contacts.filter((contact) => contact.tags.length);
    const contactIds = taggedContacts.map((contact) => contact.id);
    // Payments are the source of truth here. Advertiser revenue aggregates are
    // maintained for CRM lists, but can lag behind payment corrections.
    const payments = contactIds.length
      ? await this.prisma.telegramAdSalePayment.findMany({
          where: {
            workspaceId: access.workspaceId,
            status: { not: TelegramAdSalePaymentStatus.VOIDED },
            sale: {
              status: { not: TelegramAdSaleStatus.CANCELLED },
              advertiserId: { in: contactIds },
            },
          },
          select: {
            amountInPrimaryCurrency: true,
            paidAt: true,
            telegramAdSaleId: true,
            sale: { select: { advertiserId: true } },
          },
        })
      : [];
    const firstPaymentByContact = new Map<string, Date>();
    const paidSaleIds = new Set<string>();
    const revenue = payments.reduce((sum, payment) => {
      const contactId = payment.sale.advertiserId;
      if (contactId) {
        const firstPayment = firstPaymentByContact.get(contactId);
        if (!firstPayment || payment.paidAt < firstPayment) {
          firstPaymentByContact.set(contactId, payment.paidAt);
        }
      }
      if (new Prisma.Decimal(payment.amountInPrimaryCurrency).greaterThan(0)) {
        paidSaleIds.add(payment.telegramAdSaleId);
      }
      return sum.add(payment.amountInPrimaryCurrency);
    }, new Prisma.Decimal(0));
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const months = Array.from(
      { length: 12 },
      (_, offset) =>
        new Date(start.getFullYear(), start.getMonth() + offset, 1),
    );
    const monthKey = (value: Date) =>
      `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
    const points = months.map((month) => {
      const end = new Date(month.getFullYear(), month.getMonth() + 1, 1);
      const taggedClients = taggedContacts.filter(
        (contact) => contact.createdAt < end,
      ).length;
      const allClients = contacts.filter(
        (contact) => contact.createdAt < end,
      ).length;
      const untaggedClients = contacts.filter(
        (contact) => !contact.tags.length && contact.createdAt < end,
      ).length;
      const buyers = [...firstPaymentByContact.values()].filter(
        (firstPayment) => firstPayment < end,
      ).length;
      return {
        date: monthKey(month),
        allClients,
        taggedClients,
        untaggedClients,
        buyers,
        conversionRate: allClients
          ? Math.round((buyers / allClients) * 1000) / 10
          : 0,
      };
    });
    const buyers = firstPaymentByContact.size;
    const average = paidSaleIds.size ? revenue.div(paidSaleIds.size) : new Prisma.Decimal(0);
    const [displayAveragePaidOrderValue] = displayCurrency
      ? await valueCurrentMoney(this.conversion, access.workspaceId, displayCurrency, [
          { amount: average.toString(), currency: workspace.primaryCurrency },
        ])
      : [];
    return {
      allClients: contacts.length,
      taggedClients: taggedContacts.length,
      untaggedClients: contacts.length - taggedContacts.length,
      buyers,
      conversionRate: contacts.length
        ? Math.round((buyers / contacts.length) * 1000) / 10
        : 0,
      averagePaidOrderValue: average.toFixed(2),
      currency: workspace.primaryCurrency,
      ...(displayAveragePaidOrderValue ? { displayAveragePaidOrderValue } : {}),
      points,
    };
  }
}
