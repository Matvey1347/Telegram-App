import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ScheduledTaskLockService } from '../../../domains/operations/scheduled-tasks/scheduled-task-lock.service';
import { TelegramInvitePreviewLease } from './telegram-invite-preview-lease';

const url = process.env.INVITE_PREVIEW_TEST_DATABASE_URL;

(url ? it : it.skip)(
  'serializes competing API instances through PostgreSQL',
  async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/e2e_[a-z0-9_]+$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    const clients = [0, 1].map(
      () =>
        testPrismaClient({ adapter: new PrismaPg({ connectionString: url! }) }),
    );
    const owners = clients.map(
      (client) =>
        new TelegramInvitePreviewLease(
          new ScheduledTaskLockService(client as never),
        ),
    );
    const account = randomUUID();
    try {
      const [first, second] = await Promise.all(
        owners.map((owner) => owner.acquire(account, 0)),
      );
      expect([first, second].filter(Boolean)).toHaveLength(1);
      const held = first ?? second!;
      expect(await owners[first ? 1 : 0].acquire(account, 0)).toBeNull();
      await held.release();
      const next = await owners[first ? 1 : 0].acquire(account, 0);
      expect(next).not.toBeNull();
      await next!.release();
    } finally {
      await Promise.all(clients.map((client) => client.$disconnect()));
    }
  },
);
