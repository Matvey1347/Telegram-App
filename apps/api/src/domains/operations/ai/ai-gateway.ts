import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AiOperation } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type {
  AiOperationView,
  AiReconciliationInput,
} from '@telegram-system/shared';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  AiAdmissionService,
  type AiExecutionRequest,
} from './ai-admission.service';
import { AiLocalConcurrency } from './ai-local-concurrency';
import { AiProvider, type AiProviderDispatch } from './ai-provider';
import {
  ChatgptSubscriptionService,
  type SubscriptionTurn,
} from './chatgpt-subscription.service';
import { subscriptionAdmission } from './chatgpt-subscription.models';
import { AiProviderCredentials } from './ai-provider-credentials.service';
import { AiSettlementService } from './ai-settlement.service';
import { mapAiOperationView } from './ai-operation-presentation';

export type AiGatewayResult = {
  operation: AiOperationView;
  result?: unknown;
  replayed: boolean;
};

/** Trusted server use cases only. No HTTP execution endpoint or business producer. */
@Injectable()
export class AiGateway {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly admission: AiAdmissionService,
    private readonly pool: AiLocalConcurrency,
    private readonly provider: AiProvider,
    private readonly settlement: AiSettlementService,
    private readonly credentials: AiProviderCredentials,
    private readonly subscription?: ChatgptSubscriptionService,
  ) {}
  private async authorize(request: AiExecutionRequest) {
    const context = await this.authorization.require(
      request.userId,
      'operations.executeAi',
    );
    if (context.workspaceId !== request.workspaceId)
      throw new ForbiddenException('AI_WORKSPACE_MISMATCH');
    if (
      request.category.startsWith('SALES_') ||
      request.category.startsWith('LEAD_')
    )
      await this.authorization.require(request.userId, 'adSales.crm.view');
  }
  /** Never creates a new operation, even if the receipt has expired or vanished. */
  async replay(request: AiExecutionRequest) {
    await this.authorize(request);
    const operation = await this.admission.replay(request);
    const result = request.durableVersion
      ? await this.settlement.readDurableResult(
          operation,
          request.durableVersion,
        )
      : undefined;
    return {
      operation: mapAiOperationView(operation),
      ...(result !== undefined ? { result } : {}),
      replayed: true,
    };
  }
  async execute(
    request: AiExecutionRequest,
    beforeDispatch?: () => Promise<void>,
    fenceDispatch?: AiProviderDispatch,
  ): Promise<AiGatewayResult> {
    await this.authorize(request);
    const route = await this.subscription?.route(request);
    if (!route) return this.run(request, beforeDispatch, fenceDispatch);
    const outcome = await this.subscription!.withTurn(route, request, (turn) =>
      this.run(request, beforeDispatch, fenceDispatch, turn),
    );
    if (outcome.result !== undefined || outcome.replayed || !route.fallbackToApi || request.signal?.aborted)
      return outcome;
    // The failed attempt stays in the ledger; the API request is an operation of its own.
    return this.run(
      { ...request, operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}` },
      beforeDispatch,
      fenceDispatch,
    );
  }
  private async run(
    request: AiExecutionRequest,
    beforeDispatch?: () => Promise<void>,
    fenceDispatch?: AiProviderDispatch,
    turn?: SubscriptionTurn,
  ): Promise<AiGatewayResult> {
    // A separate singleton enforces process-wide capacity across request-scoped callers.
    const release = this.pool.acquire();
    try {
      const credential = turn ? null : await this.credentials.resolve(request.workspaceId);
      const admitted = turn
        ? await this.admission.admit(request, true, subscriptionAdmission(request))
        : await this.admission.admit(request, Boolean(credential));
      if (admitted.replayed) {
        const result = request.durableVersion
          ? await this.settlement.readDurableResult(
              admitted.operation,
              request.durableVersion,
            )
          : undefined;
        return {
          operation: mapAiOperationView(admitted.operation),
          ...(result !== undefined ? { result } : {}),
          replayed: true,
        };
      }
      let blocked: { error: unknown } | undefined;
      const canDispatch = beforeDispatch ? async () => {
        try {
          await beforeDispatch();
          return true;
        } catch (error) {
          blocked = { error };
          return false;
        }
      } : undefined;
      const dispatchRequest: AiProviderDispatch | undefined = fenceDispatch
        ? async (send) => {
            let started = false;
            try {
              return await fenceDispatch(() => {
                started = true;
                return send();
              });
            } catch (error) {
              if (started) throw error;
              blocked = { error };
              return null;
            }
          }
        : undefined;
      const imageOptions: [AiExecutionRequest['postingImageSearch']?, AiExecutionRequest['postingImageSize']?, AiProviderDispatch?] =
        dispatchRequest ? [request.postingImageSearch, request.postingImageSize, dispatchRequest]
          : request.postingImageSize ? [request.postingImageSearch, request.postingImageSize]
            : request.postingImageSearch ? [request.postingImageSearch] : [];
      const send = (provider: AiProvider) => provider.execute(
        request.input,
        {
          ...admitted.config,
          timeoutMs: Math.max(
            1,
            admitted.operation.deadlineAt.getTime() - Date.now(),
          ),
        },
        request.signal,
        request.instructions,
        request.image,
        request.revisionDraft,
        ...imageOptions,
      );
      let outcome = canDispatch && !await canDispatch() ? {
        generationStarted: false,
        errorCategory: 'PROVIDER_NOT_DISPATCHED',
        providerModel: null,
        providerRequestId: null,
        usage: null,
      } : turn ? await this.subscription!.execute(turn, request, admitted.config, dispatchRequest)
        : await send(credential?.connection ? this.provider.withKey(credential.key) : this.provider);
      if (credential?.connection && outcome.errorCategory?.endsWith('AUTHENTICATION_FAILED')) {
        await this.credentials.reject(credential).catch(() => undefined);
        // A refused key means nothing was generated or billed, so the same operation may use the server key.
        if (this.credentials.serverKey()) outcome = await send(this.provider);
      }
      let operation: AiOperation;
      try {
        operation = request.durableVersion
          ? await this.settlement.settle(
              admitted.operation,
              outcome,
              request.durableVersion,
            )
          : await this.settlement.settle(admitted.operation, outcome);
      } catch {
        // Never re-run a provider after an uncertain database commit. Reservation stays held.
        throw new ServiceUnavailableException('AI_SETTLEMENT_UNCERTAIN');
      }
      if (blocked) throw blocked.error;
      return {
        operation: mapAiOperationView(operation),
        ...((!request.durableVersion || operation.status === 'SUCCEEDED') &&
        outcome.result !== undefined
          ? { result: outcome.result }
          : {}),
        replayed: false,
      };
    } finally {
      release();
    }
  }
  async reconcile(
    userId: string,
    operationDbId: string,
    input: AiReconciliationInput,
  ) {
    return mapAiOperationView(
      await this.settlement.reconcile(userId, operationDbId, input),
    );
  }
}
