/* eslint-disable @typescript-eslint/no-unsafe-return -- proxies forward Prisma delegates unchanged. */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { findCanonicalAdvertiser } from './telegram-advertiser-identity-resolver';
import { linkAdvertiserToMatchingCrmPeer } from '../telegram-ad-sales/telegram-ad-sales-advertiser-identity';
import { TelegramCrmDialogBatchWriter } from './telegram-crm-dialog-batch-writer.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { TelegramCrmPeerService } from './telegram-crm-peer.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('CRM advertiser identity on PostgreSQL', () => {
  let prisma: PrismaClient;
  let workspaceId: string;
  let accountId: string;
  let userId: string;

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Requires disposable localhost PostgreSQL');
    prisma = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    workspaceId = (
      await prisma.workspace.create({
        data: { name: `identity-${randomUUID()}` },
      })
    ).id;
    userId = (
      await prisma.user.create({
        data: {
          email: `${randomUUID()}@example.invalid`,
          name: 'Test',
          passwordHash: 'test',
        },
      })
    ).id;
    accountId = (
      await prisma.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          label: 'Test',
          apiId: '1',
          apiHashEncrypted: 'x',
          apiHashIv: 'x',
          apiHashAuthTag: 'x',
        },
      })
    ).id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.telegramCrmConversation.deleteMany({ where: { workspaceId } });
    await prisma.telegramCrmPeer.deleteMany({ where: { workspaceId } });
    await prisma.telegramAdvertiser.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('defaults new contact tracking flags to false and persists updates', async () => {
    const card = await prisma.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Flags' },
    });
    const read = () => prisma.$queryRaw<
      Array<{ isAutoCreated: boolean; isManuallyModified: boolean }>
    >`
      SELECT "isAutoCreated", "isManuallyModified" FROM "TelegramAdvertiser" WHERE id = ${card.id}
    `;
    expect(await read()).toEqual([
      { isAutoCreated: false, isManuallyModified: false },
    ]);
    await prisma.$executeRaw`UPDATE "TelegramAdvertiser" SET "isAutoCreated" = true, "isManuallyModified" = true WHERE id = ${card.id}`;
    expect(await read()).toEqual([
      { isAutoCreated: true, isManuallyModified: true },
    ]);
  });

  it('prefers the matching Telegram user ID over an unrelated popular username card', async () => {
    const linked = await prisma.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Linked' },
    });
    await prisma.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Other',
        telegramUsername: 'same',
        totalSalesCount: 9,
      },
    });
    await prisma.telegramCrmPeer.create({
      data: { workspaceId, telegramUserId: '42', contactId: linked.id },
    });
    const result = await findCanonicalAdvertiser(prisma.telegramAdvertiser, {
      workspaceId,
      telegramUserId: '42',
      username: 'same',
      phone: null,
      email: null,
      displayName: null,
    });
    expect(result?.id).toBe(linked.id);
  });

  it('does not replace an established Telegram identity when a username is reused', async () => {
    const card = await prisma.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Established',
        telegramUsername: 'reused',
      },
    });
    const established = await prisma.telegramCrmPeer.create({
      data: { workspaceId, telegramUserId: '51', contactId: card.id },
    });
    const newcomer = await prisma.telegramCrmPeer.create({
      data: { workspaceId, telegramUserId: '52', username: 'reused' },
    });
    await linkAdvertiserToMatchingCrmPeer(
      { prisma } as never,
      workspaceId,
      card.id,
      'reused',
    );
    expect(
      (
        await prisma.telegramCrmPeer.findUniqueOrThrow({
          where: { id: established.id },
        })
      ).contactId,
    ).toBe(card.id);
    expect(
      (
        await prisma.telegramCrmPeer.findUniqueOrThrow({
          where: { id: newcomer.id },
        })
      ).contactId,
    ).toBeNull();
  });

  it('does not attach an imported person to another user with the same username', async () => {
    const card = await prisma.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Existing',
        telegramUsername: 'imported',
      },
    });
    await prisma.telegramCrmPeer.create({
      data: { workspaceId, telegramUserId: '61', contactId: card.id },
    });
    const writer = new TelegramCrmDialogBatchWriter(
      prisma as never,
      new TelegramCrmMessageBatchWriter({
        emit: jest.fn(),
        observed: false,
      } as never),
    );
    await writer.store({
      workspaceId,
      accountId,
      autoContact: { ownerMemberId: null, createdByUserId: userId },
      advanceCheckpoint: async () => {},
      dialogs: [
        {
          peer: {
            telegramUserId: '62',
            telegramAccessHash: '1',
            username: 'imported',
            firstName: 'Other',
            lastName: null,
            photoUrl: null,
          },
          telegramDialogId: '62',
          unreadCount: 0,
          lastMessage: null,
        },
      ],
    });
    const imported = await prisma.telegramCrmPeer.findUniqueOrThrow({
      where: {
        workspaceId_telegramUserId: { workspaceId, telegramUserId: '62' },
      },
    });
    expect(imported.contactId).toBeTruthy();
    expect(imported.contactId).not.toBe(card.id);
  });

  it('attaches a peer while an import updates the same peer and card', async () => {
    const card = await prisma.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Concurrent' },
    });
    const peer = await prisma.telegramCrmPeer.create({
      data: { workspaceId, telegramUserId: '71' },
    });
    let peerLocked!: () => void;
    const ready = new Promise<void>((resolve) => {
      peerLocked = resolve;
    });
    const importing = prisma.$transaction(async (tx) => {
      await tx.telegramCrmPeer.update({
        where: { id: peer.id },
        data: { firstName: 'Imported' },
      });
      peerLocked();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.telegramAdvertiser.update({
        where: { id: card.id },
        data: { displayName: 'Imported' },
      });
    });
    await ready;
    const service = new TelegramCrmPeerService(
      prisma as never,
      { require: jest.fn().mockResolvedValue({ workspaceId }) } as never,
    );
    await Promise.all([
      importing,
      service.upsert(
        userId,
        { telegramUserId: '71', contactId: card.id },
        { manualAttach: true },
      ),
    ]);
    expect(
      (
        await prisma.telegramCrmPeer.findUniqueOrThrow({
          where: { id: peer.id },
        })
      ).contactId,
    ).toBe(card.id);
  });

  it('keeps peer and imported conversation on the same card during concurrent attachment', async () => {
    const candidate = await prisma.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Candidate', telegramUsername: 'race' },
    });
    const target = await prisma.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Target' },
    });
    const peer = await prisma.telegramCrmPeer.create({
      data: {
        workspaceId,
        telegramUserId: '81',
        isBot: false,
        username: 'race',
        firstName: 'Race',
      },
    });
    let pause!: () => void;
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => {
      pause = resolve;
    });
    const proceed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let reads = 0;
    const client = new Proxy(prisma, {
      get(targetClient, key) {
        if (key !== '$transaction') return Reflect.get(targetClient, key);
        return (run: (tx: unknown) => Promise<unknown>, options: object) =>
          targetClient.$transaction(
            (tx) =>
              run(
                new Proxy(tx, {
                  get(inner, field) {
                    if (field !== 'telegramCrmPeer')
                      return Reflect.get(inner, field);
                    return {
                      ...inner.telegramCrmPeer,
                      findMany: async (args: never) => {
                        const result =
                          await inner.telegramCrmPeer.findMany(args);
                        if (++reads === 3) {
                          pause();
                          await proceed;
                        }
                        return result;
                      },
                    };
                  },
                }),
              ),
            options,
          );
      },
    });
    const writer = new TelegramCrmDialogBatchWriter(
      client as never,
      new TelegramCrmMessageBatchWriter({
        emit: jest.fn(),
        observed: false,
      } as never),
    );
    const importing = writer.store({
      workspaceId,
      accountId,
      autoContact: { ownerMemberId: null, createdByUserId: userId },
      advanceCheckpoint: async () => {},
      dialogs: [
        {
          peer: {
            telegramUserId: '81',
            telegramAccessHash: '1',
            username: 'race',
            firstName: 'Race',
            lastName: null,
            photoUrl: null,
          },
          telegramDialogId: '81',
          unreadCount: 0,
          lastMessage: null,
        },
      ],
    });
    await ready;
    const service = new TelegramCrmPeerService(
      prisma as never,
      { require: jest.fn().mockResolvedValue({ workspaceId }) } as never,
    );
    let attached = false;
    const attaching = service
      .upsert(
        userId,
        { telegramUserId: '81', contactId: target.id },
        { manualAttach: true },
      )
      .then(() => {
        attached = true;
      });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(attached).toBe(false);
    } finally {
      resume();
    }
    await Promise.all([importing, attaching]);
    const conversation = await prisma.telegramCrmConversation.findFirstOrThrow({
      where: { workspaceId, telegramCrmPeerId: peer.id },
    });
    expect(conversation.contactId).toBe(target.id);
    expect(conversation.contactId).not.toBe(candidate.id);
    expect(
      (
        await prisma.telegramCrmPeer.findUniqueOrThrow({
          where: { id: peer.id },
        })
      ).contactId,
    ).toBe(target.id);
  });

  it('imports an existing dialog while manually attaching its peer without a deadlock', async () => {
    const card = await prisma.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Concurrent dialog' },
    });
    const peer = await prisma.telegramCrmPeer.create({
      data: {
        workspaceId,
        telegramUserId: '91',
        username: 'dialog91',
        firstName: 'Before',
      },
    });
    const messages = new TelegramCrmMessageBatchWriter({
      emit: jest.fn(),
      observed: false,
    } as never);
    const input = {
      workspaceId,
      accountId,
      advanceCheckpoint: async () => {},
      dialogs: [
        {
          peer: {
            telegramUserId: '91',
            telegramAccessHash: '1',
            username: 'dialog91',
            firstName: 'Before',
            lastName: null,
            photoUrl: null,
          },
          telegramDialogId: '91',
          unreadCount: 0,
          lastMessage: null,
        },
      ],
    };
    await new TelegramCrmDialogBatchWriter(prisma as never, messages).store(
      input,
    );
    let updated!: () => void;
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => {
      updated = resolve;
    });
    const proceed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const client = new Proxy(prisma, {
      get(targetClient, key) {
        if (key !== '$transaction') return Reflect.get(targetClient, key);
        return (run: (tx: unknown) => Promise<unknown>, options: object) =>
          targetClient.$transaction(
            (tx) =>
              run(
                new Proxy(tx, {
                  get(inner, field) {
                    if (field !== '$executeRaw')
                      return Reflect.get(inner, field);
                    return async (
                      ...args: Parameters<typeof inner.$executeRaw>
                    ) => {
                      const result = await inner.$executeRaw(...args);
                      updated();
                      await proceed;
                      return result;
                    };
                  },
                }),
              ),
            options,
          );
      },
    });
    const writer = new TelegramCrmDialogBatchWriter(client as never, messages);
    const importing = writer.store({
      ...input,
      dialogs: [
        {
          ...input.dialogs[0],
          peer: { ...input.dialogs[0].peer, firstName: 'After' },
        },
      ],
    });
    await ready;
    const service = new TelegramCrmPeerService(
      prisma as never,
      { require: jest.fn().mockResolvedValue({ workspaceId }) } as never,
    );
    const attaching = service.upsert(
      userId,
      { telegramUserId: '91', contactId: card.id },
      { manualAttach: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    resume();
    await Promise.all([importing, attaching]);
    expect(
      (
        await prisma.telegramCrmPeer.findUniqueOrThrow({
          where: { id: peer.id },
        })
      ).contactId,
    ).toBe(card.id);
  });
});
