import { Injectable, Logger } from '@nestjs/common';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiDeploymentConfig } from './ai-deployment-config.service';

export type AiCredential = {
  key: string;
  /** Null for the server key. */
  connection: { id: string; version: Date } | null;
};

/** OpenAI keys for the gateway only. A workspace key comes first; without a usable one the server key
 * works, so a disabled, refused or unreadable connection never stops the autopilot. */
@Injectable()
export class AiProviderCredentials {
  private readonly logger = new Logger(AiProviderCredentials.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: TokenEncryptionService,
    private readonly deployment: AiDeploymentConfig,
  ) {}

  serverKey() {
    return this.deployment.key();
  }

  async resolve(workspaceId: string): Promise<AiCredential | null> {
    const row = await this.prisma.aiProviderConnection.findUnique({
      where: { workspaceId_kind: { workspaceId, kind: 'OPENAI_API' } },
    });
    if (row?.enabled && !row.lastError) {
      try {
        return {
          key: this.encryption.decrypt({
            encrypted: row.secretEncrypted,
            iv: row.secretIv,
            authTag: row.secretAuthTag,
          }),
          connection: { id: row.id, version: row.updatedAt },
        };
      } catch {
        this.logger.warn('Workspace OpenAI key could not be decrypted');
      }
    }
    const key = this.serverKey();
    return key ? { key, connection: null } : null;
  }

  /** The provider refused the key. A key replaced meanwhile is left alone. */
  async reject({ connection }: AiCredential) {
    if (!connection) return;
    await this.prisma.aiProviderConnection.updateMany({
      where: { id: connection.id, updatedAt: connection.version },
      data: { lastError: 'KEY_REJECTED', lastCheckedAt: new Date() },
    });
  }
}
