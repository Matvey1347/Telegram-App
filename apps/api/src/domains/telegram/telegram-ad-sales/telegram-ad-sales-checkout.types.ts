import type { Prisma, TelegramAdPlacementStatus } from '@prisma/client';
import type {
  CreateTelegramAdSaleCheckoutDto,
  CreateTelegramAdSaleCheckoutPaymentDto,
} from './dto';

export type CreatedPlacement = {
  id: string;
  telegramChannelId: string;
  agreedPrice: Prisma.Decimal;
  status: TelegramAdPlacementStatus;
  publishedAt: Date | null;
};

export type TelegramAdSalesPaymentlessReservationInput = Omit<
  CreateTelegramAdSaleCheckoutDto,
  'payment'
> & {
  idempotencyKey: string;
  financeSkipped: true;
};

export type TelegramAdSalesReservationInput = Omit<
  CreateTelegramAdSaleCheckoutDto,
  'payment'
> & {
  idempotencyKey?: string | null;
  financeSkipped?: boolean;
  payment?: CreateTelegramAdSaleCheckoutPaymentDto;
};
