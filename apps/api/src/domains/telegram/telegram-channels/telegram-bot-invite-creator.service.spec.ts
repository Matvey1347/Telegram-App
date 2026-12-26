/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers */
import { BadRequestException } from '@nestjs/common';
import { TelegramBotInviteCreatorService } from './telegram-bot-invite-creator.service';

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
});
