import { ConflictException } from '@nestjs/common';
import { type Prisma, TelegramUserAccountStatus } from '@prisma/client';
import { TelegramUserAccountLoginFinalizer } from './telegram-user-account-login-finalizer';

describe('TelegramUserAccountLoginFinalizer', () => {
  const account = {
    id: 'account-1',
    workspaceId: 'workspace-1',
    label: '@revoked',
    telegramUserId: '41',
    updatedAt: new Date('2026-08-23T10:00:00.000Z'),
  };
  const profile = {
    id: '42',
    username: 'restored',
    firstName: 'Restored',
    lastName: null,
    photoUrl: null,
    nameColor: null,
    capabilities: {
      isPremium: true,
      captionLengthMax: 2048,
      messageLengthMax: 8192,
      maxUploadFileSizeMb: 4000,
      supportsCustomEmoji: true,
      checkedAt: '2026-08-23T10:01:00.000Z',
      limitsSource: 'telegram_config' as const,
    },
  };

  it.each([false, true])(
    'connects the encrypted session and preserves the public-import cooldown only for the same Telegram user (%s)',
    async (sameUser) => {
      const loginAccount = sameUser
        ? { ...account, telegramUserId: profile.id }
        : account;
      const connected = {
        ...account,
        status: TelegramUserAccountStatus.connected,
      };
      const updateMany = jest
        .fn<
          Promise<{ count: number }>,
          [Prisma.TelegramUserAccountIntegrationUpdateManyArgs]
        >()
        .mockResolvedValue({ count: 1 });
      const findFirstOrThrow = jest.fn().mockResolvedValue(connected);
      const finalizer = new TelegramUserAccountLoginFinalizer(
        {
          telegramUserAccountIntegration: { updateMany, findFirstOrThrow },
        } as never,
        {
          encrypt: jest.fn().mockReturnValue({
            encrypted: 'encrypted-session',
            iv: 'session-iv',
            authTag: 'session-tag',
          }),
        } as never,
      );

      await expect(
        finalizer.finalize(loginAccount, { session: 'plain-session', profile }),
      ).resolves.toBe(connected);
      expect(updateMany).toHaveBeenCalledTimes(1);
      const [update] = updateMany.mock.calls[0];
      expect(update.where).toEqual({
        id: account.id,
        workspaceId: account.workspaceId,
        updatedAt: account.updatedAt,
      });
      expect(update.data).toMatchObject({
        sessionEncrypted: 'encrypted-session',
        sessionIv: 'session-iv',
        sessionAuthTag: 'session-tag',
        telegramUserId: '42',
        status: TelegramUserAccountStatus.connected,
        lastErrorMessage: null,
        loginPhoneCodeHash: null,
        loginTempSessionEncrypted: null,
        loginTempSessionIv: null,
        loginTempSessionAuthTag: null,
        loginStartedAt: null,
        isPremium: true,
      });
      expect(JSON.stringify(updateMany.mock.calls)).not.toContain(
        'plain-session',
      );
      if (sameUser) {
        expect(update.data).not.toHaveProperty('publicChannelImportRetryAfter');
      } else {
        expect(update.data.publicChannelImportRetryAfter).toBeNull();
      }
    },
  );

  it('rejects a stale completion before reading back an account', async () => {
    const findFirstOrThrow = jest.fn();
    const finalizer = new TelegramUserAccountLoginFinalizer(
      {
        telegramUserAccountIntegration: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          findFirstOrThrow,
        },
      } as never,
      {
        encrypt: jest.fn().mockReturnValue({
          encrypted: 'encrypted-session',
          iv: 'session-iv',
          authTag: 'session-tag',
        }),
      } as never,
    );

    await expect(
      finalizer.finalize(account, { session: 'plain-session', profile }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('keeps the reauthentication alert until login succeeds, then removes it', async () => {
    const dismissBySourceKey = jest.fn().mockResolvedValue(['member-1']);
    const invalidate = jest.fn();
    const finalizer = new TelegramUserAccountLoginFinalizer(
      {
        telegramUserAccountIntegration: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest.fn().mockResolvedValue(account),
        },
        $transaction: jest.fn((operation) => operation({})),
      } as never,
      {
        encrypt: jest
          .fn()
          .mockReturnValue({ encrypted: 'session', iv: 'iv', authTag: 'tag' }),
      } as never,
      { dismissBySourceKey } as never,
      { invalidate } as never,
    );

    await finalizer.finalize(account, { session: 'plain-session', profile });

    expect(dismissBySourceKey).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: 'workspace-1',
      sourceKey: 'telegram-account:account-1:reauth-required',
    });
    expect(invalidate).toHaveBeenCalledWith('workspace-1', ['member-1']);
  });
});
