import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CrossPromotionEditObservationStore } from './cross-promotion-edit-observation.store';
import { runObservedEdit } from './cross-promotion-edit-observation';

const url = process.env.R27_EDIT_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;

integration('durable partner edit observations', () => {
  let db: PrismaClient;
  const jobId = randomUUID();
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Edit observation tests require a local database');
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    await db.$executeRaw`INSERT INTO "WorkspaceJob" (id, "workspaceId") VALUES (${jobId}, 'workspace')`;
  });
  afterAll(async () => {
    await db.$executeRaw`DELETE FROM "WorkspaceJob" WHERE id = ${jobId}`;
    await db.$disconnect();
  });

  it('survives a lost reply and prevents a second Telegram edit after restart', async () => {
    const identity = {
      workspaceId: 'workspace',
      jobId,
      publicationId: 'publication',
      channelId: 'channel',
      postId: 'post',
      intent: 'intent-1',
    };
    const telegram = jest.fn().mockRejectedValue(new Error('response lost'));
    const first = new CrossPromotionEditObservationStore(db as never);
    expect(await runObservedEdit(first, identity, telegram)).toBe('UNKNOWN');

    const restarted = new CrossPromotionEditObservationStore(db as never);
    expect(await runObservedEdit(restarted, identity, telegram)).toBe(
      'UNKNOWN',
    );
    expect(telegram).toHaveBeenCalledTimes(1);
    await expect(
      restarted.begin({ ...identity, intent: 'different' }),
    ).rejects.toThrow();
    await expect(
      restarted.begin({ ...identity, workspaceId: 'other' }),
    ).rejects.toThrow();
  });

  it('lets only one concurrent caller start, while another channel remains independent', async () => {
    const identity = {
      workspaceId: 'workspace',
      jobId,
      publicationId: 'publication',
      channelId: 'race',
      postId: 'post',
      intent: 'intent-1',
    };
    const first = new CrossPromotionEditObservationStore(db as never);
    const second = new CrossPromotionEditObservationStore(db as never);
    const results = await Promise.all([
      first.begin(identity),
      second.begin(identity),
    ]);
    expect(results.sort()).toEqual(['ACQUIRED', 'UNKNOWN']);
    expect(
      await first.begin({
        ...identity,
        channelId: 'other',
        postId: 'other-post',
      }),
    ).toBe('ACQUIRED');
  });

  it('retains a successful acknowledgement across store instances', async () => {
    const identity = {
      workspaceId: 'workspace',
      jobId,
      publicationId: 'publication',
      channelId: 'acked',
      postId: 'post',
      intent: 'intent-1',
    };
    const telegram = jest.fn().mockResolvedValue(undefined);
    expect(
      await runObservedEdit(
        new CrossPromotionEditObservationStore(db as never),
        identity,
        telegram,
      ),
    ).toBe('ACKED');
    expect(
      await runObservedEdit(
        new CrossPromotionEditObservationStore(db as never),
        identity,
        telegram,
      ),
    ).toBe('ACKED');
    expect(telegram).toHaveBeenCalledTimes(1);
  });
});
