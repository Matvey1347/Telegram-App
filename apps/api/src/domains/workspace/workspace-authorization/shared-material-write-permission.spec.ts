import { ForbiddenException } from '@nestjs/common';
import {
  effectiveWorkspacePermissionKeys,
  WORKSPACE_ROLE_PRESETS,
} from '@telegram-system/shared';
import { IconsController } from '../../operations/icons/icons.controller';
import { IconsService } from '../../operations/icons/icons.service';
import { TelegramChannelInviteLinkRegistrationController } from '../../telegram/telegram-channels/telegram-channel-invite-link-registration.controller';
import { TelegramManagedPostMediaController } from '../../telegram/telegram-channels/telegram-managed-post-media.controller';
import { TelegramCustomEmojiController } from '../../telegram/telegram-custom-emoji/telegram-custom-emoji.controller';
import { WorkspaceAuthorizationService } from './workspace-authorization.service';

const user = { sub: 'user-1' } as never;
const file = {
  buffer: Buffer.from('x'),
  mimetype: 'image/png',
  originalname: 'x.png',
};

function authorizationFor(role: string) {
  const permissionKeys =
    WORKSPACE_ROLE_PRESETS.find((preset) => preset.id === role)
      ?.permissionKeys ?? (role === 'owner' ? [] : [role]);
  const authorization = new WorkspaceAuthorizationService(
    {} as never,
    {} as never,
    { headers: {} } as never,
  );
  jest.spyOn(authorization, 'context').mockResolvedValue({
    isOwner: role === 'owner',
    permissionKeys: effectiveWorkspacePermissionKeys(
      { mode: 'ALLOWLIST', permissionKeys: [...permissionKeys] },
      role === 'owner',
    ),
  } as never);
  return authorization;
}

/** Every route writes through one method of the same fake service. */
const ROUTES: Record<
  string,
  (service: never, authorization: never) => Promise<unknown>
> = {
  'emoji pack import': (service, authorization) =>
    new TelegramCustomEmojiController(
      service,
      {} as never,
      authorization,
    ).import(user, { source: 's' }),
  'emoji pack refresh': (service, authorization) =>
    new TelegramCustomEmojiController(
      service,
      {} as never,
      authorization,
    ).refresh(user, 'p'),
  'emoji pack removal': (service, authorization) =>
    new TelegramCustomEmojiController(
      service,
      {} as never,
      authorization,
    ).detach(user, 'p'),
  'saved icon': (service, authorization) =>
    new IconsController(service, authorization).createCustom(user, {} as never),
  'icon removal': (service, authorization) =>
    new IconsController(service, authorization).remove(user, 'i'),
  'post media upload': (service, authorization) =>
    new TelegramManagedPostMediaController(authorization, service).upload(
      user,
      file as never,
    ),
};
const LINK_ROUTES: typeof ROUTES = {
  'invite link creation': (service, authorization) =>
    new TelegramChannelInviteLinkRegistrationController(
      service,
      {} as never,
      authorization,
    ).create(user, 'c', { title: 't' }),
  'invite link registration': (service, authorization) =>
    new TelegramChannelInviteLinkRegistrationController(
      service,
      {} as never,
      authorization,
    ).register(user, 'c', { url: 'u' }),
};

async function call(route: (typeof ROUTES)[string], role: string) {
  const write = jest.fn().mockResolvedValue({});
  const service = new Proxy({}, { get: () => write });
  const result = route(service as never, authorizationFor(role) as never);
  await result.catch(() => undefined);
  return { result, write };
}

describe('writing shared workspace material', () => {
  const all = Object.entries({ ...ROUTES, ...LINK_ROUTES });

  it.each(all)('%s is refused to an investor', async (_, route) => {
    const { result, write } = await call(route, 'investor');
    await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    expect(write).not.toHaveBeenCalled();
  });

  it.each(
    all.flatMap(([name, route]) =>
      ['owner', 'seller', 'contentManager'].map(
        (role) => [name, role, route] as const,
      ),
    ),
  )('%s is open to %s', async (_, role, route) => {
    const { write } = await call(route, role);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it.each(Object.entries(ROUTES))(
    '%s is refused to a viewer who only receives notifications',
    async (_, route) => {
      const { result, write } = await call(route, 'operations.notifications');
      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
      expect(write).not.toHaveBeenCalled();
    },
  );

  it.each(Object.entries(LINK_ROUTES))(
    '%s needs a right where links are used, not any write right',
    async (_, route) => {
      const { result, write } = await call(route, 'adSales.crm.editAny');
      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
      expect(write).not.toHaveBeenCalled();
    },
  );
});

describe('an emoji for the own profile picture of a view-only member', () => {
  const setup = (existing: object | null, taken = 0) => {
    const icon = {
      findFirst: jest.fn().mockResolvedValue(existing),
      count: jest.fn().mockResolvedValue(taken),
      create: jest.fn().mockResolvedValue({ id: 'new' }),
      update: jest.fn(),
      upsert: jest.fn(),
    };
    const service = new IconsService(
      { icon } as never,
      { getWorkspaceIdForUser: jest.fn().mockResolvedValue('w1') } as never,
      {} as never,
    );
    jest
      .spyOn(
        service as unknown as { workspaceId(): Promise<string> },
        'workspaceId',
      )
      .mockResolvedValue('w1');
    const pick = () =>
      new IconsController(service, authorizationFor('investor')).createEmoji(
        user,
        { name: 'Star', emoji: '⭐' },
      );
    return { icon, pick };
  };

  it('reuses the saved emoji and does not rename it', async () => {
    const { icon, pick } = setup({ id: 'saved', name: 'Brand star' });
    await expect(pick()).resolves.toEqual({ id: 'saved', name: 'Brand star' });
    expect(icon.update).not.toHaveBeenCalled();
    expect(icon.upsert).not.toHaveBeenCalled();
    expect(icon.create).not.toHaveBeenCalled();
  });

  it('adds a new one beside an icon that already has the name', async () => {
    const { icon, pick } = setup(null, 1);
    await pick();
    expect(icon.upsert).not.toHaveBeenCalled();
    const [[created]] = icon.create.mock.calls as [
      [{ data: { name: string; emoji: string } }],
    ];
    expect(created.data).toMatchObject({ name: 'Star ⭐', emoji: '⭐' });
  });
});
