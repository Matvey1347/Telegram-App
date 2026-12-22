import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { AiProviderConnectionService } from './ai-provider-connection.service';
import { AiProviderCredentials } from './ai-provider-credentials.service';

const KEY = 'sk-proj-0123456789abcdefWXYZ';
type Row = Record<string, unknown> & { workspaceId: string; updatedAt: Date };

function setup({ manage = true, view = true, serverKey = 'server-key' } = {}) {
  let row: Row | null = null;
  const prisma = {
    aiProviderConnection: {
      findUnique: jest.fn(({ where }: any) =>
        Promise.resolve(
          row?.workspaceId === where.workspaceId_kind.workspaceId ? row : null,
        ),
      ),
      findMany: jest.fn(() => Promise.resolve(row ? [row] : [])),
      upsert: jest.fn(({ create }: any) => {
        row = { id: 'connection', updatedAt: new Date(), ...create };
        return Promise.resolve(row);
      }),
      updateMany: jest.fn(({ where, data }: any) => {
        const matches =
          row && (!where.updatedAt || row.updatedAt < where.updatedAt.lt);
        if (matches) row = { ...row!, ...data };
        return Promise.resolve({ count: matches ? 1 : 0 });
      }),
      deleteMany: jest.fn(() => {
        row = null;
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const authorization = {
    context: jest.fn().mockResolvedValue({ workspaceId: 'ws' }),
    can: jest.fn((_: string, key: string) =>
      Promise.resolve(key === 'operations.manageAi' ? manage : view),
    ),
    require: jest.fn(() =>
      manage
        ? Promise.resolve({ workspaceId: 'ws' })
        : Promise.reject(new ForbiddenException()),
    ),
  };
  const encryption = new TokenEncryptionService(
    new ConfigService({
      BOT_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    }),
  );
  const credentials = new AiProviderCredentials(
    prisma as never,
    encryption,
    { key: () => serverKey || undefined } as never,
  );
  return {
    service: new AiProviderConnectionService(
      prisma as never,
      authorization as never,
      encryption,
      credentials,
    ),
    credentials,
    row: () => row!,
  };
}

describe('workspace OpenAI connection', () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  const answer = (status: number) =>
    fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
  afterEach(() => fetchMock.mockReset());
  afterAll(() => fetchMock.mockRestore());

  it('stores a checked key encrypted and shows only its ending', async () => {
    const h = setup();
    answer(200);
    const view = await h.service.saveKey('user', 'OPENAI_API', ` ${KEY} `);
    expect(view.connections[0]).toMatchObject({
      status: 'CONNECTED',
      hint: '…WXYZ',
    });
    expect(JSON.stringify([view, h.row()])).not.toContain(KEY);
    await expect(h.credentials.resolve('ws')).resolves.toEqual({
      key: KEY,
      connectionId: 'connection',
    });
    await expect(h.credentials.resolve('other')).resolves.toEqual({
      key: 'server-key',
      connectionId: null,
    });
  });

  it('does not store a key the provider refuses', async () => {
    const h = setup();
    answer(401);
    await expect(
      h.service.saveKey('user', 'OPENAI_API', KEY),
    ).rejects.toEqual(new BadRequestException('AI_KEY_INVALID'));
    expect(h.row()).toBeNull();
  });

  it('returns to the server key when the connection is disabled, refused or deleted', async () => {
    const h = setup();
    answer(200);
    await h.service.saveKey('user', 'OPENAI_API', KEY);
    const server = { key: 'server-key', connectionId: null };

    await h.service.setEnabled('user', 'OPENAI_API', false);
    await expect(h.credentials.resolve('ws')).resolves.toEqual(server);
    await h.service.setEnabled('user', 'OPENAI_API', true);

    const own = (await h.credentials.resolve('ws'))!;
    await h.credentials.reject(own, new Date(0));
    await expect(h.credentials.resolve('ws')).resolves.toEqual(own);
    await h.credentials.reject(own, new Date(Date.now() + 1000));
    await expect(h.credentials.resolve('ws')).resolves.toEqual(server);
    expect((await h.service.list('user')).connections[0].status).toBe('ERROR');

    await h.service.remove('user', 'OPENAI_API');
    await expect(h.credentials.resolve('ws')).resolves.toEqual(server);
  });

  it('needs the AI management right to change and a viewing right to read', async () => {
    const h = setup({ manage: false });
    await expect(
      h.service.saveKey('user', 'OPENAI_API', KEY),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.service.remove('user', 'OPENAI_API')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(
      setup({ manage: false, view: false }).service.list('user'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
