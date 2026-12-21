import type { PrismaService } from '../../../prisma/prisma.service';
import type {
  EditIdentity,
  EditObservationStore,
} from './cross-promotion-edit-observation';

/** Durable, job-scoped evidence; STARTED means Telegram may have applied the edit. */
export class CrossPromotionEditObservationStore implements EditObservationStore {
  constructor(private readonly db: PrismaService) {}

  async begin(input: EditIdentity): Promise<'ACQUIRED' | 'UNKNOWN' | 'ACKED'> {
    const inserted = await this.db.$executeRaw`
      INSERT INTO "CrossPromotionEditObservation"
        ("jobId", "workspaceId", "publicationId", "channelId", "postId", "intent", "status", "updatedAt")
      SELECT job.id, job."workspaceId", ${input.publicationId}, ${input.channelId}, ${input.postId}, ${input.intent}, 'STARTED', CURRENT_TIMESTAMP
      FROM "WorkspaceJob" job WHERE job.id = ${input.jobId} AND job."workspaceId" = ${input.workspaceId}
      ON CONFLICT ("jobId", "publicationId", "channelId") DO NOTHING`;
    if (inserted === 1) return 'ACQUIRED';
    const rows = await this.db.$queryRaw<
      Array<{ postId: string; intent: string; status: string }>
    >`
      SELECT "postId", "intent", "status" FROM "CrossPromotionEditObservation"
      WHERE "jobId" = ${input.jobId} AND "workspaceId" = ${input.workspaceId}
        AND "publicationId" = ${input.publicationId} AND "channelId" = ${input.channelId}`;
    const row = rows[0];
    if (!row || row.postId !== input.postId || row.intent !== input.intent) {
      throw new Error('Partner edit observation identity mismatch');
    }
    return row.status === 'ACKED' ? 'ACKED' : 'UNKNOWN';
  }

  async acknowledge(input: EditIdentity): Promise<void> {
    const updated = await this.db.$executeRaw`
      UPDATE "CrossPromotionEditObservation" SET "status" = 'ACKED', "updatedAt" = CURRENT_TIMESTAMP
      WHERE "jobId" = ${input.jobId} AND "workspaceId" = ${input.workspaceId}
        AND "publicationId" = ${input.publicationId} AND "channelId" = ${input.channelId}
        AND "postId" = ${input.postId} AND "intent" = ${input.intent} AND "status" = 'STARTED'`;
    if (updated !== 1)
      throw new Error('Partner edit observation could not be acknowledged');
  }
}
