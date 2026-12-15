import { ConfigService } from "@nestjs/config";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  FinanceAiConnectionStatus,
  FinanceAiProvider,
  WorkspaceRole,
  type AiProviderConfig,
} from "@prisma/client";
import { TokenEncryptionService } from "@api/common/security/token-encryption.service";
import { WorkspaceService } from "@api/common/workspace.service";
import { PrismaService } from "@api/prisma/prisma.service";

const VALIDATION_MODEL = "gpt-5.4-mini-2026-03-17";

@Injectable()
export class FinanceAiConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly encryption: TokenEncryptionService,
    private readonly config: ConfigService,
  ) {}

  private async bot(userId: string, botIntegrationId: string) {
    const membership = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
      WorkspaceRole.admin,
    ]);
    const bot = await this.prisma.telegramBotIntegration.findFirst({
      where: {
        id: botIntegrationId,
        workspaceId: membership.workspaceId,
        applicationType: "FINANCE",
      },
      select: { id: true, workspaceId: true },
    });
    if (!bot) throw new NotFoundException("Telegram bot not found");
    return bot;
  }

  private view(
    row: {
      apiKeyEncrypted: string | null;
      connectionStatus: FinanceAiConnectionStatus;
      lastCheckedAt: Date | null;
      lastValidationError: string | null;
    } | null,
    source: "WORKSPACE_DEFAULT" | "BOT_OVERRIDE" | "NONE" | "ENV",
  ) {
    if (!row && this.config.get<string>("INTERNAL_AI_OPENAI_API_KEY")?.trim()) {
      return {
        provider: FinanceAiProvider.OPENAI,
        source: "ENV" as const,
        status: FinanceAiConnectionStatus.CONNECTED,
        apiKeyConfigured: true,
        lastCheckedAt: null,
        lastValidationError: null,
      };
    }
    return {
      provider: FinanceAiProvider.OPENAI,
      source,
      status: row?.connectionStatus || FinanceAiConnectionStatus.NOT_CONFIGURED,
      apiKeyConfigured: Boolean(row?.apiKeyEncrypted),
      lastCheckedAt: row?.lastCheckedAt?.toISOString() || null,
      lastValidationError: row?.lastValidationError || null,
    };
  }

  async resolved(userId: string, botIntegrationId: string) {
    const bot = await this.bot(userId, botIntegrationId);
    const rows = await this.prisma.aiProviderConfig.findMany({
      where: {
        workspaceId: bot.workspaceId,
        provider: FinanceAiProvider.OPENAI,
        OR: [{ botIntegrationId }, { botIntegrationId: null }],
      },
    });
    const override = rows.find(
      (row) => row.botIntegrationId === botIntegrationId,
    );
    const fallback = rows.find((row) => row.botIntegrationId === null);
    return this.view(
      override || fallback || null,
      override ? "BOT_OVERRIDE" : fallback ? "WORKSPACE_DEFAULT" : "NONE",
    );
  }

  async workspaceResolved(userId: string) {
    const membership = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
      WorkspaceRole.admin,
    ]);
    const row = await this.prisma.aiProviderConfig.findFirst({
      where: {
        workspaceId: membership.workspaceId,
        botIntegrationId: null,
        provider: FinanceAiProvider.OPENAI,
      },
      orderBy: { createdAt: "desc" },
    });
    return this.view(row, row ? "WORKSPACE_DEFAULT" : "NONE");
  }

  async save(
    userId: string,
    input: { botIntegrationId?: string; apiKey?: string },
  ) {
    const membership = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
      WorkspaceRole.admin,
    ]);
    if (input.botIntegrationId) await this.bot(userId, input.botIntegrationId);
    const apiKey = input.apiKey?.trim();
    // PostgreSQL treats NULL values as distinct in a compound unique index, so
    // workspace defaults must be resolved explicitly rather than upserted.
    const existing = await this.prisma.aiProviderConfig.findFirst({
      where: {
        workspaceId: membership.workspaceId,
        botIntegrationId: input.botIntegrationId || null,
        provider: FinanceAiProvider.OPENAI,
      },
      select: { id: true },
    });
    if (!existing && !apiKey) {
      throw new BadRequestException(
        "An OpenAI API key is required for a new configuration",
      );
    }
    const encrypted = apiKey ? this.encryption.encrypt(apiKey) : null;
    const data = {
      ...(encrypted
        ? {
            apiKeyEncrypted: encrypted.encrypted,
            apiKeyIv: encrypted.iv,
            apiKeyAuthTag: encrypted.authTag,
          }
        : {}),
      connectionStatus: FinanceAiConnectionStatus.NOT_CONFIGURED,
      lastCheckedAt: null,
      lastValidationError: null,
    };
    const row = existing
      ? await this.prisma.aiProviderConfig.update({
          where: { id: existing.id },
          data,
        })
      : await this.prisma.aiProviderConfig.create({
          data: {
            workspaceId: membership.workspaceId,
            botIntegrationId: input.botIntegrationId || null,
            provider: FinanceAiProvider.OPENAI,
            ...data,
          },
        });
    return this.view(
      row,
      input.botIntegrationId ? "BOT_OVERRIDE" : "WORKSPACE_DEFAULT",
    );
  }

  async validate(userId: string, botIntegrationId: string) {
    const bot = await this.bot(userId, botIntegrationId);
    const rows = await this.prisma.aiProviderConfig.findMany({
      where: {
        workspaceId: bot.workspaceId,
        provider: FinanceAiProvider.OPENAI,
        OR: [{ botIntegrationId }, { botIntegrationId: null }],
      },
    });
    const config =
      rows.find((row) => row.botIntegrationId === botIntegrationId) ||
      rows.find((row) => row.botIntegrationId === null);
    return this.validateConfig(
      config || null,
      config?.botIntegrationId
        ? "BOT_OVERRIDE"
        : config
          ? "WORKSPACE_DEFAULT"
          : "NONE",
    );
  }

  async useEnvironment(userId: string) {
    const membership = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
      WorkspaceRole.admin,
    ]);
    await this.prisma.aiProviderConfig.deleteMany({
      where: {
        workspaceId: membership.workspaceId,
        botIntegrationId: null,
        provider: FinanceAiProvider.OPENAI,
      },
    });
    return this.view(null, "NONE");
  }

  async validateWorkspace(userId: string) {
    const membership = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
      WorkspaceRole.admin,
    ]);
    const config = await this.prisma.aiProviderConfig.findFirst({
      where: {
        workspaceId: membership.workspaceId,
        botIntegrationId: null,
        provider: FinanceAiProvider.OPENAI,
      },
      orderBy: { createdAt: "desc" },
    });
    return this.validateConfig(config, config ? "WORKSPACE_DEFAULT" : "NONE");
  }

  private async validateConfig(
    config: AiProviderConfig | null,
    source: "WORKSPACE_DEFAULT" | "BOT_OVERRIDE" | "NONE" | "ENV",
  ) {
    if (!config?.apiKeyEncrypted || !config.apiKeyIv || !config.apiKeyAuthTag)
      return this.view(config, source);
    let error: string | null = null;
    try {
      const key = this.encryption.decrypt({
        encrypted: config.apiKeyEncrypted,
        iv: config.apiKeyIv,
        authTag: config.apiKeyAuthTag,
      });
      const response = await fetch(
        `https://api.openai.com/v1/models/${VALIDATION_MODEL}`,
        {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(8_000),
        },
      );
      if (!response.ok)
        error =
          response.status === 401
            ? "OpenAI key is invalid."
            : `OpenAI model check failed (${response.status}).`;
    } catch {
      error = "Could not reach OpenAI to validate this configuration.";
    }
    const row = await this.prisma.aiProviderConfig.update({
      where: { id: config.id },
      data: {
        connectionStatus: error
          ? FinanceAiConnectionStatus.INVALID
          : FinanceAiConnectionStatus.CONNECTED,
        lastCheckedAt: new Date(),
        lastValidationError: error,
      },
    });
    return this.view(row, source);
  }

  async useWorkspaceDefault(userId: string, botIntegrationId: string) {
    const bot = await this.bot(userId, botIntegrationId);
    await this.prisma.aiProviderConfig.deleteMany({
      where: {
        workspaceId: bot.workspaceId,
        botIntegrationId,
        provider: FinanceAiProvider.OPENAI,
      },
    });
    const fallback = await this.prisma.aiProviderConfig.findFirst({
      where: {
        workspaceId: bot.workspaceId,
        botIntegrationId: null,
        provider: FinanceAiProvider.OPENAI,
      },
    });
    return this.view(fallback, fallback ? "WORKSPACE_DEFAULT" : "NONE");
  }
}
