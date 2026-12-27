import { StringSession } from 'telegram/sessions';
import { preparePreviewAccount } from './telegram-preview-account-config';

const session = (key: number) =>
  `1${StringSession.encode(Buffer.concat([Buffer.from([1, 0, 1, 97, 0, 80]), Buffer.alloc(256, key)]))}`;

it('allows only a unique Test account and disables preview if its session changes', async () => {
  let current = session(1);
  const account = {
    id: 'preview',
    workspaceId: 'test',
    isActive: true,
    status: 'connected',
  };
  const accounts = {
    find: jest.fn().mockResolvedValue(account),
    credentials: () => ({ apiId: '1', apiHash: 'hash', session: current }),
  };
  const prisma = {
    workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'Test' }) },
    telegramUserAccountIntegration: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const encryption = {
    decrypt: ({ encrypted }: { encrypted: string }) => encrypted,
  };
  const resolve = await preparePreviewAccount(
    'preview',
    accounts as never,
    prisma as never,
    encryption as never,
  );
  expect(resolve).not.toBeNull();
  await expect(resolve!()).resolves.toMatchObject({ session: current });
  prisma.telegramUserAccountIntegration.findMany.mockResolvedValue([
    { sessionEncrypted: current, sessionIv: 'iv', sessionAuthTag: 'tag' },
  ]);
  await expect(resolve!()).resolves.toBeNull();
  prisma.telegramUserAccountIntegration.findMany.mockResolvedValue([]);
  current = session(2);
  await expect(resolve!()).resolves.toBeNull();
});

it('does not reserve a key owned by another connection or outside Test', async () => {
  const value = session(3);
  const accounts = {
    find: jest.fn().mockResolvedValue({
      id: 'preview',
      workspaceId: 'working',
      isActive: true,
      status: 'connected',
    }),
    credentials: () => ({ apiId: '1', apiHash: 'hash', session: value }),
  };
  const prisma = {
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ name: 'Business' }),
    },
    telegramUserAccountIntegration: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { sessionEncrypted: value, sessionIv: 'iv', sessionAuthTag: 'tag' },
        ]),
    },
  };
  const encryption = {
    decrypt: ({ encrypted }: { encrypted: string }) => encrypted,
  };
  await expect(
    preparePreviewAccount(
      'preview',
      accounts as never,
      prisma as never,
      encryption as never,
    ),
  ).resolves.toBeNull();
  prisma.workspace.findUnique.mockResolvedValue({ name: 'Test' });
  await expect(
    preparePreviewAccount(
      'preview',
      accounts as never,
      prisma as never,
      encryption as never,
    ),
  ).resolves.toBeNull();
});
