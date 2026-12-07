import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { TelegramAdSalePlacementDraftScheduleRequest } from '@telegram-system/shared';
import type { Request } from 'express';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  claimCheckoutStage,
  findNextCheckoutStageDueAt,
  persistCheckoutOperation,
} from './telegram-ad-sales-checkout-operation-store';
import { TelegramManagedPostMediaStorageService } from '../telegram-channels/telegram-managed-post-media-storage.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesPlacementDraftScheduleAdmissionService } from './telegram-ad-sales-placement-draft-schedule-admission.service';
import {
  advancePlacementDraftSchedule,
  assertLivePlacementDraftSchedule,
  claimPlacementDraftSchedule,
  findNextPlacementDraftScheduleDueAt,
  PlacementDraftScheduleClaimLost,
  settleVerifiedPlacementDraftSchedule,
} from './telegram-ad-sales-placement-draft-schedule-store';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;
const booking = new Date('2042-07-01T12:00:00Z');

integration(
  'Existing placement draft and schedule operation in PostgreSQL',
  () => {
    let db: PrismaClient;
    let second: PrismaClient;
    beforeAll(() => {
      const url = new URL(connectionString!);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
      )
        throw new Error(
          'Explicit localhost ad_sales_qa_* scratch database required',
        );
      db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
      second = new PrismaClient({
        adapter: new PrismaPg({ connectionString }),
      });
    });
    afterAll(async () => {
      await Promise.all([db?.$disconnect(), second?.$disconnect()]);
    });

    async function createFixture(workspaceId: string, userIds: string[]) {
      const [actorMember, otherMember] =
        await db.workspaceMember.createManyAndReturn({
          data: userIds.map((userId) => ({
            workspaceId,
            userId,
            role: 'owner',
          })),
        });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'QA channel' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          status: 'RESERVED',
          advertiserName: 'QA advertiser',
          settlementCurrency: 'PLN',
          title: 'Original sale title',
          assignedMemberId: otherMember.id,
        },
      });
      const makePlacement = (scheduledAt = booking) =>
        db.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: channel.id,
            status: 'RESERVED',
            scheduledAt,
            timezone: 'Europe/Warsaw',
            pricingMode: 'MANUAL',
            agreedPrice: 100,
            recommendedPrice: 90,
            minimumPrice: 70,
            currency: 'PLN',
            expectedViews: 100,
            topDurationMinutesSnapshot: 60,
            feedDurationHoursSnapshot: 24,
            deleteAfterHoursSnapshot: 24,
          },
        });
      const placement = await makePlacement();
      const makeRequest = (
        target = placement,
      ): TelegramAdSalePlacementDraftScheduleRequest => ({
        clientCommandId: randomUUID(),
        expectedUpdatedAt: target.updatedAt.toISOString(),
        expectedChannelId: target.telegramChannelId,
        expectedBookedAt: target.scheduledAt.toISOString(),
        draft: { text: 'Frozen text', imageUrls: [] },
      });
      function service(
        client = db,
        selectedWorkspace = workspaceId,
        receiptPrisma = client as PrismaService,
      ) {
        const auth = new WorkspaceAuthorizationService(
          client as PrismaService,
          new RequestContextService(),
          {
            headers: { 'x-workspace-id': selectedWorkspace },
          } as unknown as Request,
        );
        return new TelegramAdSalesPlacementDraftScheduleAdmissionService(
          receiptPrisma,
          auth,
          new TelegramAdSalesHttpAuthorizationService(
            client as PrismaService,
            auth,
          ),
          new TelegramManagedPostMediaStorageService(undefined as never),
        );
      }
      const admit = (
        request = makeRequest(),
        svc = service(),
        userId = actorMember.userId,
        target = placement,
      ) => svc.admit(userId, sale.id, target.id, request);
      const get = (
        request: TelegramAdSalePlacementDraftScheduleRequest,
        svc = service(),
        userId = actorMember.userId,
      ) => svc.get(userId, sale.id, placement.id, request.clientCommandId);
      return {
        workspaceId,
        channel,
        sale,
        placement,
        actorMember,
        otherMember,
        makePlacement,
        makeRequest,
        service,
        admit,
        get,
      };
    }

    async function withFixture(
      run: (
        fixture: Awaited<ReturnType<typeof createFixture>>,
      ) => Promise<void>,
    ) {
      const workspace = await db.workspace.create({
        data: { name: 'Draft schedule QA', primaryCurrency: 'PLN' },
      });
      const users = await db.user.createManyAndReturn({
        data: ['Actor', 'Other'].map((name) => ({
          name,
          email: `${randomUUID()}@example.invalid`,
          passwordHash: 'fixture',
        })),
      });
      try {
        await run(
          await createFixture(
            workspace.id,
            users.map(({ id }) => id),
          ),
        );
      } finally {
        await db.workspace.delete({ where: { id: workspace.id } });
        await db.user.deleteMany({
          where: { id: { in: users.map(({ id }) => id) } },
        });
      }
    }

    it('deduplicates concurrent exact UUIDs, freezes defaults, and supports current-view replay after deletion', async () => {
      await withFixture(async (f) => {
        const input = f.makeRequest();
        const [a, b] = await Promise.all([
          f.admit(input),
          f.admit(
            {
              ...input,
              clientCommandId: input.clientCommandId.toUpperCase(),
              expectedBookedAt: '2042-07-01T14:00:00+02:00',
            },
            f.service(second),
          ),
        ]);
        expect(a).toEqual(b);
        expect(a).toMatchObject({
          status: 'DRAFT',
          saleId: f.sale.id,
          bookedAt: booking.toISOString(),
          managedPostId: null,
        });
        expect(a).not.toHaveProperty('draft');
        expect(a).not.toHaveProperty('requestHash');
        const stored =
          await db.telegramAdSalePlacementDraftScheduleOperation.findUniqueOrThrow(
            { where: { id: a.id } },
          );
        expect(stored).toMatchObject({
          expectedUpdatedAt: f.placement.updatedAt,
          timezone: 'Europe/Warsaw',
          topDurationMinutesSnapshot: 60,
          feedDurationHoursSnapshot: 24,
          deleteAfterHoursSnapshot: 24,
          draft: {
            title: `[AD] Original sale title / ${f.sale.id}`,
            assignedMemberId: f.otherMember.id,
            text: 'Frozen text',
          },
        });
        expect(
          await db.telegramAdSalePlacement.findUnique({
            where: { id: f.placement.id },
          }),
        ).toEqual(f.placement);
        await expect(
          f.admit({ ...input, draft: { text: 'Changed' } }),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
          f.get(input, f.service(second), f.otherMember.userId),
        ).rejects.toMatchObject({ status: 404 });
        const otherWorkspace = await db.workspace.create({
          data: { name: 'Second QA workspace', primaryCurrency: 'PLN' },
        });
        try {
          await db.workspaceMember.create({
            data: {
              workspaceId: otherWorkspace.id,
              userId: f.actorMember.userId,
              role: 'owner',
            },
          });
          await expect(
            f.get(input, f.service(second, otherWorkspace.id)),
          ).rejects.toMatchObject({ status: 404 });
        } finally {
          await db.workspace.delete({ where: { id: otherWorkspace.id } });
        }
        await db.telegramAdSale.delete({ where: { id: f.sale.id } });
        expect(await f.get(input)).toEqual(a);
        expect(await f.admit(input)).toEqual(a);
      });
    });

    it('admits only a single active command per placement and preserves a lost commit response', async () => {
      await withFixture(async (f) => {
        const input = f.makeRequest();
        let simulatedLoss = false;
        const receiptPrisma = {
          telegramAdSalePlacementDraftScheduleOperation:
            db.telegramAdSalePlacementDraftScheduleOperation,
          async $transaction<T>(
            action: (tx: Prisma.TransactionClient) => Promise<T>,
          ) {
            const value = await db.$transaction(action);
            if (!simulatedLoss) {
              simulatedLoss = true;
              throw new Error('Synthetic loss after successful commit');
            }
            return value;
          },
        } as unknown as PrismaService;
        const accepted = await f.admit(
          input,
          f.service(db, f.workspaceId, receiptPrisma),
        );
        expect(simulatedLoss).toBe(true);
        expect(await f.get(input)).toEqual(accepted);
        const competing = await f.makePlacement(
          new Date('2042-07-02T12:00:00Z'),
        );
        const results = await Promise.allSettled([
          f.admit(
            f.makeRequest(competing),
            f.service(),
            f.actorMember.userId,
            competing,
          ),
          f.admit(
            f.makeRequest(competing),
            f.service(second),
            f.otherMember.userId,
            competing,
          ),
        ]);
        expect(
          results.filter((result) => result.status === 'fulfilled'),
        ).toHaveLength(1);
        const rejected = results.find((result) => result.status === 'rejected');
        expect(rejected?.reason).toMatchObject({ status: 409 });
        expect(
          await db.telegramAdSalePlacementDraftScheduleOperation.count(),
        ).toBe(2);
        expect(await claimCheckoutStage(second, 'legacy', 30_000)).toBeNull();
        expect(await findNextCheckoutStageDueAt(second)).toBeNull();
      });
    });

    it('rejects stale exact booking, elapsed deadline, publication evidence and an active checkout stage', async () => {
      await withFixture(async (f) => {
        const input = f.makeRequest();
        const changedBooking = new Date('2042-07-03T12:00:00Z');
        await second.telegramAdSalePlacement.update({
          where: { id: f.placement.id },
          data: {
            scheduledAt: changedBooking,
            updatedAt: f.placement.updatedAt,
          },
        });
        await expect(f.admit(input)).rejects.toMatchObject({ status: 409 });
        const exact = {
          ...input,
          expectedBookedAt: changedBooking.toISOString(),
        };
        await second.telegramAdSalePlacement.update({
          where: { id: f.placement.id },
          data: {
            scheduledManagedAt: booking,
            updatedAt: f.placement.updatedAt,
          },
        });
        await expect(f.admit(exact)).rejects.toMatchObject({ status: 409 });
        await second.telegramAdSalePlacement.update({
          where: { id: f.placement.id },
          data: { scheduledManagedAt: null, updatedAt: f.placement.updatedAt },
        });
        const elapsed = await f.makePlacement(new Date('2000-01-01T00:00:00Z'));
        await expect(
          f.admit(
            f.makeRequest(elapsed),
            f.service(),
            f.actorMember.userId,
            elapsed,
          ),
        ).rejects.toMatchObject({ status: 409 });
        await db.$transaction((tx) =>
          persistCheckoutOperation(tx, {
            workspaceId: f.workspaceId,
            actorUserId: f.actorMember.userId,
            clientCommandId: randomUUID(),
            requestFingerprint: 'a'.repeat(64),
            telegramAdSaleId: f.sale.id,
            financeSkipped: true,
            stages: [
              {
                ordinal: 0,
                telegramAdSalePlacementId: f.placement.id,
                telegramChannelId: f.channel.id,
                bookedAt: changedBooking,
                draft: { title: 'Legacy' },
              },
            ],
          }),
        );
        await expect(f.admit(exact)).rejects.toThrow(
          'Checkout is already processing this placement',
        );
        expect(
          await claimPlacementDraftSchedule(second, 'new', 30_000),
        ).toBeNull();
        expect(
          await claimCheckoutStage(second, 'legacy', 30_000),
        ).toMatchObject({ telegramAdSalePlacementId: f.placement.id });
      });
    });

    it('rejects invalid content and excludes an outstanding bot attachment claim', async () => {
      await withFixture(async (f) => {
        const input = f.makeRequest();
        await expect(
          f.admit({ ...input, draft: { text: '' } }),
        ).rejects.toMatchObject({ status: 400 });
        await expect(
          f.admit({
            ...input,
            draft: { imageUrls: ['not a URL'] },
          }),
        ).rejects.toMatchObject({ status: 400 });
        await expect(
          f.admit({ ...input, expectedUpdatedAt: '2026-02-31T12:00:00Z' }),
        ).rejects.toMatchObject({ status: 400 });
        await second.telegramAdSalePlacement.update({
          where: { id: f.placement.id },
          data: {
            attachmentIdempotencyKey: randomUUID(),
            updatedAt: f.placement.updatedAt,
          },
        });
        await expect(f.admit(input)).rejects.toMatchObject({ status: 409 });
        expect(
          await db.telegramAdSalePlacementDraftScheduleOperation.count(),
        ).toBe(0);
      });
    });

    it('rechecks view and edit permissions after cached workspace approval', async () => {
      await withFixture(async (f) => {
        const input = f.makeRequest();
        const service = f.service();
        const accepted = await f.admit(input, service);
        const viewOnly = await db.workspaceRoleDefinition.create({
          data: {
            workspaceId: f.workspaceId,
            name: 'Only view',
            mode: 'ALLOWLIST',
            permissions: {
              create: [
                { permissionKey: 'adSales.sales.view', effect: 'ALLOW' },
              ],
            },
          },
        });
        await second.workspaceMember.update({
          where: { id: f.actorMember.id },
          data: { role: 'member' },
        });
        await second.workspaceMember.update({
          where: { id: f.actorMember.id },
          data: { roleDefinitionId: viewOnly.id },
        });
        expect(await f.get(input, service)).toEqual(accepted);
        expect(await f.admit(input, service)).toEqual(accepted);
        const otherPlacement = await f.makePlacement();
        await expect(
          f.admit(
            f.makeRequest(otherPlacement),
            service,
            f.actorMember.userId,
            otherPlacement,
          ),
        ).rejects.toMatchObject({ status: 404 });
        await second.workspaceRolePermission.deleteMany({
          where: { roleId: viewOnly.id },
        });
        await expect(f.get(input, service)).rejects.toMatchObject({
          status: 403,
        });
        await expect(f.admit(input, service)).rejects.toMatchObject({
          status: 403,
        });
      });
    });

    it('claims in bounded deadline order, replaces expired leases and retains terminal receipts', async () => {
      await withFixture(async (f) => {
        const input = f.makeRequest();
        const first = await f.admit(input);
        const sooner = await f.makePlacement(new Date('2042-06-30T12:00:00Z'));
        const soonerReceipt = await f.admit(
          f.makeRequest(sooner),
          f.service(),
          f.actorMember.userId,
          sooner,
        );
        expect(await findNextPlacementDraftScheduleDueAt(db)).toMatchObject({ dueAt: expect.any(Date), dbNow: expect.any(Date) });
        const a = (await claimPlacementDraftSchedule(db, 'worker-a', 30_000))!;
        const b = (await claimPlacementDraftSchedule(
          second,
          'worker-b',
          30_000,
        ))!;
        expect(a.id).toBe(soonerReceipt.id);
        expect(b.id).toBe(first.id);
        expect(
          await claimPlacementDraftSchedule(db, 'worker-c', 30_000),
        ).toBeNull();

        // Force expiry monotonically into the past without relying on process time.
        await second.telegramAdSalePlacementDraftScheduleOperation.update({
          where: { id: a.id },
          data: { dueAt: new Date(0) },
        });
        await expect(
          db.$transaction((tx) => assertLivePlacementDraftSchedule(tx, a)),
        ).rejects.toBeInstanceOf(PlacementDraftScheduleClaimLost);
        const renewed = (await claimPlacementDraftSchedule(
          second,
          'worker-c',
          30_000,
        ))!;
        expect(renewed).toMatchObject({
          id: a.id,
          phase: 'DRAFT',
          attempts: 2,
        });
        expect(renewed.owner).not.toBe(a.owner);
        await expect(
          db.$transaction((tx) =>
            advancePlacementDraftSchedule(tx, a, {
              phase: 'FAILED',
              errorCode: 'STALE',
            }),
          ),
        ).rejects.toBeInstanceOf(PlacementDraftScheduleClaimLost);
        await expect(
          db.$transaction((tx) =>
            advancePlacementDraftSchedule(
              tx,
              { ...renewed, workspaceId: 'other' },
              { phase: 'FAILED', errorCode: 'STALE' },
            ),
          ),
        ).rejects.toBeInstanceOf(PlacementDraftScheduleClaimLost);
        await db.$transaction((tx) =>
          advancePlacementDraftSchedule(tx, renewed, {
            phase: 'FAILED',
            errorCode: 'DRAFT_REJECTED',
          }),
        );

        const managedPostId = randomUUID();
        const attachedPlacementUpdatedAt = new Date(
          f.placement.updatedAt.getTime() + 1,
        );
        const attachedPostUpdatedAt = new Date(
          f.placement.updatedAt.getTime() + 2,
        );
        const attachedPostContentHash = 'b'.repeat(64);
        await db.$transaction((tx) =>
          advancePlacementDraftSchedule(tx, b, {
            phase: 'SCHEDULE',
            managedPostId,
            attachedPlacementUpdatedAt,
            attachedPostUpdatedAt,
            attachedPostContentHash,
          }),
        );
        const scheduledLease = (await claimPlacementDraftSchedule(
          second,
          'worker-d',
          30_000,
        ))!;
        expect(scheduledLease).toMatchObject({
          phase: 'SCHEDULE',
          managedPostId,
          draft: null,
          attempts: 1,
        });
        await db.$transaction((tx) =>
          advancePlacementDraftSchedule(tx, scheduledLease, {
            phase: 'VERIFY',
            errorCode: 'SCHEDULE_UNCERTAIN',
          }),
        );
        expect(await findNextPlacementDraftScheduleDueAt(db)).toBeNull();
        expect(
          await claimPlacementDraftSchedule(db, 'worker-e', 30_000),
        ).toBeNull();
        await expect(f.admit(f.makeRequest())).rejects.toMatchObject({
          status: 409,
        });
        const verify =
          await db.telegramAdSalePlacementDraftScheduleOperation.findUniqueOrThrow(
            { where: { id: first.id } },
          );
        const address = { ...verify, managedPostId };
        const result = {
          resultPlacementUpdatedAt: new Date(
            attachedPlacementUpdatedAt.getTime() + 1,
          ),
          resultPostUpdatedAt: new Date(attachedPostUpdatedAt.getTime() + 1),
        };
        await expect(
          db.$transaction((tx) =>
            settleVerifiedPlacementDraftSchedule(
              tx,
              { ...address, managedPostId: randomUUID() },
              result,
            ),
          ),
        ).rejects.toBeInstanceOf(PlacementDraftScheduleClaimLost);
        await db.$transaction((tx) =>
          settleVerifiedPlacementDraftSchedule(tx, address, result),
        );
        await expect(
          db.$transaction((tx) =>
            settleVerifiedPlacementDraftSchedule(tx, address, result),
          ),
        ).rejects.toBeInstanceOf(PlacementDraftScheduleClaimLost);
        expect(await f.get(input)).toMatchObject({
          status: 'SCHEDULED',
          resultPostUpdatedAt: result.resultPostUpdatedAt.toISOString(),
        });
        expect(
          await db.telegramAdSalePlacementDraftScheduleOperation.findUnique({
            where: { id: soonerReceipt.id },
          }),
        ).toMatchObject({
          phase: 'FAILED',
          draft: null,
          owner: null,
          dueAt: null,
          errorCode: 'DRAFT_REJECTED',
        });
      });
    });
  },
);
