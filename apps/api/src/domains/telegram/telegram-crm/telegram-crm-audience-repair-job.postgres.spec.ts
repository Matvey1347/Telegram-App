import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramCrmAudienceRepairJobService } from './telegram-crm-audience-repair-job.service';

const database = process.env.CRM_TAG_TEST_DATABASE_URL ?? process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || !/(_qa_|_test$)/.test(target.pathname)) {
    throw new Error('CRM audience tests require an isolated local test database');
  }
}

(database ? describe : describe.skip)('audience repair migration and job on PostgreSQL', () => {
  it('schedules only real conflicts, processes them, and leaves no pending job', async () => {
    const db = testPrismaClient({ adapter: new PrismaPg({ connectionString: database! }) });
    const workspaceId = `zz-job-${randomUUID()}`;
    const rollback = new Error('rollback fixture');
    try {
      await expect(db.$transaction(async (tx) => {
        await tx.workspace.create({ data: { id: workspaceId, name: 'ZZ job test' } });
        const contact = await tx.telegramAdvertiser.create({ data: { workspaceId, displayName: 'ZZ client' } });
        const internal = await tx.telegramAdvertiserTag.create({ data: { workspaceId, name: 'внут', audienceKey: 'внут' } });
        const external = await tx.telegramAdvertiserTag.create({ data: { workspaceId, name: 'Внеш' } });
        await tx.telegramAdvertiserTagAssignment.createMany({ data: [internal, external].map((tag) => ({ workspaceId, advertiserId: contact.id, tagId: tag.id })) });
        const safeWorkspace = `zz-folder-${randomUUID()}`;
        await tx.workspace.create({ data: { id: safeWorkspace, name: 'ZZ folder test' } });
        const safeContact = await tx.telegramAdvertiser.create({ data: { workspaceId: safeWorkspace, displayName: 'ZZ client' } });
        const manual = await tx.telegramAdvertiserTag.create({ data: { workspaceId: safeWorkspace, name: 'Внут', audienceKey: 'внут' } });
        const folder = await tx.telegramAdvertiserTag.create({ data: { workspaceId: safeWorkspace, name: 'Внеш', systemKey: 'TELEGRAM_FOLDER:account:1' } });
        await tx.telegramAdvertiserTagAssignment.createMany({ data: [manual, folder].map((tag) => ({ workspaceId: safeWorkspace, advertiserId: safeContact.id, tagId: tag.id })) });
        const sql = readFileSync(join(process.cwd(), 'prisma/migrations/20270101150000_crm_audience_repair_queue/migration.sql'), 'utf8');
        for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await tx.$executeRawUnsafe(statement);
        expect(await tx.telegramCrmAudienceRepairJob.count({ where: { workspaceId } })).toBe(1);
        expect(await tx.telegramCrmAudienceRepairJob.count({ where: { workspaceId: safeWorkspace } })).toBe(0);
        const repair = { repair: jest.fn(async () => { await tx.telegramAdvertiserTagAssignment.deleteMany({ where: { workspaceId, advertiserId: contact.id, tagId: internal.id } }); return true; }) };
        const worker = new TelegramCrmAudienceRepairJobService(tx as never, repair as never);
        await worker.drain();
        expect(repair.repair).toHaveBeenCalledWith(workspaceId, { contactId: contact.id });
        expect(await tx.telegramCrmAudienceRepairJob.count({ where: { workspaceId } })).toBe(0);
        throw rollback;
      }, { timeout: 20_000 })).rejects.toBe(rollback);
    } finally { await db.$disconnect(); }
  }, 30_000);
});
