import {
  TelegramChannelDataType,
  TelegramChannelSourceRole,
  TelegramSourceType,
} from '@prisma/client';
import { TelegramSourceAccessService } from './telegram-source-access.service';

it('chooses a non-publishing invite-capable account when publication is excluded', async () => {
  const service = new TelegramSourceAccessService({} as never);
  const base = {
    sourceType: TelegramSourceType.MTPROTO,
    role: TelegramChannelSourceRole.ADMIN,
    canBeUsedForAnalytics: true,
    permissions: { canManageInviteLinks: true },
  };
  jest.spyOn(service, 'sourcesForChannel').mockResolvedValue([
    { ...base, sourceId: 'publisher', mtprotoPublishingEnabled: true },
    { ...base, sourceId: 'reader', mtprotoPublishingEnabled: false },
  ] as never);
  await expect(
    service.bestMtprotoSource(
      'workspace',
      'channel',
      TelegramChannelDataType.INVITE_LINKS,
      { excludePublishingAccounts: true },
    ),
  ).resolves.toMatchObject({ sourceId: 'reader' });
});
