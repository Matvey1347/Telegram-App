import { randomBytes } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TelegramUserAccountStatus } from '@prisma/client';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { decryptTelegramMtprotoCredentials } from '../../../telegram/shared/mtproto/telegram-mtproto-credentials';
import { TelegramUserAccountLoginFinalizer } from './telegram-user-account-login-finalizer';

describe('TelegramUserAccountLoginFinalizer', () => {
  const account = {
    id: 'account-1',
    workspaceId: 'workspace-1',
    label: '@revoked',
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

  it('encrypts the new session, clears revoked/login state, and connects the account', async () => {
    const connected = {
      ...account,
      status: TelegramUserAccountStatus.connected,
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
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

    const wakeKeys: string[] = [];
    const onWake = (key: string) => wakeKeys.push(key);
    scheduledTaskWakeNotifier.on('changed', onWake);
    await expect(
      finalizer
        .finalize(account, { session: 'plain-session', profile })
        .finally(() => scheduledTaskWakeNotifier.off('changed', onWake)),
    ).resolves.toBe(connected);
    // A newly connected account can arm automatic tasks such as discovery.
    expect(wakeKeys).toEqual(['workspace-auto-sync:workspace-1']);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: account.id,
        workspaceId: account.workspaceId,
        updatedAt: account.updatedAt,
      },
      data: expect.objectContaining({
        sessionEncrypted: 'encrypted-session',
        sessionIv: 'session-iv',
        sessionAuthTag: 'session-tag',
        inviteProbeToken: null,
        telegramUserId: '42',
        status: TelegramUserAccountStatus.connected,
        lastErrorMessage: null,
        loginPhoneCodeHash: null,
        loginTempSessionEncrypted: null,
        loginTempSessionIv: null,
        loginTempSessionAuthTag: null,
        loginStartedAt: null,
        isPremium: true,
      }),
    });
    expect(JSON.stringify(updateMany.mock.calls)).not.toContain(
      'plain-session',
    );
  });

  it('stores a session that the real encryption service reads back', async () => {
    const encryption = new TokenEncryptionService(
      new ConfigService({
        BOT_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      }),
    );
    const apiHash = encryption.encrypt('synthetic-api-hash');
    const row: Record<string, unknown> = {
      ...account,
      apiId: '12345',
      apiHashEncrypted: apiHash.encrypted,
      apiHashIv: apiHash.iv,
      apiHashAuthTag: apiHash.authTag,
    };
    const finalizer = new TelegramUserAccountLoginFinalizer(
      {
        telegramUserAccountIntegration: {
          updateMany: ({ data }: { data: Record<string, unknown> }) => {
            Object.assign(row, data);
            return Promise.resolve({ count: 1 });
          },
          findFirstOrThrow: () => Promise.resolve(row),
        },
      } as never,
      encryption,
    );
    const session = `synthetic-session-${randomBytes(96).toString('base64')}`;

    const stored = await finalizer.finalize(account, { session, profile });
    const credentials = decryptTelegramMtprotoCredentials(
      encryption,
      stored as never,
    );

    // Boolean assertions keep the values out of a failure report.
    expect(credentials.session === session).toBe(true);
    expect(credentials.apiHash === 'synthetic-api-hash').toBe(true);
    expect(JSON.stringify(stored).includes(session)).toBe(false);
  });

  it.each([
    ['another user while posts wait in the queue', '7', { id: 'post-1' }, true],
    ['another user with no such posts', '7', null, false],
    ['the same user', '42', { id: 'post-1' }, false],
    ['a first sign-in', null, { id: 'post-1' }, false],
  ])('decides on %s', async (_label, telegramUserId, outstanding, rejected) => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const finalizer = new TelegramUserAccountLoginFinalizer(
      {
        telegramManagedPost: {
          findFirst: jest.fn().mockResolvedValue(outstanding),
        },
        telegramUserAccountIntegration: {
          updateMany,
          findFirstOrThrow: jest.fn().mockResolvedValue(account),
        },
      } as never,
      { encrypt: jest.fn().mockReturnValue({}) } as never,
    );

    const login = finalizer.finalize(
      { ...account, telegramUserId },
      { session: 'plain-session', profile },
    );

    if (rejected) await expect(login).rejects.toThrow(ConflictException);
    else await expect(login).resolves.toBe(account);
    expect(updateMany).toHaveBeenCalledTimes(rejected ? 0 : 1);
  });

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
