import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Api, type TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { buildResolvedTelegramEntity } from '../../../test-support/telegram-test-builders';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelImportPolicyService } from './telegram-channel-import-policy.service';
import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { TelegramMixedChannelImportService } from './telegram-mixed-channel-import.service';
import { TelegramChannelImportService } from './telegram-channel-import.service';
import { TelegramChannelSchemaCompatibilityService } from './telegram-channel-schema-compatibility.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramPostGroupStore } from './telegram-post-group.store';
import { TelegramPublicChannelImportOperationsService } from './telegram-public-channel-import-operations.service';
import { PublicInfoAccountRateLimit } from './telegram-public-info-observation';
import { TelegramPublicChannelImportWorker } from './telegram-public-channel-import-worker.service';
import { TelegramPrivateChannelJoinJournalService } from './telegram-private-channel-join-journal.service';
import { TelegramPrivateChannelImportOperationsService } from './telegram-private-channel-import-operations.service';
import { TelegramPrivateChannelImportWorker } from './telegram-private-channel-import-worker.service';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration('Channel import identity in isolated PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let peerUserId: string;
  let sourceId: string;
  const encryption = new TokenEncryptionService(
    new ConfigService({
      BOT_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 71).toString('base64'),
    }),
  );

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error('Channel import tests require an isolated localhost DB');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });

  beforeEach(async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Isolated import workspace' },
    });
    workspaceId = workspace.id;
    const user = await db.user.create({
      data: {
        name: 'Channel import actor',
        email: `import-identity-${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    userId = user.id;
    const peer = await db.user.create({
      data: {
        name: 'Another workspace member',
        email: `import-identity-${randomUUID()}@example.invalid`,
        passwordHash: 'unusable-test-fixture',
      },
    });
    peerUserId = peer.id;
    await db.workspaceMember.create({
      data: { workspaceId, userId: peerUserId, role: 'admin' },
    });
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    const source = await db.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        assignedMemberId: member.id,
        label: 'Synthetic Telegram connection',
        status: 'connected',
        apiId: '1',
        apiHashEncrypted: 'fixture',
        apiHashIv: 'fixture',
        apiHashAuthTag: 'fixture',
        sessionEncrypted: 'fixture',
        sessionIv: 'fixture',
        sessionAuthTag: 'fixture',
      },
    });
    sourceId = source.id;
  });

  afterEach(async () => {
    await db.telegramPrivateChannelImportOperation.deleteMany({
      where: { workspaceId },
    });
    await db.telegramPrivateChannelJoinJournal.deleteMany({
      where: { workspaceId },
    });
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: { in: [userId, peerUserId] } } });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  function importer(
    client: PrismaClient,
    readEntity: () => Promise<ReturnType<typeof buildResolvedTelegramEntity>>,
    privateTransport?: TelegramMtprotoClient,
  ) {
    const prisma = client as never;
    const workspace = new WorkspaceService(
      prisma,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': workspaceId },
      } as never,
    );
    const support = new TelegramChannelsSupportService(
      workspace,
      {} as never,
      {} as never,
    );
    const transport = (privateTransport ?? {
      getPublicChannelInfo: readEntity,
      findAccessibleChannelInfoByTitle: readEntity,
    }) as never;
    const sources = new TelegramSourceAccessService(prisma);
    const access = new TelegramChannelAccessService(
      prisma,
      { decrypt: () => 'synthetic-transport-fixture' } as never,
      transport,
      sources,
      {} as never,
      {} as never,
      {} as never,
      support,
    );
    const catalog = {
      findOne: (_actor: string, id: string) =>
        client.telegramChannel.findFirstOrThrow({ where: { id, workspaceId } }),
    } as never;
    const compatibility = new TelegramChannelSchemaCompatibilityService(prisma);
    const policy = new TelegramChannelImportPolicyService(
      prisma,
      compatibility,
      support,
    );
    const preparation = new TelegramChannelImportPreparationService(
      prisma,
      transport,
      support,
      access,
      catalog,
      {} as never,
      {} as never,
      {} as never,
      new TelegramPrivateChannelJoinJournalService(prisma, encryption),
    );
    const groups = new TelegramPostGroupStore(
      prisma,
      compatibility,
      new TelegramManagedPostGroupPresentationService(prisma),
    );
    return new TelegramChannelImportService(
      prisma,
      transport,
      sources,
      support,
      access,
      policy,
      catalog,
      {} as never,
      {} as never,
      {} as never,
      preparation,
      groups,
    );
  }

  function privateJob(
    client: PrismaClient,
    send: (request: Api.AnyRequest) => Promise<unknown>,
  ) {
    const transport = new TelegramMtprotoClient();
    jest.spyOn(transport, 'createClient').mockResolvedValue({
      _sender: { send },
      invoke: jest.fn().mockResolvedValue({ fullChat: {} }),
    } as unknown as TelegramClient);
    jest.spyOn(transport, 'closeClient').mockResolvedValue();
    const channelImporter = importer(
      client,
      () => Promise.reject(new Error('Unexpected public lookup')),
      transport,
    );
    const runInitialImportBackfillStage = jest.fn();
    const worker = new TelegramPrivateChannelImportWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: (token:unknown) => Promise.resolve(token === TelegramChannelImportPreparationService ? {runInitialImportBackfillStage} : channelImporter),
      } as never,
      encryption,
    );
    jest.spyOn(worker, 'wake').mockImplementation(() => undefined);
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': workspaceId },
      } as never,
    );
    return {
      worker,
      runInitialImportBackfillStage,
      operations: new TelegramPrivateChannelImportOperationsService(
        client as never,
        workspace,
        encryption,
        worker,
      ),
    };
  }

  it('resumes a private operation after approval without sending another join or exposing its invite', async () => {
    const identity = randomInt(100_000, 900_000);
    const hash = randomBytes(16).toString('base64url');
    let approved = false;
    await db.telegramUserAccountIntegration.update({
      where: { id: sourceId },
      data: { telegramUserId: String(identity) },
    });
    const chat = new Api.Channel({
      id: returnBigInt('184997107'),
      date: 0,
      title: 'Private background import fixture',
      photo: new Api.ChatPhotoEmpty(),
      creator: true,
      broadcast: true,
    });
    const send = jest.fn(async (request: Api.AnyRequest): Promise<unknown> => {
      if (request instanceof Api.users.GetUsers)
        return [new Api.User({ id: returnBigInt(identity), self: true })];
      if (request instanceof Api.messages.CheckChatInvite)
        return approved
          ? new Api.ChatInviteAlready({ chat })
          : new Api.ChatInvite({
              title: chat.title,
              photo: new Api.PhotoEmpty({ id: returnBigInt(0) }),
              participantsCount: 0,
              color: 0,
              requestNeeded: true,
              channel: true,
            });
      if (!(request instanceof Api.messages.ImportChatInvite))
        throw new Error('Unexpected request in the synthetic sender');
      expect(
        await db.telegramPrivateChannelJoinJournal.findFirst({
          where: { workspaceId },
        }),
      ).toMatchObject({ phase: 'STARTED' });
      throw new Error('INVITE_REQUEST_SENT');
    });
    const started = privateJob(db, send);
    const clientCommandId = `${Date.now()}:${randomUUID()}`;
    const accepted = await started.operations.admit(userId, {
      clientCommandId,
      input: `https://t.me/+${hash}`,
      initialSync:true,
    });
    expect(accepted).toMatchObject({ status: 'PENDING', canCancel: true });
    expect(JSON.stringify(accepted)).not.toContain(hash);
    expect(send).not.toHaveBeenCalled();
    expect(
      await started.operations.admit(userId, {
        clientCommandId,
        input: `https://t.me/joinchat/${hash}`,
        initialSync:true,
      }),
    ).toEqual(accepted);
    await expect(
      started.operations.detail(peerUserId, accepted.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    const saved =
      await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
        where: { id: accepted.id },
      });
    expect(saved.inviteEncrypted).toBeTruthy();
    expect(JSON.stringify(saved)).not.toContain(hash);
    expect(await started.worker.processNext()).toBe(true);

    const resumed = privateJob(second, send);
    expect(await resumed.operations.list(userId)).toEqual([
      expect.objectContaining({
        id: accepted.id,
        status: 'AWAITING_APPROVAL',
        canCancel: false,
      }),
    ]);
    expect(await resumed.worker.processNext()).toBe(false);
    expect(await resumed.operations.check(userId, accepted.id)).toMatchObject({
      status: 'PENDING',
      canCancel: false,
    });
    expect(await resumed.operations.cancel(userId, accepted.id)).toMatchObject({
      status: 'PENDING',
      canCancel: false,
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.operations.detail(userId, accepted.id)).toMatchObject({
      status: 'AWAITING_APPROVAL',
    });

    approved = true;
    await resumed.operations.check(userId, accepted.id);
    expect(await resumed.worker.processNext()).toBe(true);
    const imported = await resumed.operations.detail(userId,accepted.id);
    expect(imported).toMatchObject({status:'PENDING',channelId:expect.any(String),initialSync:{stage:'INVITES'},canCancel:true});
    const admitted = await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({where:{id:accepted.id}});
    expect(admitted).toMatchObject({inviteEncrypted:null,inviteIv:null,inviteAuthTag:null,channelId:imported.channelId,initialSync:expect.objectContaining({accountId:sourceId,telegramUserId:String(identity)})});
    const stages = privateJob(db,send);
    stages.runInitialImportBackfillStage.mockImplementation((...args:Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>)=>completeInitialStage(db,...args));
    for(let i=0;i<5;i++)expect(await stages.worker.processNext()).toBe(true);
    const done=await stages.operations.detail(userId,accepted.id);
    expect(done).toMatchObject({status:'SUCCESS',channelId:imported.channelId,initialSyncResult:'SUCCESS'});
    expect(stages.runInitialImportBackfillStage.mock.calls.map(([stage])=>stage)).toEqual(['INVITES','HISTORY','METRICS','OLDER_METRICS','BROADCAST_STATS']);
    expect(done.initialSync).toBeUndefined();
    expect(await stages.operations.admit(userId,{clientCommandId,input:`https://t.me/+${hash}`,initialSync:true})).toEqual(done);
    await expect(stages.operations.admit(userId,{clientCommandId,input:`https://t.me/+${hash}`})).rejects.toMatchObject({status:409});
    expect(
      await db.telegramChannel.count({
        where: { workspaceId, telegramChatId: chat.id.toString() },
      }),
    ).toBe(1);
    expect(
      await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
        where: { id: accepted.id },
      }),
    ).toMatchObject({
      inviteEncrypted: null,
      inviteIv: null,
      inviteAuthTag: null,
      claimToken: null,
    });
    expect(
      send.mock.calls.filter(
        ([rpc]) => rpc instanceof Api.messages.ImportChatInvite,
      ),
    ).toHaveLength(1);
  });

  it('cancels a running private initial snapshot without repeating membership or removing the imported channel', async () => {
    const identity = randomInt(100000,900000);
    await db.telegramUserAccountIntegration.update({where:{id:sourceId},data:{telegramUserId:String(identity)}});
    const chat=new Api.Channel({id:returnBigInt('184997119'),date:0,title:'Private initial cancel fixture',photo:new Api.ChatPhotoEmpty(),creator:true,broadcast:true});
    const send=jest.fn(async(request:Api.AnyRequest):Promise<unknown>=>{
      if(request instanceof Api.users.GetUsers)return [new Api.User({id:returnBigInt(identity),self:true})];
      if(request instanceof Api.messages.CheckChatInvite)return new Api.ChatInviteAlready({chat});
      throw new Error('Unexpected synthetic remote call');
    });
    const first=privateJob(db,send);
    const accepted=await first.operations.admit(userId,{clientCommandId:`${Date.now()}:${randomUUID()}`,input:`https://t.me/+${randomBytes(16).toString('base64url')}`,initialSync:true});
    await first.worker.processNext();
    const channel=(await first.operations.detail(userId,accepted.id)).channelId!;
    let entered!:()=>void;let release!:()=>void;
    const started=new Promise<void>(resolve=>{entered=resolve;});
    const hold=new Promise<void>(resolve=>{release=resolve;});
    const resumed=privateJob(second,send);
    resumed.runInitialImportBackfillStage.mockImplementation(async(...args:Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>)=>{
      const [_stage,params,,,,,execution]=args;
      await execution!.beforeRemote(params.accountId);
      entered();await hold;
      await second.$transaction(async tx=>{
        await execution!.assertLive(tx,params.accountId);
        await tx.telegramInviteLink.create({data:{workspaceId,telegramChannelId:channel,name:'Late fixture',url:`https://t.me/+${randomUUID()}`}});
        await execution!.onCommitted(tx,{processedLinks:1,importedLinks:1,updatedLinks:0},false);
      });
      return {success:true};
    });
    const running=resumed.worker.processNext();await started;
    expect(await first.operations.cancel(userId,accepted.id)).toMatchObject({status:'CANCELLED',channelId:channel,initialSyncResult:'CANCELLED'});
    release();await running;
    expect(await db.telegramInviteLink.count({where:{workspaceId}})).toBe(0);
    expect(await db.telegramChannel.count({where:{id:channel,workspaceId}})).toBe(1);
    expect(send.mock.calls.filter(([rpc])=>rpc instanceof Api.messages.CheckChatInvite)).toHaveLength(1);
    expect(await resumed.worker.processNext()).toBe(false);
  });

  it('retains the private channel when its exact source identity changes during initial sync', async () => {
    const identity = randomInt(100000,900000);
    await db.telegramUserAccountIntegration.update({where:{id:sourceId},data:{telegramUserId:String(identity)}});
    const chat=new Api.Channel({id:returnBigInt('184997120'),date:0,title:'Private source changed fixture',photo:new Api.ChatPhotoEmpty(),creator:true,broadcast:true});
    const send=jest.fn(async(request:Api.AnyRequest):Promise<unknown>=>{
      if(request instanceof Api.users.GetUsers)return [new Api.User({id:returnBigInt(identity),self:true})];
      if(request instanceof Api.messages.CheckChatInvite)return new Api.ChatInviteAlready({chat});
      throw new Error('Unexpected synthetic remote call');
    });
    const first=privateJob(db,send);
    const admitted=await first.operations.admit(userId,{clientCommandId:`${Date.now()}:${randomUUID()}`,input:`https://t.me/+${randomBytes(16).toString('base64url')}`,initialSync:true});
    await first.worker.processNext();
    const channel=(await first.operations.detail(userId,admitted.id)).channelId!;
    await db.telegramUserAccountIntegration.update({where:{id:sourceId},data:{telegramUserId:String(identity+1)}});
    const restarted=privateJob(second,send);
    const read=jest.fn();
    restarted.runInitialImportBackfillStage.mockImplementation(async(...args:Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>)=>{
      const [_stage,params,,,,,execution]=args;
      await execution!.beforeRemote(params.accountId);
      read();return {success:true};
    });
    await restarted.worker.processNext();
    expect(await restarted.operations.detail(userId,admitted.id)).toMatchObject({status:'SUCCESS',channelId:channel,initialSyncResult:'FAILED'});
    expect(read).not.toHaveBeenCalled();
    expect(send.mock.calls.filter(([rpc])=>rpc instanceof Api.messages.CheckChatInvite)).toHaveLength(1);
    expect(await db.telegramChannel.count({where:{id:channel,workspaceId}})).toBe(1);
  });

  it('cancels a queued private operation and forgets its capability before any Telegram read', async () => {
    const send = jest.fn<Promise<unknown>, [Api.AnyRequest]>();
    const { operations, worker } = privateJob(db, send);
    const command = {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      input: `https://t.me/+${randomBytes(16).toString('base64url')}`,
    };
    const accepted = await operations.admit(userId, command);
    await expect(
      operations.admit(userId, {
        ...command,
        input: `https://t.me/+${randomBytes(16).toString('base64url')}`,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await operations.cancel(userId, accepted.id)).toMatchObject({
      status: 'CANCELLED',
      canCancel: false,
    });
    expect(await worker.processNext()).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(
      await db.telegramPrivateChannelImportOperation.findUniqueOrThrow({
        where: { id: accepted.id },
      }),
    ).toMatchObject({
      inviteEncrypted: null,
      inviteIv: null,
      inviteAuthTag: null,
    });
  });

  it('refuses private admission for unrelated URLs and mixed input before storing a manifest', async () => {
    const send = jest.fn<Promise<unknown>, [Api.AnyRequest]>();
    const { operations, worker } = privateJob(db, send);
    const hash = `Ab${randomBytes(16).toString('base64url')}`;
    const input = `https://t.me/+${hash}`;
    const clientCommandId = `${Date.now()}:${randomUUID()}`;
    for (const invalid of [
      `https://other.invalid/${input}`,
      `${input}/suffix`,
      `${input}\n${input}`,
      `${input}?unexpected=1`,
    ]) {
      await expect(
        operations.admit(userId, { clientCommandId, input: invalid }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(await operations.list(userId)).toEqual([]);
    expect(await worker.processNext()).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await expect(
      operations.admit(userId, { clientCommandId, input }),
    ).resolves.toMatchObject({ status: 'PENDING' });
    await expect(
      operations.admit(userId, {
        clientCommandId,
        input: `https://t.me/+${hash.toLowerCase()}`,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('keeps duplicate historical channels separate after exact private membership is observed', async () => {
    const identity = randomInt(100_000, 900_000);
    const chat = new Api.Channel({
      id: returnBigInt('184997109'),
      date: 0,
      title: 'Private duplicate fixture',
      photo: new Api.ChatPhotoEmpty(),
      creator: true,
      broadcast: true,
    });
    await db.telegramUserAccountIntegration.update({
      where: { id: sourceId },
      data: { telegramUserId: String(identity) },
    });
    await db.telegramChannel.createMany({
      data: [
        {
          workspaceId,
          telegramChatId: chat.id.toString(),
          title: 'One historical row',
        },
        {
          workspaceId,
          telegramChatId: `-100${chat.id}`,
          title: 'Another historical row',
        },
      ],
    });
    const send = jest.fn((request: Api.AnyRequest): Promise<unknown> => {
      if (request instanceof Api.users.GetUsers)
        return Promise.resolve([
          new Api.User({ id: returnBigInt(identity), self: true }),
        ]);
      if (request instanceof Api.messages.CheckChatInvite)
        return Promise.resolve(new Api.ChatInviteAlready({ chat }));
      return Promise.reject(
        new Error('Unexpected request in the synthetic sender'),
      );
    });
    const { operations, worker } = privateJob(db, send);
    const accepted = await operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      input: `https://t.me/+${randomBytes(16).toString('base64url')}`,
    });
    expect(await worker.processNext()).toBe(true);
    expect(await operations.detail(userId, accepted.id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'DUPLICATE_IDENTITY',
    });
    expect(
      await db.telegramChannel.findMany({
        where: { workspaceId },
        orderBy: { telegramChatId: 'asc' },
        select: { telegramChatId: true, isActive: true },
      }),
    ).toEqual([
      { telegramChatId: `-100${chat.id}`, isActive: true },
      { telegramChatId: chat.id.toString(), isActive: true },
    ]);
    expect(await db.postGroup.count({ where: { workspaceId } })).toBe(0);
    expect(send.mock.calls.map(([rpc]) => rpc.className)).toEqual([
      'users.GetUsers',
      'messages.CheckChatInvite',
    ]);
  });

  it.each(['before', 'after'] as const)(
    'fences an expired worker %s its private Telegram join',
    async (timing) => {
      const identity = randomInt(100_000, 900_000);
      const hash = randomBytes(16).toString('base64url');
      await db.telegramUserAccountIntegration.update({
        where: { id: sourceId },
        data: { telegramUserId: String(identity) },
      });
      let joined = false;
      let expired = false;
      const expire = async () => {
        expired = true;
        await db.telegramPrivateChannelImportOperation.updateMany({
          where: { workspaceId, status: 'RUNNING' },
          data: { dueAt: new Date(Date.now() - 1_000) },
        });
      };
      const chat = new Api.Channel({
        id: returnBigInt('184997108'),
        date: 0,
        title: 'Private lease fixture',
        photo: new Api.ChatPhotoEmpty(),
        creator: true,
        broadcast: true,
      });
      const send = jest.fn(
        async (request: Api.AnyRequest): Promise<unknown> => {
          if (request instanceof Api.users.GetUsers)
            return [new Api.User({ id: returnBigInt(identity), self: true })];
          if (request instanceof Api.messages.CheckChatInvite) {
            if (!expired && timing === 'before') await expire();
            return joined
              ? new Api.ChatInviteAlready({ chat })
              : new Api.ChatInvite({
                  title: chat.title,
                  photo: new Api.PhotoEmpty({ id: returnBigInt(0) }),
                  participantsCount: 0,
                  color: 0,
                  channel: true,
                });
          }
          if (!(request instanceof Api.messages.ImportChatInvite))
            throw new Error('Unexpected request in the synthetic sender');
          if (!expired && timing === 'after') await expire();
          joined = true;
          return {};
        },
      );
      const origin = privateJob(db, send);
      const accepted = await origin.operations.admit(userId, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        input: `https://t.me/+${hash}`,
      });
      expect(await origin.worker.processNext()).toBe(true);
      expect(await origin.operations.detail(userId, accepted.id)).toMatchObject(
        { status: 'RUNNING' },
      );
      expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(
        0,
      );
      expect(
        await db.telegramPrivateChannelJoinJournal.count({
          where: { workspaceId },
        }),
      ).toBe(timing === 'before' ? 0 : 1);
      const successor = privateJob(second, send);
      expect(await successor.worker.processNext()).toBe(true);
      expect(
        await successor.operations.detail(userId, accepted.id),
      ).toMatchObject({ status: 'SUCCESS' });
      expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(
        1,
      );
      expect(
        send.mock.calls.filter(
          ([rpc]) => rpc instanceof Api.messages.ImportChatInvite,
        ),
      ).toHaveLength(1);
    },
  );

  it('resumes a lost private join result across single and batch imports without another Telegram write', async () => {
    const inviteHash = randomBytes(16).toString('base64url');
    const input = `https://t.me/+${inviteHash}`;
    const originalIdentity = String(randomInt(100_000, 900_000));
    let activeIdentity = originalIdentity;
    let membershipVisible = false;
    const updateIdentity = (telegramUserId: string) =>
      db.telegramUserAccountIntegration.update({
        where: { id: sourceId },
        data: { telegramUserId },
      });
    await updateIdentity(activeIdentity);
    const channel = new Api.Channel({
      id: returnBigInt('184997106'),
      date: 0,
      title: 'Private import fixture',
      photo: new Api.ChatPhotoEmpty(),
      creator: true,
      broadcast: true,
    });
    const send = jest.fn(async (request: Api.AnyRequest): Promise<unknown> => {
      if (request instanceof Api.users.GetUsers)
        return [new Api.User({ id: returnBigInt(activeIdentity), self: true })];
      if (request instanceof Api.messages.CheckChatInvite)
        return membershipVisible
          ? new Api.ChatInviteAlready({ chat: channel })
          : new Api.ChatInvite({
              title: channel.title,
              channel: true,
              requestNeeded: true,
              broadcast: true,
              photo: new Api.PhotoEmpty({ id: returnBigInt(0) }),
              participantsCount: 0,
              color: 0,
            });
      if (!(request instanceof Api.messages.ImportChatInvite))
        throw new Error('Unexpected request in the synthetic sender');
      expect(
        await db.telegramPrivateChannelJoinJournal.findFirst({
          where: { workspaceId },
        }),
      ).toMatchObject({ phase: 'STARTED', telegramUserId: originalIdentity });
      throw new Error('RPC_CALL_FAIL');
    });
    const importWith = (connection: PrismaClient) => {
      const transport = new TelegramMtprotoClient();
      jest.spyOn(transport, 'createClient').mockResolvedValue({
        _sender: { send },
        invoke: jest.fn().mockResolvedValue({ fullChat: {} }),
      } as unknown as TelegramClient);
      jest.spyOn(transport, 'closeClient').mockResolvedValue();
      return importer(
        connection,
        () => Promise.reject(new Error('Unexpected public lookup')),
        transport,
      );
    };
    const first = importWith(db);
    const resumed = importWith(second);
    await expect(first.importChannel(userId, { input })).rejects.toMatchObject({
      response: { code: 'TELEGRAM_PRIVATE_INVITE_OUTCOME_UNKNOWN' },
    });
    await expect(
      resumed.importChannels(userId, [input]),
    ).resolves.toMatchObject({
      channels: [],
      failures: [
        expect.objectContaining({
          error: expect.stringMatching(/not confirmed membership/),
        }),
      ],
    });
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(0);

    activeIdentity = String(Number(originalIdentity) + 1);
    await updateIdentity(activeIdentity);
    await expect(
      resumed.importChannel(userId, { input }),
    ).rejects.toMatchObject({
      message: 'Reconnect the Telegram account used for this private invite.',
    });
    activeIdentity = originalIdentity;
    await updateIdentity(activeIdentity);
    membershipVisible = true;
    await expect(
      resumed.importChannels(userId, [input]),
    ).resolves.toMatchObject({
      channels: [{ telegramChatId: channel.id.toString() }],
      failures: [],
    });
    expect(
      send.mock.calls.filter(
        ([rpc]) => rpc instanceof Api.messages.ImportChatInvite,
      ),
    ).toHaveLength(1);
    expect(
      await db.telegramPrivateChannelJoinJournal.findMany({
        where: { workspaceId },
        select: { phase: true, telegramChatId: true, claimToken: true },
      }),
    ).toEqual([
      {
        phase: 'CONFIRMED',
        telegramChatId: channel.id.toString(),
        claimToken: null,
      },
    ]);
  });

  it('keeps an existing different Telegram identity separate when its username is reused', async () => {
    const old = await db.telegramChannel.create({
      data: {
        workspaceId,
        title: 'Earlier identity',
        username: 'reused_public_name',
        telegramChatId: '184900001',
      },
    });
    await db.telegramChannelAdminLink.create({
      data: {
        workspaceId,
        telegramChannelId: old.id,
        telegramUserAccountIntegrationId: sourceId,
      },
    });
    const info = buildResolvedTelegramEntity({
      telegramChatId: '184900002',
      username: 'reused_public_name',
      title: 'Current identity',
      isCreator: false,
      adminRights: null,
    });
    const options = { runInitialSync: false };
    await expect(
      importer(db, async () => info).importChannel(
        userId,
        { input: '@reused_public_name' },
        undefined,
        options,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const imported = await importer(db, async () => ({
      ...info,
      isCreator: true,
    })).importChannel(
      userId,
      { input: '@reused_public_name' },
      undefined,
      options,
    );
    expect(imported.id).not.toBe(old.id);
    expect(
      await db.telegramChannel.findUnique({ where: { id: old.id } }),
    ).toMatchObject({ telegramChatId: '184900001', title: 'Earlier identity' });
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(2);
  });

  it('serializes competing imports for differently formatted forms of the same chat ID', async () => {
    let arrivals = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const info = (telegramChatId: string) => async () => {
      if (++arrivals === 2) release();
      await bothRead;
      return buildResolvedTelegramEntity({
        telegramChatId,
        username: 'same_public_channel',
        title: 'Resolved channel',
        isCreator: true,
      });
    };
    const options = { runInitialSync: false };
    const [left, right] = await Promise.all([
      importer(db, info('184900003')).importChannel(
        userId,
        { input: '@same_public_channel' },
        undefined,
        options,
      ),
      importer(second, info('-100184900003')).importChannel(
        userId,
        { input: '@same_public_channel' },
        undefined,
        options,
      ),
    ]);
    expect(left.id).toBe(right.id);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
    expect(
      await db.postGroup.count({
        where: { workspaceId, telegramChannelId: left.id, isSystem: true },
      }),
    ).toBeGreaterThan(0);
  });

  function durable(
    client: PrismaClient,
    readEntity: () => Promise<ReturnType<typeof buildResolvedTelegramEntity>>,
  ) {
    const channelImporter = importer(client, readEntity);
    const runInitialImportBackfillStage = jest.fn().mockResolvedValue({ success: true });
    const worker = new TelegramPublicChannelImportWorker(
      client as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: (target: unknown) => {
          if (target === TelegramChannelImportPreparationService)
            return Promise.resolve({ runInitialImportBackfillStage });
          if (target !== TelegramChannelImportService)
            throw new Error('Unexpected public import worker provider');
          return Promise.resolve(channelImporter);
        },
      } as never,
    );
    jest.spyOn(worker, 'wake').mockImplementation(() => undefined);
    const workspace = new WorkspaceService(
      client as never,
      new RequestContextService(),
      {
        headers: { 'x-workspace-id': workspaceId },
      } as never,
    );
    const operations = new TelegramPublicChannelImportOperationsService(
      client as never,
      workspace,
      worker,
    );
    return { worker, operations, channelImporter, runInitialImportBackfillStage };
  }

  async function completeInitialStage(client: PrismaClient, ...args: Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>) {
    const [stage, params, stats, _chatId, metrics, history, invites] = args;
    if (stage === 'OLDER_METRICS') return {success:true};
    await client.$transaction(async tx => {
      if (stage === 'INVITES') {
        await invites!.assertLive(tx, params.accountId);
        await invites!.onChunkCommitted(tx, {processedLinks:7,importedLinks:7,updatedLinks:0});
        await invites!.onCommitted(tx, {processedLinks:7,importedLinks:7,updatedLinks:0}, false);
      } else if (stage === 'HISTORY') {
        await history!.assertLive(tx, params.accountId);
        await history!.onChunkCommitted(tx, 5);
        await history!.onCommitted(tx, 5);
      } else if (stage === 'METRICS') {
        await metrics!.assertLive(tx, params.accountId);
        await metrics!.onCommitted(tx, {processedPosts:1,changedPosts:1,snapshotsCreated:1,imageUrlsUpdated:0,imageUrlsFailed:0});
      } else {
        await stats!.assertLive(tx);
        await stats!.onCommitted(tx, {accepted:true,available:true,observedAt:new Date(),snapshot:null,pointsUpserted:0} as never);
      }
    });
    return {success:true};
  }

  function mixed(client: PrismaClient, publicWorker: TelegramPublicChannelImportWorker, privateWorker: TelegramPrivateChannelImportWorker) {
    const workspace = new WorkspaceService(client as never, new RequestContextService(), { headers: { 'x-workspace-id': workspaceId } } as never);
    return new TelegramMixedChannelImportService(client as never, workspace, encryption, publicWorker, privateWorker);
  }

  it('atomically admits a mixed batch and restores approval without repeating a private join', async () => {
    const identity = randomInt(100_000, 900_000);
    const hash = randomBytes(16).toString('base64url');
    await db.telegramUserAccountIntegration.update({ where: { id: sourceId }, data: { telegramUserId: String(identity) } });
    let approved = false;
    const chat = new Api.Channel({ id: returnBigInt('184997113'), date: 0, title: 'Mixed private fixture', photo: new Api.ChatPhotoEmpty(), creator: true, broadcast: true });
    const send = jest.fn(async (request: Api.AnyRequest): Promise<unknown> => {
      if (request instanceof Api.users.GetUsers) return [new Api.User({ id: returnBigInt(identity), self: true })];
      if (request instanceof Api.messages.CheckChatInvite) return approved ? new Api.ChatInviteAlready({ chat }) : new Api.ChatInvite({
        title: chat.title, photo: new Api.PhotoEmpty({ id: returnBigInt(0) }), participantsCount: 0, color: 0, requestNeeded: true, channel: true,
      });
      if (request instanceof Api.messages.ImportChatInvite) throw new Error('INVITE_REQUEST_SENT');
      throw new Error('Unexpected fixture request');
    });
    const resolve = jest.fn(async () => buildResolvedTelegramEntity({ telegramChatId: '184900011', username: 'mixed_public_fixture', isCreator: true }));
    const firstPublic = durable(db, resolve);
    const firstPrivate = privateJob(db, send);
    const resumedPublic = durable(second, resolve);
    const resumedPrivate = privateJob(second, send);
    const first = mixed(db, firstPublic.worker, firstPrivate.worker);
    const resumed = mixed(second, resumedPublic.worker, resumedPrivate.worker);
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: ['@mixed_public_fixture', `https://t.me/+${hash}`] };
    const [accepted, replay] = await Promise.all([first.admit(userId, input), resumed.admit(userId, {
      ...input, inputs: ['https://t.me/mixed_public_fixture', `https://telegram.me/joinchat/${hash}`],
    })]);
    expect(replay.id).toBe(accepted.id);
    expect(accepted).toMatchObject({ total: 2, status: 'PENDING', completed: 0, privateImports: [{ index: 2, status: 'PENDING' }] });
    expect(JSON.stringify(accepted)).not.toContain(hash);
    await expect(resumed.detail(peerUserId, accepted.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await db.telegramPublicChannelImportOperation.count({ where: { mixedImportId: accepted.id } })).toBe(1);
    expect(await db.telegramPrivateChannelImportOperation.count({ where: { mixedImportId: accepted.id } })).toBe(1);
    expect(await firstPublic.worker.processNext()).toBe(true);
    expect(await resumedPrivate.worker.processNext()).toBe(true);
    const waiting = await resumed.detail(userId, accepted.id);
    expect(waiting).toMatchObject({ status: 'RUNNING', completed: 1, privateImports: [{ status: 'AWAITING_APPROVAL' }], publicImport: { status: 'SUCCESS' } });
    expect(await resumed.list(userId)).toEqual([waiting]);
    expect(await resumedPublic.operations.list(userId)).toEqual([]);
    expect(await resumedPrivate.operations.list(userId)).toEqual([]);
    approved = true;
    await resumedPrivate.operations.check(userId, waiting.privateImports[0].id);
    expect(await resumedPrivate.worker.processNext()).toBe(true);
    const result = await first.detail(userId, accepted.id);
    expect(result).toMatchObject({ status: 'SUCCESS', completed: 2, privateImports: [{ status: 'SUCCESS' }], publicImport: { status: 'SUCCESS' } });
    expect(send.mock.calls.filter(([request]) => request instanceof Api.messages.ImportChatInvite)).toHaveLength(1);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(2);
    expect(await resumed.admit(userId, input)).toEqual(result);
  });

  it('retires expired terminal mixed receipts together with their children, preserving open work', async () => {
    const publicJob = durable(db, async () => { throw new Error('Unexpected public read'); });
    const privateJobState = privateJob(db, async () => { throw new Error('Unexpected private call'); });
    const service = mixed(db, publicJob.worker, privateJobState.worker);
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: ['@mixed_retention_fixture', `https://t.me/+${randomBytes(16).toString('base64url')}`] };
    const old = await service.admit(userId, input);
    await service.cancel(userId, old.id);
    const expired = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    const expiredCommand = `${expired.getTime()}:${randomUUID()}`;
    await db.telegramMixedChannelImportOperation.update({ where: { id: old.id }, data: { createdAt: expired, updatedAt: expired, clientCommandId: expiredCommand } });
    await db.telegramPublicChannelImportOperation.updateMany({ where: { mixedImportId: old.id }, data: { updatedAt: expired } });
    await db.telegramPrivateChannelImportOperation.updateMany({ where: { mixedImportId: old.id }, data: { updatedAt: expired } });
    const open = await service.admit(userId, { ...input, clientCommandId: `${Date.now()}:${randomUUID()}` });
    await db.telegramMixedChannelImportOperation.update({ where: { id: open.id }, data: { createdAt: expired, updatedAt: expired } });
    await db.telegramPublicChannelImportOperation.updateMany({ where: { mixedImportId: open.id }, data: { updatedAt: expired } });
    await db.telegramPrivateChannelImportOperation.updateMany({ where: { mixedImportId: open.id }, data: { updatedAt: expired } });
    for (let index = 0; index < 20; index++) {
      const recent = await service.admit(userId, { ...input, clientCommandId: `${Date.now()}:${randomUUID()}` });
      await service.cancel(userId, recent.id);
    }
    expect(await db.telegramMixedChannelImportOperation.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await db.telegramPublicChannelImportOperation.findUnique({ where: { id: old.publicImport!.id } })).toBeNull();
    expect(await db.telegramPrivateChannelImportOperation.findUnique({ where: { id: old.privateImports[0].id } })).toBeNull();
    expect(await service.detail(userId, open.id)).toMatchObject({ status: 'PENDING' });
    await expect(service.admit(userId, { ...input, clientCommandId: expiredCommand })).rejects.toMatchObject({ status: 400, response: { code: 'TELEGRAM_MIXED_CHANNEL_IMPORT_COMMAND_EXPIRED' } });
    expect(await service.list(userId)).toHaveLength(20);
  });

  it('rolls back mixed admission when encrypting a private child fails and safely cancels pending children', async () => {
    const publicJob = durable(db, async () => { throw new Error('Unexpected public read'); });
    const privateJobState = privateJob(db, async () => { throw new Error('Unexpected private call'); });
    const service = mixed(db, publicJob.worker, privateJobState.worker);
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: ['@mixed_fixture', `https://t.me/+${randomBytes(16).toString('base64url')}`] };
    const encryptionFailure = jest.spyOn(encryption, 'encrypt').mockImplementationOnce(() => { throw new Error('Synthetic encryption failure'); });
    try { await expect(service.admit(userId, input)).rejects.toThrow('Synthetic encryption failure'); }
    finally { encryptionFailure.mockRestore(); }
    expect(await db.telegramMixedChannelImportOperation.count({ where: { workspaceId } })).toBe(0);
    expect(await db.telegramPublicChannelImportOperation.count({ where: { workspaceId } })).toBe(0);
    expect(await db.telegramPrivateChannelImportOperation.count({ where: { workspaceId } })).toBe(0);
    const accepted = await service.admit(userId, input);
    const result = await service.cancel(userId, accepted.id);
    expect(result).toMatchObject({ status: 'CANCELLED', privateImports: [{ status: 'CANCELLED' }], publicImport: { status: 'CANCELLED' } });
    expect(await db.telegramPrivateChannelImportOperation.findFirst({ where: { mixedImportId: accepted.id }, select: { inviteEncrypted: true, inviteIv: true, inviteAuthTag: true } })).toEqual({ inviteEncrypted: null, inviteIv: null, inviteAuthTag: null });
    expect(await publicJob.worker.processNext()).toBe(false);
    expect(await privateJobState.worker.processNext()).toBe(false);
  });

  it('checkpoints the initial synchronization after channel admission and resumes each stage on another worker', async () => {
    const resolve = jest.fn(async () => buildResolvedTelegramEntity({
      telegramChatId: '184900008', username: 'durable_initial_sync', isCreator: true,
    }));
    const first = durable(db, resolve);
    const resumed = durable(second, resolve);
    resumed.runInitialImportBackfillStage.mockImplementation(async (...args: Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>) => {
      const result = await completeInitialStage(second, ...args);
      if (args[0] === 'BROADCAST_STATS') throw new Error('Synthetic loss after final observation commit');
      return result;
    });
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: ['@durable_initial_sync'], initialSync: true };
    const accepted = await first.operations.admit(userId, input);
    expect(await first.worker.processNext()).toBe(true);
    const channel = await db.telegramChannel.findFirstOrThrow({ where: { workspaceId } });
    expect(await resumed.operations.detail(userId, accepted.id)).toMatchObject({
      status: 'PENDING', completed: 0, initialSync: { channelId: channel.id, stage: 'INVITES' },
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await first.operations.detail(userId, accepted.id)).toMatchObject({ initialSync: { stage: 'HISTORY', invitesProcessed:7 } });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await first.operations.detail(userId, accepted.id)).toMatchObject({ initialSync: { stage: 'METRICS', historyProcessed:5, invitesProcessed:7 } });
    for (let i = 0; i < 3; i++) expect(await resumed.worker.processNext()).toBe(true);
    const result = await resumed.operations.detail(userId, accepted.id);
    expect(result).toMatchObject({ status: 'SUCCESS', completed: 1, items: [
      { input: '@durable_initial_sync', status: 'IMPORTED', channelId: channel.id, initialSync: 'SUCCESS' },
    ] });
    expect(result.initialSync).toBeUndefined();
    expect(resumed.runInitialImportBackfillStage.mock.calls.map(([stage]) => stage)).toEqual(['INVITES', 'HISTORY', 'METRICS', 'OLDER_METRICS', 'BROADCAST_STATS']);
    expect(await first.operations.admit(userId, input)).toEqual(result);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('preserves an imported channel when initial synchronization is cancelled', async () => {
    const first = durable(db, async () => buildResolvedTelegramEntity({
      telegramChatId: '184900009', username: 'durable_cancel_initial_sync', isCreator: true,
    }));
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: ['@durable_cancel_initial_sync'], initialSync: true };
    const accepted = await first.operations.admit(userId, input);
    expect(await first.worker.processNext()).toBe(true);
    const channel = await db.telegramChannel.findFirstOrThrow({ where: { workspaceId } });
    const result = await first.operations.cancel(userId, accepted.id);
    expect(result).toMatchObject({ status: 'CANCELLED', completed: 1, items: [
      { status: 'IMPORTED', channelId: channel.id, initialSync: 'CANCELLED' },
    ] });
    expect(await first.worker.processNext()).toBe(false);
    expect(first.runInitialImportBackfillStage).not.toHaveBeenCalled();
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
  });

  it('rolls back a late initial invite projection after cancellation and retains the admitted channel', async () => {
    const fixture = durable(db, async () => buildResolvedTelegramEntity({ telegramChatId:'184900011',username:'durable_late_initial_sync',isCreator:true }));
    const accepted = await fixture.operations.admit(userId,{clientCommandId:`${Date.now()}:${randomUUID()}`,inputs:['@durable_late_initial_sync'],initialSync:true});
    await fixture.worker.processNext();
    const channel = await db.telegramChannel.findFirstOrThrow({where:{workspaceId}});
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve=>{entered=resolve;});
    const hold = new Promise<void>(resolve=>{release=resolve;});
    fixture.runInitialImportBackfillStage.mockImplementation(async (...args: Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>) => {
      const [stage, params,,,,,execution] = args;
      expect(stage).toBe('INVITES');
      await execution!.beforeRemote(params.accountId);
      entered(); await hold;
      await db.$transaction(async tx => {
        await execution!.assertLive(tx,params.accountId);
        await tx.telegramInviteLink.create({data:{workspaceId,telegramChannelId:channel.id,name:'Synthetic late invite',url:`https://t.me/+${randomUUID()}`}});
        await execution!.onCommitted(tx,{processedLinks:1,importedLinks:1,updatedLinks:0},false);
      });
      return {success:true};
    });
    const pending = fixture.worker.processNext();
    await started;
    const result = await fixture.operations.cancel(userId,accepted.id);
    expect(result).toMatchObject({status:'CANCELLED',items:[{channelId:channel.id,initialSync:'CANCELLED'}]});
    release(); await pending;
    expect(await db.telegramInviteLink.count({where:{workspaceId}})).toBe(0);
    expect(await db.telegramChannel.count({where:{workspaceId}})).toBe(1);
  });

  it('persists the exact account cooldown for initial invite FloodWait and refunds a pre-read defer', async () => {
    const identity = String(randomInt(100000,999999));
    await db.telegramUserAccountIntegration.update({where:{id:sourceId},data:{telegramUserId:identity}});
    const fixture = durable(db,async()=>buildResolvedTelegramEntity({telegramChatId:'184900012',username:'durable_initial_flood',isCreator:true}));
    const accepted = await fixture.operations.admit(userId,{clientCommandId:`${Date.now()}:${randomUUID()}`,inputs:['@durable_initial_flood'],initialSync:true});
    await fixture.worker.processNext();
    fixture.runInitialImportBackfillStage.mockImplementation(async (...args: Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>)=>{
      const [_stage,params,,,,,execution] = args;
      await execution!.beforeRemote(params.accountId);
      throw new PublicInfoAccountRateLimit(sourceId,identity,60_000);
    });
    await fixture.worker.processNext();
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({where:{id:sourceId}});
    const first = await db.telegramPublicChannelImportOperation.findUniqueOrThrow({where:{id:accepted.id}});
    expect(account.manualSyncRetryAfter!.getTime()).toBeGreaterThan(Date.now()+50_000);
    expect(first.dueAt!.getTime()).toBeGreaterThan(Date.now()+50_000);
    expect(first.attempts).toBe(1);
    await db.telegramPublicChannelImportOperation.update({where:{id:accepted.id},data:{dueAt:new Date(0)}});
    await fixture.worker.processNext();
    const deferred = await db.telegramPublicChannelImportOperation.findUniqueOrThrow({where:{id:accepted.id}});
    expect(deferred).toMatchObject({status:'PENDING',attempts:1,initialSync:expect.objectContaining({stage:'INVITES'})});
    expect(deferred.dueAt!.getTime()).toBeGreaterThanOrEqual(account.manualSyncRetryAfter!.getTime());
  });

  it('retains the committed channel after bounded initial synchronization failure', async () => {
    const resolve = jest.fn(async () => buildResolvedTelegramEntity({
      telegramChatId: '184900010', username: 'durable_failed_initial_sync', isCreator: true,
    }));
    const first = durable(db, resolve);
    const resumed = durable(second, resolve);
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: ['@durable_failed_initial_sync'], initialSync: true };
    const accepted = await first.operations.admit(userId, input);
    expect(await first.worker.processNext()).toBe(true);
    const channel = await db.telegramChannel.findFirstOrThrow({ where: { workspaceId } });
    resumed.runInitialImportBackfillStage.mockRejectedValue(new Error('Synthetic unavailable history'));
    for (let i = 0; i < 3; i++) {
      await db.telegramPublicChannelImportOperation.update({ where: { id: accepted.id }, data: { dueAt: new Date(0) } });
      expect(await resumed.worker.processNext()).toBe(true);
    }
    expect(await first.operations.detail(userId, accepted.id)).toMatchObject({initialSync:{stage:'HISTORY'}});
    resumed.runInitialImportBackfillStage.mockImplementation((...args: Parameters<TelegramChannelImportPreparationService['runInitialImportBackfillStage']>) => completeInitialStage(second,...args));
    for (let i=0;i<4;i++) expect(await resumed.worker.processNext()).toBe(true);
    const result = await first.operations.detail(userId, accepted.id);
    expect(result).toMatchObject({ status: 'PARTIAL', completed: 1, items: [
      { status: 'IMPORTED', channelId: channel.id, initialSync: 'FAILED' },
    ] });
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resumed.runInitialImportBackfillStage).toHaveBeenCalledTimes(7);
    expect(await resumed.operations.admit(userId, input)).toEqual(result);
  });

  it('admits a single exact title containing a leading plus as a public operation', async () => {
    const title = '+ Culture Weekly';
    const resolve = jest.fn(async () => buildResolvedTelegramEntity({
      telegramChatId: '184900007', username: 'durable_single_title', title, isCreator: true,
    }));
    const first = durable(db, resolve);
    const resumed = durable(second, resolve);
    const input = { clientCommandId: `${Date.now()}:${randomUUID()}`, inputs: [title] };
    const accepted = await first.operations.admit(userId, input);
    expect(accepted).toMatchObject({ status: 'PENDING', total: 1 });
    expect(await resumed.worker.processNext()).toBe(true);
    const completed = await first.operations.detail(userId, accepted.id);
    expect(completed).toMatchObject({ status: 'SUCCESS', completed: 1, items: [{ input: title, status: 'IMPORTED' }] });
    expect(await resumed.operations.admit(userId, input)).toEqual(completed);
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ titleQuery: title }));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
  });

  it('resumes a username and title batch on another worker after the first channel commit', async () => {
    const first = durable(db, async () =>
      buildResolvedTelegramEntity({
        telegramChatId: '184900004',
        username: 'durable_public_first',
        isCreator: true,
      }),
    );
    const title = 'Community news and events';
    const lookupTitle = jest.fn(async () =>
      buildResolvedTelegramEntity({
        telegramChatId: '184900005',
        username: 'durable_public_second',
        title,
        isCreator: true,
      }),
    );
    const resumed = durable(second, lookupTitle);
    const payload = {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@durable_public_first', title],
    };
    const accepted = await first.operations.admit(userId, payload);
    expect(accepted).toMatchObject({
      status: 'PENDING',
      completed: 0,
      total: 2,
    });
    expect(await first.worker.processNext()).toBe(true);
    expect(
      await resumed.operations.admit(userId, {
        ...payload,
        inputs: ['https://t.me/durable_public_first', title],
      }),
    ).toMatchObject({
      id: accepted.id,
      completed: 1,
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(lookupTitle).toHaveBeenCalledWith(
      expect.objectContaining({ titleQuery: title }),
    );
    expect(await first.worker.processNext()).toBe(false);

    const finished = await resumed.operations.detail(userId, accepted.id);
    expect(finished).toMatchObject({
      status: 'SUCCESS',
      completed: 2,
      total: 2,
      items: [{ status: 'IMPORTED' }, { status: 'IMPORTED' }],
    });
    const channels = await db.telegramChannel.findMany({
      where: { workspaceId },
      orderBy: { telegramChatId: 'asc' },
      select: { id: true },
    });
    expect(
      finished.items.map((row) => row.status === 'IMPORTED' && row.channelId),
    ).toEqual(channels.map((row) => row.id));
    expect(
      await db.telegramChannelSourceAccess.count({ where: { workspaceId } }),
    ).toBe(2);
  });

  it.each([
    'https://t.me/+synthetic_invite',
    'tg://join?invite=synthetic_invite',
    't.me/%2Bsynthetic_invite',
  ])('rejects private invite reference %s before resolving a Telegram entity', async (input) => {
    const read = jest.fn<
      Promise<ReturnType<typeof buildResolvedTelegramEntity>>,
      []
    >();
    const { operations, worker } = durable(db, read);
    await expect(
      operations.admit(userId, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        inputs: [input],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await worker.processNext()).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it('scopes public batch history and cancellation to the requesting member', async () => {
    const read = jest
      .fn<Promise<ReturnType<typeof buildResolvedTelegramEntity>>, []>()
      .mockResolvedValue(
        buildResolvedTelegramEntity({
          telegramChatId: '184900007',
          username: 'durable_public_cancelled',
          isCreator: true,
        }),
      );
    const { operations, worker } = durable(db, read);
    const operation = await operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@durable_public_cancelled', '@durable_public_unprocessed'],
    });
    expect(await worker.processNext()).toBe(true);
    expect(await operations.list(peerUserId)).toEqual([]);
    await expect(
      operations.cancel(peerUserId, operation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await operations.cancel(userId, operation.id)).toMatchObject({
      status: 'CANCELLED',
      completed: 1,
    });
    expect(await worker.processNext()).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
  });

  it('cannot leave a channel or access record when the batch claim expires before checkpoint', async () => {
    const read = async () =>
      buildResolvedTelegramEntity({
        telegramChatId: '184900006',
        username: 'durable_public_fenced',
        isCreator: true,
      });
    const first = durable(db, read);
    const resumed = durable(second, read);
    const operation = await first.operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@durable_public_fenced'],
    });
    const importPublic = first.channelImporter.importPublicChannel.bind(
      first.channelImporter,
    );
    jest
      .spyOn(first.channelImporter, 'importPublicChannel')
      .mockImplementationOnce((actor, input, options) =>
        importPublic(actor, input, {
          ...options,
          onImported: async (tx, channelId) => {
            await second.telegramPublicChannelImportOperation.update({
              where: { id: operation.id },
              data: { dueAt: new Date(Date.now() - 60_000) },
            });
            await options.onImported(tx, channelId, { id: sourceId, telegramUserId: null, telegramChatId: '184900006' });
          },
        }),
      );

    await first.worker.processNext();
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(0);
    expect(
      await db.telegramChannelSourceAccess.count({ where: { workspaceId } }),
    ).toBe(0);
    expect(await db.postGroup.count({ where: { workspaceId } })).toBe(0);
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await resumed.operations.detail(userId, operation.id)).toMatchObject(
      {
        status: 'SUCCESS',
        completed: 1,
      },
    );
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(1);
  });

  it.each(['successful lookup', 'revoked session response'])(
    'fences an old session %s after the same account reconnects',
    async (outcome) => {
      const current = buildResolvedTelegramEntity({
        telegramChatId: '184900008',
        username: 'durable_current_identity',
        isCreator: true,
      });
      const first = durable(db, async () => {
        await second.telegramUserAccountIntegration.update({
          where: { id: sourceId },
          data: {
            telegramUserId: '184910000',
            sessionEncrypted: 'replacement-fixture',
            sessionIv: 'replacement-fixture',
            sessionAuthTag: 'replacement-fixture',
          },
        });
        if (outcome === 'revoked session response')
          throw new Error('AUTH_KEY_UNREGISTERED');
        return { ...current, telegramChatId: '184900009' };
      });
      const resumed = durable(second, async () => current);
      const operation = await first.operations.admit(userId, {
        clientCommandId: `${Date.now()}:${randomUUID()}`,
        inputs: ['@durable_current_identity'],
      });

      expect(await first.worker.processNext()).toBe(true);
      expect(
        await db.telegramUserAccountIntegration.findUnique({
          where: { id: sourceId },
        }),
      ).toMatchObject({
        telegramUserId: '184910000',
        status: 'connected',
        lastErrorMessage: null,
      });
      expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(
        0,
      );
      expect(await first.operations.detail(userId, operation.id)).toMatchObject(
        { completed: 0 },
      );

      await db.telegramPublicChannelImportOperation.updateMany({
        where: { id: operation.id, status: 'PENDING' },
        data: { dueAt: new Date(Date.now() - 1_000) },
      });
      expect(await resumed.worker.processNext()).toBe(true);
      expect(
        await resumed.operations.detail(userId, operation.id),
      ).toMatchObject({ status: 'SUCCESS', completed: 1 });
      expect(
        await db.telegramChannel.findMany({
          where: { workspaceId },
          select: { telegramChatId: true },
        }),
      ).toEqual([{ telegramChatId: '184900008' }]);
    },
  );

  it('defers a second public operation during a persisted same-account FloodWait', async () => {
    const read = jest
      .fn<Promise<ReturnType<typeof buildResolvedTelegramEntity>>, []>()
      .mockRejectedValueOnce(new Error('FLOOD_WAIT_42'))
      .mockResolvedValue(
        buildResolvedTelegramEntity({
          telegramChatId: '184900010',
          username: 'second_public_during_wait',
          isCreator: true,
        }),
      );
    const { operations, worker } = durable(db, read);
    const first = await operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@first_public_flood_wait'],
    });
    expect(await worker.processNext()).toBe(true);
    const account = await db.telegramUserAccountIntegration.findUniqueOrThrow({
      where: { id: sourceId },
    });
    expect(account.publicChannelImportRetryAfter?.getTime()).toBeGreaterThan(
      Date.now() + 30_000,
    );

    const resumed = durable(second, read);
    const queued = await resumed.operations.admit(userId, {
      clientCommandId: `${Date.now()}:${randomUUID()}`,
      inputs: ['@second_public_during_wait'],
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await db.telegramChannel.count({ where: { workspaceId } })).toBe(0);
    expect(await operations.detail(userId, first.id)).toMatchObject({
      completed: 0,
    });
    expect(await operations.detail(userId, queued.id)).toMatchObject({
      completed: 0,
    });
    const [active, deferred] = await Promise.all(
      [first.id, queued.id].map((id) =>
        db.telegramPublicChannelImportOperation.findUniqueOrThrow({
          where: { id },
          select: { attempts: true, dueAt: true },
        }),
      ),
    );
    expect(active.attempts).toBe(1);
    expect(deferred.attempts).toBe(0);
    expect(deferred.dueAt).toEqual(account.publicChannelImportRetryAfter);

    const afterWait = new Date(Date.now() - 1_000);
    await db.telegramUserAccountIntegration.update({
      where: { id: sourceId },
      data: { publicChannelImportRetryAfter: afterWait },
    });
    await db.telegramPublicChannelImportOperation.updateMany({
      where: { id: queued.id },
      data: { dueAt: afterWait },
    });
    expect(await resumed.worker.processNext()).toBe(true);
    expect(await operations.detail(userId, queued.id)).toMatchObject({
      status: 'SUCCESS',
      completed: 1,
    });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
