import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { TelegramAdSale } from '@telegram-system/shared';
import { decimal } from './domain/decimal';
import { assertExpectedEditVersion } from './telegram-ad-sale-payment-write';
import type { TelegramAdSaleEditWorkflowDto } from './dto';
import { TelegramChannelsService } from '../telegram-channels/telegram-channels.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

export type TelegramAdSaleEditProgress = {
  operation:
    | 'LOAD'
    | 'UPDATE_SALE'
    | 'UPDATE_PLACEMENT'
    | 'CREATE_POST'
    | 'UPDATE_POST'
    | 'SCHEDULE_POST'
    | 'ATTACH_POST'
    | 'UPDATE_PAYMENT'
    | 'REFRESH';
  message: string;
  placementId?: string;
  completed: string[];
  remaining: string[];
};

/**
 * A price cut to 0 is refused while payment shares still cover the placement, so payments (which clear
 * the shares) are saved first; a raise needs the old order, so any raise keeps placements first.
 */
export function savesPaymentsFirst(
  edits: { id: string; agreedPrice: number }[],
  saved: { id: string; agreedPrice: string }[],
) {
  const change = edits.map((edit) =>
    decimal(edit.agreedPrice).comparedTo(
      saved.find((item) => item.id === edit.id)!.agreedPrice,
    ),
  );
  return change.includes(-1) && !change.includes(1);
}

@Injectable()
export class TelegramAdSalesEditWorkflowService {
  constructor(
    private readonly sales: TelegramAdSalesService,
    private readonly channels: TelegramChannelsService,
  ) {}

  /** Everything that can be refused before the first write. Returns the sale it was checked against. */
  async validate(
    userId: string,
    saleId: string,
    dto: TelegramAdSaleEditWorkflowDto,
  ) {
    const currentSale = (await this.sales.getSale(
      userId,
      saleId,
    )) as TelegramAdSale;
    const originalPlacements = new Map(
      currentSale.placements.map((placement) => [placement.id, placement]),
    );
    const originalPayments = new Map(
      (currentSale.payments ?? []).map((payment) => [payment.id, payment]),
    );
    // Reject stale drafts before beginning any of the independently committed
    // remote/sale operations. The individual mutations still check their CAS.
    for (const placement of dto.placements) {
      const current = originalPlacements.get(placement.id);
      if (!current)
        throw new ConflictException('Placement no longer belongs to the deal');
      assertExpectedEditVersion(current.updatedAt, placement.expectedUpdatedAt);
      const financialChanged =
        !decimal(current.agreedPrice).equals(placement.agreedPrice) ||
        current.currency !== placement.currency;
      const scheduleChanged =
        new Date(current.scheduledAt).getTime() !==
          new Date(placement.scheduledAt).getTime() ||
        (current.managedPost?.status === 'SCHEDULED' &&
          new Date(current.managedPost.scheduleTargetAt ?? current.managedPost.scheduledAt ?? 0).getTime() !==
            new Date(placement.scheduledAt).getTime());
      const formatChanged =
        placement.telegramAdProductId !== undefined &&
        placement.telegramAdProductId !== current.telegramAdProductId;
      if (
        financialChanged &&
        current.managedPostId &&
        !current.publishedAt &&
        current.managedPost?.status !== 'PUBLISHED' &&
        (current.status === 'SCHEDULED' ||
          current.managedPost?.status === 'SCHEDULED') &&
        (scheduleChanged || formatChanged)
      ) {
        throw new BadRequestException(
          'Save placement price or currency separately before rescheduling a managed post',
        );
      }
    }
    for (const payment of dto.payments) {
      const current = originalPayments.get(payment.id);
      if (!current)
        throw new ConflictException('Payment no longer belongs to the deal');
      assertExpectedEditVersion(current.updatedAt, payment.expectedUpdatedAt);
    }
    // Money must change together or not at all: validate every payment account before the first write.
    if (dto.payments.some((payment) => payment.accountId !== undefined && !payment.accountId.trim())) {
      throw new BadRequestException('Choose an account for every payment');
    }
    await this.sales.assertActiveAccounts(
      userId,
      // The account the update will use: the one in the draft, else the stored one.
      dto.payments.map((payment) => payment.accountId ?? originalPayments.get(payment.id)!.accountId),
    );
    await this.sales.assertDealEditCanMoveRemoval(userId, saleId, dto.placements);
    return currentSale;
  }

  async save(
    userId: string,
    saleId: string,
    dto: TelegramAdSaleEditWorkflowDto,
    onProgress: (
      item: TelegramAdSaleEditProgress,
      current: number,
      total: number,
    ) => void,
  ) {
    const currentSale = await this.validate(userId, saleId, dto);
    const originalPlacements = new Map(
      currentSale.placements.map((placement) => [placement.id, placement]),
    );
    const paymentsFirst = savesPaymentsFirst(dto.placements, currentSale.placements);
    const paymentSteps = dto.payments.map(() => ({
      operation: 'UPDATE_PAYMENT' as const,
      message: 'Update payment',
    }));
    const plan: Array<
      Pick<TelegramAdSaleEditProgress, 'operation' | 'message' | 'placementId'>
    > = [
      { operation: 'LOAD', message: 'Load current deal' },
      ...(dto.sale && Object.keys(dto.sale).length
        ? [
            {
              operation: 'UPDATE_SALE' as const,
              message: 'Update deal details',
            },
          ]
        : []),
      ...(paymentsFirst ? paymentSteps : []),
      ...dto.placements.flatMap((placement) => [
        ...(placement.managedPostDraft && originalPlacements.get(placement.id)?.managedPostId
          ? [{ operation: 'UPDATE_POST' as const, message: 'Update advertising post', placementId: placement.id }]
          : []),
        {
          operation: 'UPDATE_PLACEMENT' as const,
          message: 'Save placement price and schedule',
          placementId: placement.id,
        },
        ...(placement.managedPostDraft &&
        !originalPlacements.get(placement.id)?.managedPostId
          ? [
              {
                operation: 'CREATE_POST' as const,
                message: 'Create advertising post',
                placementId: placement.id,
              },
            ]
          : []),
        ...(placement.managedPostDraft &&
        originalPlacements.get(placement.id)?.status === 'RESERVED'
          ? [
              {
                operation: 'SCHEDULE_POST' as const,
                message: 'Schedule advertising post',
                placementId: placement.id,
              },
            ]
          : []),
        ...(placement.postAttachment
          ? [
              {
                operation: 'ATTACH_POST' as const,
                message: 'Link published post',
                placementId: placement.id,
              },
            ]
          : []),
      ]),
      ...(paymentsFirst ? [] : paymentSteps),
      { operation: 'REFRESH', message: 'Load saved deal data' },
    ];
    const total = plan.length;
    let current = 0;
    const report = (
      operation: TelegramAdSaleEditProgress['operation'],
      message: string,
      placementId?: string,
    ) => {
      const completed = [
        ...plan.slice(0, current).map((step) => step.message),
        message,
      ];
      current += 1;
      onProgress(
        {
          operation,
          message,
          placementId,
          completed,
          remaining: plan.slice(current).map((step) => step.message),
        },
        current,
        total,
      );
    };

    report('LOAD', 'Deal loaded; preparing requested changes');
    // The external agreed amount feeds the deal total, so it is zeroed last, after payments and prices succeeded.
    const { externalAgreedAmount, ...saleDetails } = dto.sale ?? {};
    if (Object.keys(saleDetails).length) {
      await this.sales.updateSale(userId, saleId, saleDetails);
      report('UPDATE_SALE', 'Deal details saved');
    }

    const savePayments = async () => {
      for (const payment of dto.payments) {
        await this.sales.updatePayment(userId, saleId, payment.id, payment);
        report('UPDATE_PAYMENT', 'Payment updated');
      }
    };
    if (paymentsFirst) await savePayments();

    for (const item of dto.placements) {
      const original = originalPlacements.get(item.id);
      if (item.managedPostDraft && original?.managedPostId) {
        await this.channels.updateManagedPost(
          userId,
          original.telegramChannelId,
          original.managedPostId,
          {
            title: item.managedPostDraft.title,
            text: item.managedPostDraft.text,
            imageUrls: item.managedPostDraft.imageUrls,
            mediaItems: item.managedPostDraft.mediaItems,
            buttonRows: item.managedPostDraft.buttonRows,
            assignedMemberId: item.managedPostDraft.assignedMemberId ?? undefined,
            icon: item.managedPostDraft.icon,
            inPlaceOnly: true,
          },
        );
        report('UPDATE_POST', 'Advertising post updated', item.id);
      }
      const placement = await this.sales.updatePlacement(
        userId,
        saleId,
        item.id,
        {
          expectedUpdatedAt: item.expectedUpdatedAt,
          scheduledAt: item.scheduledAt,
          timezone: item.timezone,
          agreedPrice: item.agreedPrice,
          recommendedPrice: item.recommendedPrice ?? undefined,
          minimumPrice: item.minimumPrice ?? undefined,
          currency: item.currency,
          manualPriceReason: item.manualPriceReason,
          postPlan: item.postPlan,
          telegramAdProductId: item.telegramAdProductId,
          topDurationMinutes: item.topDurationMinutes,
          feedDurationHours: item.feedDurationHours,
          isPermanent: item.isPermanent,
        },
      );
      report('UPDATE_PLACEMENT', 'Placement price and schedule saved', item.id);

      let managedPostId = placement.managedPostId;
      if (item.managedPostDraft && !managedPostId) {
        const post = await this.sales.createManagedPostFromPlacement(
          userId,
          saleId,
          item.id,
          item.managedPostDraft,
        );
        managedPostId = post.id;
        report('CREATE_POST', 'Advertising post created', item.id);
      }

      if (
        item.managedPostDraft &&
        originalPlacements.get(item.id)?.status === 'RESERVED' &&
        managedPostId
      ) {
        await this.sales.schedulePlacement(userId, saleId, item.id, {
          scheduledAt: item.scheduledAt,
        });
        report('SCHEDULE_POST', 'Advertising post scheduled', item.id);
      }

      if (item.postAttachment) {
        await this.sales.attachManagedPost(
          userId,
          saleId,
          item.id,
          item.postAttachment,
        );
        report('ATTACH_POST', 'Published post linked', item.id);
      }
    }

    if (!paymentsFirst) await savePayments();

    if (externalAgreedAmount !== undefined) {
      await this.sales.updateSale(userId, saleId, { externalAgreedAmount });
    }
    const sale = await this.sales.getSale(userId, saleId);
    report('REFRESH', 'Saved deal data loaded');
    return sale;
  }
}
