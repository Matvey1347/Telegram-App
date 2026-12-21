import type {
  ChangeTelegramAdSaleCurrencyDto,
  ConvertDealDto,
  CreateTelegramAdSalePaymentDto,
  PayLeadsDto,
  UpdateTelegramAdSalePaymentDto,
  VoidTelegramAdSalePaymentDto,
} from './dto';
import * as leadPayments from './telegram-ad-sales-lead-payments';
import * as payments from './telegram-ad-sales-payments';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

/** Keep the existing sales API while sharing the facade's workspace and transaction dependencies. */
export abstract class TelegramAdSalesPaymentsService {
  protected abstract readonly operations: TelegramAdSalesOperations;

  convertDeal(userId: string, saleId: string, dto: ConvertDealDto) {
    return payments.convertDeal(this.operations, userId, saleId, dto);
  }

  payLeads(userId: string, dto: PayLeadsDto, memberId?: string) {
    return leadPayments.payLeads(this.operations, userId, dto, memberId);
  }

  createPayment(
    userId: string,
    saleId: string,
    dto: CreateTelegramAdSalePaymentDto,
  ) {
    return payments.createPayment(this.operations, userId, saleId, dto);
  }

  listPayments(userId: string, saleId: string) {
    return payments.listPayments(this.operations, userId, saleId);
  }

  updatePayment(
    userId: string,
    saleId: string,
    paymentId: string,
    dto: UpdateTelegramAdSalePaymentDto,
  ) {
    return payments.updatePayment(
      this.operations,
      userId,
      saleId,
      paymentId,
      dto,
    );
  }

  changeSaleCurrency(
    userId: string,
    saleId: string,
    dto: ChangeTelegramAdSaleCurrencyDto,
  ) {
    return payments.changeSaleCurrency(this.operations, userId, saleId, dto);
  }

  voidPayment(
    userId: string,
    saleId: string,
    paymentId: string,
    dto: VoidTelegramAdSalePaymentDto,
  ) {
    return payments.voidPayment(
      this.operations,
      userId,
      saleId,
      paymentId,
      dto,
    );
  }
}
