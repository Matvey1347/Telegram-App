/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers */
import { BadRequestException } from '@nestjs/common';
import { TelegramBotInviteCreatorService } from './telegram-bot-invite-creator.service';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';

describe('TelegramBotInviteCreatorService', () => {
  const channel = {
    id: 'channel',
    telegramChatId: '1234567890',
    username: null,
  };

  function harness() {
    const api = {
      getMe: jest.fn().mockResolvedValue({ id: 7, username: 'nexeloq_bot' }),
      getChatMember: jest
        .fn()
        .mockResolvedValue({ status: 'administrator', can_invite_users: true }),
      createChatInviteLink: jest
        .fn()
        .mockResolvedValue({ invite_link: 'https://t.me/+new' }),
    };
    const config = { productionToken: 'production-token' };
    const sourceAccess = {
      normalizeBotPermissions: jest.fn().mockReturnValue({
        role: 'ADMIN',
        permissions: { canInviteUsers: true },
      }),
      upsertAccessIfChanged: jest.fn().mockResolvedValue(undefined),
    };
    return {
      api,
      sourceAccess,
      service: new TelegramBotInviteCreatorService(
        api as never,
        config as never,
        sourceAccess as never,
      ),
    };
  }

  it('creates a request link through the production bot with a Telegram-limited name', async () => {
    const { api, service } = harness();
    const title = 'A'.repeat(40);
    const result = await service.create('workspace', channel, {
      title,
      requestNeeded: true,
    });
    expect(api.getChatMember).toHaveBeenCalledWith(
      'production-token',
      '-1001234567890',
      '7',
    );
    expect(api.createChatInviteLink).toHaveBeenCalledWith(
      'production-token',
      expect.objectContaining({
        chat_id: '-1001234567890',
        name: 'A'.repeat(32),
        creates_join_request: true,
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        title,
        creatorFirstName: 'Nexeloq',
        telegramCreatorUserId: '7',
      }),
    );
  });

  it('rejects missing rights and paid links before creation', async () => {
    const { api, service } = harness();
    api.getChatMember.mockResolvedValue({
      status: 'administrator',
      can_invite_users: false,
    });
    await expect(
      service.create('workspace', channel, { title: 'Link' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create('workspace', channel, {
        title: 'Link',
        monthlyFeeStars: 100,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(api.createChatInviteLink).not.toHaveBeenCalled();
  });

  it('rejects combining approval with a member limit before calling Telegram', async () => {
    const { api, service } = harness();
    await expect(
      service.create('workspace', channel, {
        title: 'Link',
        requestNeeded: true,
        usageLimit: 10,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(api.createChatInviteLink).not.toHaveBeenCalled();
  });

  it('does not retry after an ambiguous Telegram response', async () => {
    const { api, service } = harness();
    api.createChatInviteLink.mockRejectedValue(new Error('response lost'));
    await expect(
      service.create('workspace', channel, { title: 'Link' }),
    ).rejects.toThrow('may have been created');
    expect(api.createChatInviteLink).toHaveBeenCalledTimes(1);
  });

  it('offers Nexeloq with the current permission and caches repeated list checks', async () => {
    const { api, service } = harness();
    await expect(service.account('workspace', channel)).resolves.toEqual(
      expect.objectContaining({
        sourceId: 'system-bot-production',
        displayName: 'Nexeloq',
        canCreate: true,
      }),
    );
    await service.account('workspace', channel);
    expect(api.getChatMember).toHaveBeenCalledTimes(1);
  });

  it('keeps Nexeloq visible but unavailable when invitation permission is missing', async () => {
    const { api, service } = harness();
    api.getChatMember.mockResolvedValue({
      status: 'administrator',
      can_invite_users: false,
    });
    await expect(service.account('workspace', channel)).resolves.toEqual(
      expect.objectContaining({
        canCreate: false,
        unavailableReason: expect.any(String),
      }),
    );
  });

  it('explains that the bot needs to be added when Telegram reports chat not found', async () => {
    const { api, service } = harness();
    api.getChatMember.mockRejectedValue(new TelegramBotApiError('Bad Request: chat not found', 'PERMANENT', { explicitRejected: true, errorCode: 400 }));
    await expect(service.account('workspace', channel)).resolves.toEqual(expect.objectContaining({
      canCreate: false, unavailableCode: 'botMissing', unavailableReason: 'Add Nexeloq as a channel administrator with permission to add users.',
    }));
  });
  it('explains that the bot needs to be added when Telegram reports it left', async () => {
    const { api, service } = harness();
    api.getChatMember.mockResolvedValue({ status: 'left' });
    await expect(service.account('workspace', channel)).resolves.toEqual(expect.objectContaining({ canCreate: false, unavailableCode: 'botMissing' }));
  });

  it.each([new Error('network'), new TelegramBotApiError('Too Many Requests', 'TRANSIENT', { explicitRejected: true, errorCode: 429 }), new TelegramBotApiError('chat not found', 'TRANSIENT', { explicitRejected: false, errorCode: 500 }), new TelegramBotApiError('chat not found', 'TRANSIENT', { explicitRejected: false, errorCode: 400 })])(
    'keeps transient permission failures retryable', async (error) => {
      const { api, service } = harness();
      api.getChatMember.mockRejectedValue(error);
      await expect(service.account('workspace', channel)).resolves.toEqual(expect.objectContaining({ canCreate: false, unavailableCode: 'checkFailed' }));
    },
  );

  it.each([true, false])(
    'does not cache or store the stale answer when permission changes to %s during a check',
    async (allowed) => {
      const { api, sourceAccess, service } = harness();
      let finish!: (value: {
        status: string;
        can_invite_users: boolean;
      }) => void;
      const pending = new Promise<{
        status: string;
        can_invite_users: boolean;
      }>((resolve) => {
        finish = resolve;
      });
      api.getChatMember.mockReturnValueOnce(pending).mockResolvedValueOnce({
        status: 'administrator',
        can_invite_users: allowed,
      });
      sourceAccess.normalizeBotPermissions.mockImplementation(
        (raw: { can_invite_users: boolean }) => ({
          role: 'ADMIN',
          permissions: { canInviteUsers: raw.can_invite_users },
        }),
      );
      const reading = service.account('workspace', channel);
      await Promise.resolve();
      service.invalidate('workspace', channel.id);
      finish({ status: 'administrator', can_invite_users: !allowed });
      expect((await reading).canCreate).toBe(allowed);
      expect((await service.account('workspace', channel)).canCreate).toBe(
        allowed,
      );
      expect(sourceAccess.upsertAccessIfChanged).toHaveBeenCalledTimes(1);
      expect(sourceAccess.upsertAccessIfChanged).toHaveBeenCalledWith(
        expect.objectContaining({ permissions: { canInviteUsers: allowed } }),
      );
    },
  );

  it('does not cache a second answer invalidated while it was being read', async () => {
    const { api, service } = harness();
    let first!: (value: { status: string; can_invite_users: boolean }) => void;
    let second!: (value: { status: string; can_invite_users: boolean }) => void;
    let markSecondStarted!: () => void;
    const secondStarted = new Promise<void>((resolve) => {
      markSecondStarted = resolve;
    });
    api.getChatMember
      .mockReturnValueOnce(
        new Promise((resolve) => {
          first = resolve;
        }),
      )
      .mockImplementationOnce(() => {
        markSecondStarted();
        return new Promise((resolve) => {
          second = resolve;
        });
      })
      .mockResolvedValueOnce({
        status: 'administrator',
        can_invite_users: true,
      });
    const reading = service.account('workspace', channel);
    await Promise.resolve();
    service.invalidate('workspace', channel.id);
    first({ status: 'administrator', can_invite_users: true });
    await secondStarted;
    service.invalidate('workspace', channel.id);
    second({ status: 'administrator', can_invite_users: false });
    await reading;
    expect((await service.account('workspace', channel)).canCreate).toBe(true);
    expect(api.getChatMember).toHaveBeenCalledTimes(3);
  });
});
