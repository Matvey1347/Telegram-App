import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AiOperation } from '@prisma/client';
import { createHash } from 'node:crypto';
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
import { subscriptionAdmission, subscriptionOnly, subscriptionSupports } from './chatgpt-subscription.models';
import { AiProviderCredentials } from './ai-provider-credentials.service';
import { AiSettlementService } from './ai-settlement.service';
import { mapAiOperationView } from './ai-operation-presentation';
import { AI_RATE_LIMITED } from './ai-spend-guard';

const RATE_LIMIT_RETRY_MS = 5_000;
const RATE_LIMIT_MAX_WAIT_MS = 5 * 60_000;

const today = () => new Date().toISOString().slice(0, 10);
const nextDay = (day: string) =>
  new Date(Date.parse(day) + 24 * 60 * 60_000).toISOString().slice(0, 10);
export const fallbackOperationId = (operationId: string) => {
  const hex = createHash('sha256').update(`api-fallback:${operationId.slice(11)}`).digest('hex');
  return `${operationId.slice(0, 11)}${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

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
    const arrivedToday = request.operationId.startsWith(today());
    return this.retryRefused(request, arrivedToday, beforeDispatch, () =>
      this.dispatch(request, arrivedToday, beforeDispatch, fenceDispatch));
  }
  private async dispatch(
    request: AiExecutionRequest,
    arrivedToday: boolean,
    beforeDispatch?: () => Promise<void>,
    fenceDispatch?: AiProviderDispatch,
  ): Promise<AiGatewayResult> {
    const route = await this.subscription?.route(request);
    if (!route) {
      if (subscriptionOnly(request)) throw new ConflictException('AI_SUBSCRIPTION_REQUIRED');
      // A retry may come after midnight: the refused id then moves to the new day. A repeat from an
      // earlier day may belong to a subscription attempt made before the setting was turned off.
      const moved = arrivedToday && !request.operationId.startsWith(today());
      const repeated = this.subscription && !arrivedToday && subscriptionSupports(request);
      const operationId = moved || repeated
        ? await this.settledId(request, request.operationId, arrivedToday)
        : request.operationId;
      return this.finishedOnApi(request, await this.attempt({ ...request, operationId }, beforeDispatch, fenceDispatch));
    }
    // The run can be stopped at any moment of a long wait, so it is asked again right before each send.
    const stillWanted = async () => {
      await beforeDispatch?.();
      await request.heartbeat?.();
    };
    const outcome = await this.subscription!.withTurn(route, request, async (turn) =>
      this.attempt({ ...request, operationId: await this.settledId(request, request.operationId, arrivedToday) }, stillWanted, fenceDispatch, { turn }),
    );
    const failed = outcome.replayed
      ? outcome.operation.status === 'FAILED'
      : outcome.result === undefined && outcome.operation.errorCategory !== 'ABORTED';
    if (!failed || request.signal?.aborted) return outcome;
    if (!route.fallbackToApi || subscriptionOnly(request)) return this.finishedOnApi(request, outcome);
    // The failed attempt stays in the ledger. The API operation has an id derived from it,
    // so a repeated request finds the same API operation instead of paying again.
    return this.attempt(
      { ...request, operationId: await this.settledId(request, fallbackOperationId(request.operationId), arrivedToday) },
      stillWanted,
      fenceDispatch,
      {},
    );
  }
  /** A repeat of a failed subscription attempt whose API operation already exists gets that operation,
   * whatever the settings are now. It never starts a new one. */
  private async finishedOnApi(request: AiExecutionRequest, outcome: AiGatewayResult): Promise<AiGatewayResult> {
    const { provider, status } = outcome.operation;
    if (!outcome.replayed || provider !== 'chatgpt' || status !== 'FAILED') return outcome;
    const operationId = await this.existingId(request, fallbackOperationId(request.operationId));
    return operationId ? this.attempt({ ...request, operationId }, undefined, undefined, {}) : outcome;
  }
  private existingId(request: AiExecutionRequest, operationId: string) {
    return this.admission.existingId(request.workspaceId, [
      operationId,
      `${nextDay(operationId.slice(0, 10))}${operationId.slice(10)}`,
    ]);
  }
  /** A wait for the turn may cross midnight, and admission accepts only today's new ids. An id that
   * already has an operation, under its own date or the next, stays: a repeat must find it. */
  private async settledId(request: AiExecutionRequest, operationId: string, arrivedToday: boolean) {
    return await this.existingId(request, operationId) ??
      (arrivedToday ? `${today()}${operationId.slice(10)}` : operationId);
  }
  /** Retries what admission refused: nothing was reserved or sent yet.
   * - Midnight passed between building today's id and admission: once, under the new day's id.
   * - Background posting waits out the rate limit, or its slot would stay without a post. The five
   *   minutes are real time from the first refusal, queue waits included. The wait holds neither
   *   capacity nor the subscription account turn, which other workspaces may be queued for. */
  private async retryRefused(
    request: AiExecutionRequest,
    arrivedToday: boolean,
    beforeDispatch: (() => Promise<void>) | undefined,
    send: () => Promise<AiGatewayResult>,
  ): Promise<AiGatewayResult> {
    let redated = false;
    let deadline: number | undefined;
    for (;;) {
      try {
        return await send();
      } catch (error) {
        const code = error instanceof Error ? error.message : '';
        if (code === 'AI_OPERATION_DATE_INVALID' && arrivedToday && !redated) {
          redated = true;
          continue;
        }
        if (
          code !== AI_RATE_LIMITED ||
          !request.aiPosting || request.mode !== 'AUTOMATIC' ||
          request.signal?.aborted || Date.now() >= (deadline ??= Date.now() + RATE_LIMIT_MAX_WAIT_MS)
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_RETRY_MS));
        await beforeDispatch?.();
        await request.heartbeat?.();
      }
    }
  }
  private async attempt(
    request: AiExecutionRequest,
    beforeDispatch?: () => Promise<void>,
    fenceDispatch?: AiProviderDispatch,
    /** Present when the subscription route took the request; without a turn it goes to the API.
     * Such an answer is kept, so a repeat after a crash gets it instead of an empty success. */
    routed?: { turn?: SubscriptionTurn },
  ): Promise<AiGatewayResult> {
    const turn = routed?.turn;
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
          : routed || admitted.operation.provider === 'chatgpt'
            ? await this.settlement.readKeptResult(admitted.operation)
            : undefined;
        // An answer that could not be stored, or is older than a day, must not look like an empty success.
        if (result === undefined && !request.durableVersion && admitted.operation.status === 'SUCCEEDED' &&
          (routed || admitted.operation.provider === 'chatgpt'))
          throw new ConflictException('AI_RESULT_UNAVAILABLE');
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
      // Asked before every send: the API counts tokens first, and the run may stop during that call.
      const dispatchRequest: AiProviderDispatch | undefined = fenceDispatch || beforeDispatch
        ? async (send) => {
            let started = false;
            const start = () => {
              started = true;
              return send();
            };
            try {
              await beforeDispatch?.();
              return await (fenceDispatch ? fenceDispatch(start) : start());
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
          : routed
            ? await this.settlement.settle(admitted.operation, outcome, undefined, true)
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
