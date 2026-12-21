import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { MutualPromotionLifecycleService } from '../../growth/mutual-promotion-folders/mutual-promotion-lifecycle.service';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS } from '../../../config/telegram-legacy-withdrawal-config';
import { AppModule } from '../../../app.module';
import { TelegramAdSalesService } from '../telegram-ad-sales/telegram-ad-sales.service';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';

describe('Telegram channels module integration', () => {
  const approvedDigest = 'a'.repeat(64);

  it.each([
    {
      name: 'valid',
      approvals: ` ${approvedDigest} `,
      expected: [approvedDigest],
      warn: false,
    },
    {
      name: 'unset',
      approvals: undefined,
      expected: [],
      warn: false,
    },
    {
      name: 'blank',
      approvals: ' \t ',
      expected: [],
      warn: false,
    },
    {
      name: 'malformed',
      approvals: `${approvedDigest},malformed-entry`,
      expected: [],
      warn: true,
    },
    {
      name: 'leading comma',
      approvals: `,${approvedDigest}`,
      expected: [],
      warn: true,
    },
    {
      name: 'trailing comma',
      approvals: `${approvedDigest},`,
      expected: [],
      warn: true,
    },
    {
      name: 'whitespace-only interior field',
      approvals: `${approvedDigest}, \t ,${'b'.repeat(64)}`,
      expected: [],
      warn: true,
    },
  ])(
    'starts publication providers with $name legacy withdrawal approvals',
    async ({ approvals, expected, warn }) => {
      const warnings = jest
        .spyOn(Logger, 'warn')
        .mockImplementation(() => undefined);
      const environment = jest.replaceProperty(process, 'env', {
        ...process.env,
        BOT_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
        JWT_SECRET: 'telegram-channels-module-test-secret',
        TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS: approvals,
      });
      try {
        const moduleRef = await Test.createTestingModule({
          imports: [AppModule],
        })
          .overrideProvider(TokenEncryptionService)
          .useValue({ encrypt: jest.fn(), decrypt: jest.fn() })
          .overrideProvider(PrismaService)
          .useValue({})
          .compile();

        try {
          expect(moduleRef.get(TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS)).toEqual(
            new Set(expected),
          );
          expect(
            warnings.mock.calls.filter(
              ([, context]) => context === 'TelegramLegacyWithdrawalApprovals',
            ),
          ).toEqual(
            warn
              ? [
                  [
                    'Invalid TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS. Operator withdrawal is disabled.',
                    'TelegramLegacyWithdrawalApprovals',
                  ],
                ]
              : [],
          );
          expect(
            await moduleRef.resolve(TelegramAdSalesService),
          ).toBeInstanceOf(TelegramAdSalesService);
          expect(
            await moduleRef.resolve(
              TelegramManagedPostDeliveryDispatcherService,
            ),
          ).toBeInstanceOf(TelegramManagedPostDeliveryDispatcherService);
          expect(
            await moduleRef.resolve(TelegramManagedPostSendJournalService),
          ).toBeInstanceOf(TelegramManagedPostSendJournalService);
          expect(
            await moduleRef.resolve(MutualPromotionLifecycleService),
          ).toBeInstanceOf(MutualPromotionLifecycleService);
        } finally {
          await moduleRef.close();
        }
      } finally {
        warnings.mockRestore();
        environment.restore();
      }
    },
  );
});
