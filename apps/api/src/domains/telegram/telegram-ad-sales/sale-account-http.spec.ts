import type { ExecutionContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { SaleAccountVisibilityInterceptor } from './sale-account-visibility.interceptor';
import { TelegramAdSaleIdleGuard } from './telegram-ad-sale-idle.guard';
import { TelegramAdSalePaymentDeletionService } from './telegram-ad-sale-payment-deletion.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesPaymentsController } from './telegram-ad-sales-payments.controller';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

it('filters account details from the payment list HTTP response without Finance access', async () => {
  const module = await Test.createTestingModule({
    controllers: [TelegramAdSalesPaymentsController],
    providers: [
      SaleAccountVisibilityInterceptor,
      { provide: PrismaService, useValue: {} },
      {
        provide: WorkspaceAuthorizationService,
        useValue: { can: jest.fn().mockResolvedValue(false) },
      },
      {
        provide: TelegramAdSalesHttpAuthorizationService,
        useValue: { requireSale: jest.fn() },
      },
      { provide: TelegramAdSalePaymentDeletionService, useValue: {} },
      {
        provide: TelegramAdSalesService,
        useValue: {
          listPayments: jest.fn().mockResolvedValue([
            {
              id: 'payment',
              accountId: 'secret',
              account: { id: 'secret', name: 'Private', currency: 'EUR' },
              amount: '20',
              currency: 'USD',
            },
          ]),
        },
      },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (context: ExecutionContext) => {
        context.switchToHttp().getRequest<{ user: { sub: string } }>().user = {
          sub: 'user',
        };
        return true;
      },
    })
    .overrideGuard(TelegramAdSaleIdleGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = module.createNestApplication();
  await app.init();
  try {
    await request(app.getHttpServer())
      .get('/telegram-ad-sales/sale/payments')
      .expect(200)
      .expect([{ id: 'payment', amount: '20', currency: 'USD' }]);
  } finally {
    await app.close();
  }
});
