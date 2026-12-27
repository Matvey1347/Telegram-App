import type { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { telegramSessionFingerprint } from '@api/telegram/shared/mtproto/telegram-preview-session-guard';
import type { TelegramCrmAccountSessionService } from '../telegram-crm/telegram-crm-account-session.service';

/** Fail closed if this is not Test, the key is shared, or the session changes. */
export async function preparePreviewAccount(
  accountId: string,
  accounts: TelegramCrmAccountSessionService,
  prisma: PrismaService,
  encryption: TokenEncryptionService,
) {
  const read = async (initial?: string) => {
    try {
      const account = await accounts.find(accountId);
      if (!account || !account.isActive || account.status !== 'connected')
        return null;
      const workspace = await prisma.workspace.findUnique({
        where: { id: account.workspaceId },
        select: { name: true },
      });
      if (workspace?.name !== 'Test') return null;
      const credentials = accounts.credentials(account);
      const digest = await telegramSessionFingerprint(credentials.session);
      if (initial && digest !== initial) return null;
      const others = await prisma.telegramUserAccountIntegration.findMany({
        where: { id: { not: accountId }, sessionEncrypted: { not: null } },
        select: {
          sessionEncrypted: true,
          sessionIv: true,
          sessionAuthTag: true,
        },
      });
      for (const other of others) {
        if (
          !other.sessionEncrypted ||
          !other.sessionIv ||
          !other.sessionAuthTag
        )
          return null;
        const value = encryption.decrypt({
          encrypted: other.sessionEncrypted,
          iv: other.sessionIv,
          authTag: other.sessionAuthTag,
        });
        if ((await telegramSessionFingerprint(value)) === digest) return null;
      }
      return { credentials, digest };
    } catch {
      return null;
    }
  };
  const first = await read();
  if (!first) return null;
  return async () => (await read(first.digest))?.credentials ?? null;
}
