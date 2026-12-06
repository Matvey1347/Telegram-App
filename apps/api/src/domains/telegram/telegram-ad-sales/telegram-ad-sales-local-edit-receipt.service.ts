import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSaleLocalEditReceipt as Row,
} from '@prisma/client';
import {
  hasWorkspacePermission,
  type TelegramAdSaleLocalEditReceipt,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import {
  assertConsistentCashPayment,
  paymentInclude,
  updatePaymentNotes,
} from './telegram-ad-sale-payment-write';
import {
  normalizeLocalEdit,
  normalizePaymentNoteBaseline,
} from './telegram-ad-sales-local-edit-input';
import { adSaleDescriptionPatch } from './telegram-ad-sale-description-patch';
import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';

const stale = () =>
  new ConflictException('The deal or payment changed. Reload before saving.');
const missing = () => new NotFoundException('Local edit receipt not found.');
type Payment = Prisma.TelegramAdSalePaymentGetPayload<{
  include: typeof paymentInclude;
}>;

function paymentBaseline(payment: Payment) {
  return normalizePaymentNoteBaseline({
    accountId: payment.accountId,
    transactionId: payment.transactionId,
    amount: payment.amount.toFixed(),
    currency: payment.currency,
    amountInPrimaryCurrency: payment.amountInPrimaryCurrency.toFixed(),
    exchangeRateToPrimary: payment.exchangeRateToPrimary.toFixed(),
    paidAt: payment.paidAt.toISOString(),
    notes: payment.notes,
    allocations: payment.allocations.map((a) => ({
      placementId: a.telegramAdSalePlacementId,
      amount: a.amount.toFixed(),
      currency: a.currency,
      amountInPrimaryCurrency: a.amountInPrimaryCurrency.toFixed(),
    })),
  });
}
function view(row: Row): TelegramAdSaleLocalEditReceipt {
  if (!Array.isArray(row.paymentResults))
    throw new Error('Invalid local edit receipt.');
  const payments = row.paymentResults.map((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof item.paymentId !== 'string' ||
      typeof item.expectedUpdatedAt !== 'string' ||
      typeof item.resultUpdatedAt !== 'string'
    )
      throw new Error('Invalid local edit payment receipt.');
    return {
      paymentId: item.paymentId,
      expectedUpdatedAt: item.expectedUpdatedAt,
      resultUpdatedAt: item.resultUpdatedAt,
    };
  });
  return {
    id: row.id,
    saleId: row.telegramAdSaleId,
    clientCommandId: row.clientCommandId,
    status: 'SUCCESS',
    acceptedAt: row.createdAt.toISOString(),
    expectedSaleUpdatedAt: row.expectedSaleUpdatedAt.toISOString(),
    resultSaleUpdatedAt: row.resultSaleUpdatedAt.toISOString(),
    metadataApplied: row.metadataApplied,
    payments,
  };
}

@Injectable()
export class TelegramAdSalesLocalEditReceiptService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly cache: ResponseCacheService,
  ) {}

  private async readOwned(
    workspaceId: string,
    userId: string,
    clientCommandId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
      await this.authorization.requireInTransaction(tx, userId, workspaceId, [
        'adSales.sales.view',
      ]);
      return tx.telegramAdSaleLocalEditReceipt.findUnique({
        where: {
          workspaceId_actorUserId_clientCommandId: {
            workspaceId,
            actorUserId: userId,
            clientCommandId,
          },
        },
      });
    });
  }

  async get(userId: string, saleId: string, clientCommandId: string) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const row = await this.readOwned(
      workspaceId,
      userId,
      clientCommandId.toLowerCase(),
    );
    if (!row || row.telegramAdSaleId !== saleId) throw missing();
    return view(row);
  }

  async edit(userId: string, saleId: string, input: unknown) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const command = normalizeLocalEdit(saleId, input);
    const exact = (row: Row) => {
      if (
        row.telegramAdSaleId !== saleId ||
        row.requestHash !== command.requestHash
      )
        throw new ConflictException(
          'Command ID is already bound to different local edits.',
        );
      return view(row);
    };
    const existing = await this.readOwned(
      workspaceId,
      userId,
      command.clientCommandId,
    );
    if (existing) return exact(existing);
    let receipt: Row;
    try {
      receipt = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
          const permissions: Array<
            'adSales.sales.view' | 'adSales.sales.registerPayment'
          > = ['adSales.sales.view'];
          if (command.paymentNotes.length)
            permissions.push('adSales.sales.registerPayment');
          const access = await this.authorization.requireInTransaction(
            tx,
            userId,
            workspaceId,
            permissions,
          );
          const [locked] = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM "TelegramAdSale" WHERE id=${saleId} AND "workspaceId"=${workspaceId} FOR UPDATE NOWAIT`;
          if (!locked) throw missing();
          const sale = await tx.telegramAdSale.findFirst({
            where: { id: saleId, workspaceId },
          });
          if (
            !sale ||
            (!hasWorkspacePermission(access, 'adSales.sales.editAny') &&
              !(
                hasWorkspacePermission(access, 'adSales.sales.editOwn') &&
                sale.assignedMemberId === access.memberId
              ))
          )
            throw missing();
          if (sale.updatedAt.toISOString() !== command.expectedSaleUpdatedAt)
            throw stale();
          if (command.metadata) {
            const baseline = {
              returnType: sale.returnType,
              returnComment: sale.returnComment?.trim() || null,
              origin: sale.origin,
            };
            if (
              managedPostSendPayloadHash(baseline) !==
              managedPostSendPayloadHash(command.metadata.expected)
            )
              throw stale();
          }
          const ids = command.paymentNotes.map((item) => item.paymentId);
          const payments: Payment[] = [];
          if (ids.length) {
            const locks = await tx.$queryRaw<
              { id: string; transactionId: string | null }[]
            >(Prisma.sql`SELECT id,"transactionId" FROM "TelegramAdSalePayment"
            WHERE "workspaceId"=${workspaceId} AND "telegramAdSaleId"=${saleId} AND id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE NOWAIT`);
            if (locks.length !== ids.length) throw missing();
            const transactionIds = locks
              .flatMap((row) => (row.transactionId ? [row.transactionId] : []))
              .sort();
            if (transactionIds.length) {
              const linked = await tx.$queryRaw<
                { id: string }[]
              >(Prisma.sql`SELECT id FROM "Transaction" WHERE "workspaceId"=${workspaceId}
              AND id IN (${Prisma.join(transactionIds)}) ORDER BY id FOR UPDATE NOWAIT`);
              if (linked.length !== transactionIds.length) throw stale();
            }
            payments.push(
              ...(await tx.telegramAdSalePayment.findMany({
                where: {
                  workspaceId,
                  telegramAdSaleId: saleId,
                  id: { in: ids },
                },
                include: paymentInclude,
              })),
            );
          }
          const byId = new Map(
            payments.map((payment) => [payment.id, payment]),
          );
          // Validate the entire manifest before the first effect; no partial local edits.
          for (const item of command.paymentNotes) {
            const payment = byId.get(item.paymentId);
            if (
              !payment ||
              payment.status !== 'ACTIVE' ||
              payment.reversalTransactionId !== null ||
              payment.updatedAt.toISOString() !== item.expectedUpdatedAt ||
              managedPostSendPayloadHash(paymentBaseline(payment)) !==
                managedPostSendPayloadHash(item.expected)
            )
              throw stale();
            if (payment.transactionId)
              assertConsistentCashPayment(payment, workspaceId);
          }
          const paymentResults: TelegramAdSaleLocalEditReceipt['payments'] = [];
          for (const item of command.paymentNotes) {
            const payment = byId.get(item.paymentId)!;
            const updated = await updatePaymentNotes(tx, payment, item.notes);
            paymentResults.push({
              paymentId: item.paymentId,
              expectedUpdatedAt: item.expectedUpdatedAt,
              resultUpdatedAt: updated.updatedAt.toISOString(),
            });
          }
          const [clock] = await tx.$queryRaw<
            { now: Date }[]
          >`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
          const resultSaleUpdatedAt = new Date(
            Math.max(clock.now.getTime(), sale.updatedAt.getTime() + 1),
          );
          await tx.telegramAdSale.update({
            where: { id: saleId, workspaceId, updatedAt: sale.updatedAt },
            data: {
              ...adSaleDescriptionPatch(command.metadata?.changes ?? {}),
              updatedAt: resultSaleUpdatedAt,
            },
          });
          return tx.telegramAdSaleLocalEditReceipt.create({
            data: {
              workspaceId,
              actorUserId: userId,
              clientCommandId: command.clientCommandId,
              telegramAdSaleId: saleId,
              requestHash: command.requestHash,
              expectedSaleUpdatedAt: sale.updatedAt,
              resultSaleUpdatedAt,
              metadataApplied: Boolean(command.metadata),
              paymentResults,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      const committed = await this.readOwned(
        workspaceId,
        userId,
        command.clientCommandId,
      );
      if (!committed) {
        if (isAdSalePlacementWriteConflict(error)) throw stale();
        throw error;
      }
      receipt = committed;
    }
    const result = exact(receipt);
    this.cache.clearWorkspacePaths(workspaceId, [
      '/dashboard/',
      '/transactions',
      '/telegram-crm/contacts',
    ]);
    return result;
  }
}
