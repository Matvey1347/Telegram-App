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

it('prefers an owner over an administrator and a non-publishing owner over a publishing owner', async () => {
  const service = new TelegramSourceAccessService({} as never);
  const base = { sourceType: TelegramSourceType.MTPROTO, canBeUsedForAnalytics: true,
    permissions: { canManageInviteLinks: true } };
  const sources = [
    { ...base, role: TelegramChannelSourceRole.ADMIN, sourceId: 'admin', mtprotoPublishingEnabled: false },
    { ...base, role: TelegramChannelSourceRole.OWNER, sourceId: 'publisher', mtprotoPublishingEnabled: true },
    { ...base, role: TelegramChannelSourceRole.OWNER, sourceId: 'reader', mtprotoPublishingEnabled: false },
  ];
  const load = jest.spyOn(service, 'sourcesForChannel').mockResolvedValue(sources as never);
  await expect(service.bestMtprotoSource('w', 'c', TelegramChannelDataType.INVITE_LINKS))
    .resolves.toMatchObject({ sourceId: 'reader' });
  load.mockResolvedValue(sources.slice(0, 2) as never);
  await expect(service.bestMtprotoSource('w', 'c', TelegramChannelDataType.INVITE_LINKS))
    .resolves.toMatchObject({ sourceId: 'publisher' });
});
