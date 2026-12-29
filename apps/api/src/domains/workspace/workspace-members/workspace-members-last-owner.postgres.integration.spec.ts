import { randomUUID } from 'node:crypto';
import { WorkspaceRole } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { WorkspaceMembersService } from './workspace-members.service';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Last owner invariant with real PostgreSQL', () => {
  let admin: PrismaClient;
  let clients: PrismaClient[];
  let workspaceId: string;
  const marker = `ZZ-337-${randomUUID()}`;

  const makeUser = (tag: string) =>
    admin.user.create({
      data: {
        email: `${marker}-${tag}@example.test`,
        passwordHash: 'x',
        name: tag,
      },
    });
  const addMember = (userId: string, role: WorkspaceRole) =>
    admin.workspaceMember.create({ data: { workspaceId, userId, role } });

  // Both callers pass the manager pre-check before either one writes.
  const service = (
    client: PrismaClient,
    gate: () => Promise<void>,
    role: WorkspaceRole,
  ) =>
    new WorkspaceMembersService(
      client as never,
      {
        requireWorkspaceRole: jest.fn(async () => {
          await gate();
          return { workspaceId, role };
        }),
      } as never,
      {} as never,
    );
  const barrier = (parties: number) => {
    let arrived = 0;
    let release!: () => void;
    const open = new Promise<void>((resolve) => (release = resolve));
    return async () => {
      if (++arrived >= parties) release();
      await open;
    };
  };
  const ownersLeft = () =>
    admin.workspaceMember.count({
      where: { workspaceId, role: WorkspaceRole.owner },
    });

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    clients = [0, 1, 2].map(
      () =>
        testPrismaClient({
          adapter: new PrismaPg({
            connectionString: connectionString!,
            max: 3,
          }),
        }),
    );
    admin = clients[2];
    await Promise.all(clients.map((c) => c.$connect()));
  });
  beforeEach(async () => {
    workspaceId = (await admin.workspace.create({ data: { name: marker } })).id;
  });
  afterEach(async () => {
    await admin.workspace.delete({ where: { id: workspaceId } });
    await admin.user.deleteMany({ where: { email: { startsWith: marker } } });
  });
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.$disconnect()));
  });

  it('two owners removing each other leaves one owner', async () => {
    const [a, b] = [await makeUser('a'), await makeUser('b')];
    const [ma, mb] = [
      await addMember(a.id, 'owner'),
      await addMember(b.id, 'owner'),
    ];
    const gate = barrier(2);
    const results = await Promise.allSettled([
      service(clients[0], gate, 'owner').remove(a.id, mb.id),
      service(clients[1], gate, 'owner').remove(b.id, ma.id),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await ownersLeft()).toBe(1);
  });

  it('removing an owner in parallel with demoting the other keeps an owner', async () => {
    const [a, b] = [await makeUser('a'), await makeUser('b')];
    const [ma, mb] = [
      await addMember(a.id, 'owner'),
      await addMember(b.id, 'owner'),
    ];
    const gate = barrier(2);
    const results = await Promise.allSettled([
      service(clients[0], gate, 'owner').remove(a.id, mb.id),
      service(clients[1], gate, 'owner').update(b.id, ma.id, {
        role: 'member',
      } as never),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await ownersLeft()).toBe(1);
  });

  it('removing a regular member is not blocked by an owner removal', async () => {
    const [a, b, c] = [
      await makeUser('a'),
      await makeUser('b'),
      await makeUser('c'),
    ];
    await addMember(a.id, 'owner');
    const mb = await addMember(b.id, 'owner');
    const mc = await addMember(c.id, 'member');
    const gate = barrier(2);
    const results = await Promise.allSettled([
      service(clients[0], gate, 'owner').remove(a.id, mc.id),
      service(clients[1], gate, 'owner').remove(a.id, mb.id),
    ]);
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await ownersLeft()).toBe(1);
  });

  it('removing an ordinary member does not wait for the workspace lock', async () => {
    const [a, c] = [await makeUser('a'), await makeUser('c')];
    await addMember(a.id, 'owner');
    const mc = await addMember(c.id, 'member');
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // Another connection holds the workspace row lock for the whole check.
    const holder = clients[0].$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR UPDATE`;
        locked();
        await held;
      },
      { timeout: 15_000 },
    );
    await lockTaken;
    const outcome = await Promise.race([
      service(clients[1], async () => undefined, 'owner')
        .remove(a.id, mc.id)
        .then(() => 'removed'),
      new Promise((resolve) => setTimeout(() => resolve('waited'), 3_000)),
    ]);
    release();
    await holder;
    expect(outcome).toBe('removed');
  });
});
