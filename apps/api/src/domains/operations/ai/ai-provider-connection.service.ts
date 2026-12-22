import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AI_API_KEY_KINDS,
  type AiApiKeyKind,
  type AiConnectionStatus,
  type AiProviderConnections,
  type AiSubscriptionSettings,
} from '@telegram-system/shared';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { AiProviderCredentials } from './ai-provider-credentials.service';

const connectionStatus = (
  row?: { enabled: boolean; lastError: string | null },
): AiConnectionStatus =>
  !row ? 'NOT_CONNECTED' : !row.enabled ? 'DISABLED' : row.lastError ? 'ERROR' : 'CONNECTED';

/** Workspace AI accounts for people with AI management rights. Secrets go in and never come out. */
@Injectable()
export class AiProviderConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly encryption: TokenEncryptionService,
    private readonly credentials: AiProviderCredentials,
  ) {}

  async list(userId: string): Promise<AiProviderConnections> {
    const { workspaceId } = await this.authorization.context(userId);
    const [canView, canManage] = await Promise.all([
      this.authorization.can(userId, 'operations.viewAiUsage'),
      this.authorization.can(userId, 'operations.manageAi'),
    ]);
    if (!canView && !canManage)
      throw new ForbiddenException('Missing AI usage permission');
    const rows = await this.prisma.aiProviderConnection.findMany({
      where: { workspaceId, kind: { in: [...AI_API_KEY_KINDS, 'CHATGPT'] } },
      select: {
        kind: true,
        hint: true,
        enabled: true,
        lastError: true,
        lastCheckedAt: true,
        limitedUntil: true,
        useForText: true,
        useForImages: true,
        fallbackToApi: true,
      },
    });
    const subscription = rows.find((item) => item.kind === 'CHATGPT');
    const limitedUntil = subscription?.limitedUntil;
    return {
      workspaceId,
      canManage,
      subscription: {
        status: connectionStatus(subscription),
        hint: subscription?.hint ?? null,
        lastCheckedAt: subscription?.lastCheckedAt?.toISOString() ?? null,
        limitedUntil: limitedUntil && limitedUntil > new Date() ? limitedUntil.toISOString() : null,
        useForText: subscription?.useForText ?? true,
        useForImages: subscription?.useForImages ?? true,
        fallbackToApi: subscription?.fallbackToApi ?? true,
      },
      connections: AI_API_KEY_KINDS.map((kind) => {
        const row = rows.find((item) => item.kind === kind);
        return {
          kind,
          status: connectionStatus(row),
          hint: row?.hint ?? null,
          lastCheckedAt: row?.lastCheckedAt?.toISOString() ?? null,
          lastError: row?.lastError ?? null,
          serverKeyAvailable: Boolean(this.credentials.serverKey()),
        };
      }),
    };
  }

  async saveKey(userId: string, kind: AiApiKeyKind, rawKey: string) {
    const workspaceId = await this.manage(userId);
    const key = rawKey.trim();
    await this.verify(key);
    const secret = this.encryption.encrypt(key);
    const data = {
      secretEncrypted: secret.encrypted,
      secretIv: secret.iv,
      secretAuthTag: secret.authTag,
      hint: `…${key.slice(-4)}`,
      enabled: true,
      lastError: null,
      lastCheckedAt: new Date(),
    };
    await this.prisma.aiProviderConnection.upsert({
      where: { workspaceId_kind: { workspaceId, kind } },
      create: { workspaceId, kind, ...data },
      update: data,
    });
    return this.list(userId);
  }

  async updateSubscription(userId: string, settings: AiSubscriptionSettings) {
    return this.change(userId, 'CHATGPT', settings);
  }

  async setEnabled(userId: string, kind: AiApiKeyKind, enabled: boolean) {
    return this.change(userId, kind, { enabled });
  }

  private async change(userId: string, kind: AiApiKeyKind | 'CHATGPT', data: AiSubscriptionSettings) {
    const workspaceId = await this.manage(userId);
    const { count } = await this.prisma.aiProviderConnection.updateMany({
      where: { workspaceId, kind },
      data,
    });
    if (!count) throw new NotFoundException('AI_CONNECTION_NOT_FOUND');
    return this.list(userId);
  }

  async remove(userId: string, kind: AiApiKeyKind | 'CHATGPT') {
    const workspaceId = await this.manage(userId);
    await this.prisma.aiProviderConnection.deleteMany({
      where: { workspaceId, kind },
    });
    return this.list(userId);
  }

  private async manage(userId: string) {
    return (await this.authorization.require(userId, 'operations.manageAi'))
      .workspaceId;
  }

  /** A free request that only lists models; the provider's answer is never passed on. */
  private async verify(key: string) {
    let status: number;
    try {
      const response = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      status = response.status;
      await response.body?.cancel();
    } catch {
      throw new ServiceUnavailableException('AI_KEY_CHECK_UNAVAILABLE');
    }
    if (status === 401) throw new BadRequestException('AI_KEY_INVALID');
    if (status === 403) throw new BadRequestException('AI_KEY_NO_ACCESS');
    if (status !== 200)
      throw new ServiceUnavailableException('AI_KEY_CHECK_UNAVAILABLE');
  }
}
