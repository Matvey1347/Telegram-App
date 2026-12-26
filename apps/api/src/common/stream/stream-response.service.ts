import { HttpException, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { ApplicationLoggerService } from '../../domains/operations/application-logs/application-logger.service';
import { RequestContextService } from '../request-context/request-context.service';
import { structuredErrorPayload } from '../http/structured-http-error';

/** The code of a database or network error, such as P2002 or ECONNREFUSED. */
function errorCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^\w{1,64}$/.test(code) ? code : undefined;
}

@Injectable()
export class StreamResponseService {
  constructor(
    private readonly applicationLogger: ApplicationLoggerService,
    private readonly requestContext: RequestContextService,
  ) {}

  async stream<TItem, TResult>(
    res: Response,
    config: {
      eventPrefix: string;
      /** `failures`: only an error leaves a record, also when the browser is already gone. The record has
       * no text of the error: it may name a client. An expected refusal (4xx) is a warning, not an error. */
      persistLifecycleLogs?: boolean | 'failures';
      heartbeatIntervalMs?: number;
      action: (
        onProgress: (item: TItem, current: number, total: number) => void,
        signal: AbortSignal,
      ) => Promise<TResult>;
    },
  ) {
    const context = this.requestContext.get();
    const startedAt = Date.now();
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (context?.correlationId) {
      res.setHeader('X-Correlation-Id', context.correlationId);
    }
    res.flushHeaders();
    const heartbeatIntervalMs = config.heartbeatIntervalMs;
    const heartbeat = heartbeatIntervalMs
      ? setInterval(() => {
          if (res.destroyed || res.writableEnded) return;
          res.write(
            `${JSON.stringify({ type: 'heartbeat', at: new Date().toISOString() })}\n`,
          );
          (res as Response & { flush?: () => void }).flush?.();
        }, heartbeatIntervalMs)
      : undefined;
    heartbeat?.unref?.();
    const abortController = new AbortController();
    const abortOnClose = () => abortController.abort();
    res.once('close', abortOnClose);

    const persistProgress = config.persistLifecycleLogs ?? true;
    if (persistProgress === true) {
      this.applicationLogger.writeStructured({
        level: 'info',
        kind: 'application',
        source: StreamResponseService.name,
        event: `${config.eventPrefix}.started`,
        message: `Stream started for ${config.eventPrefix}`,
      });
    }

    try {
      const result = await config.action((item, current, total) => {
        if (res.destroyed || res.writableEnded) return;
        res.write(
          `${JSON.stringify({ type: 'progress', item, current, total })}\n`,
        );
        (res as Response & { flush?: () => void }).flush?.();
      }, abortController.signal);
      if (!res.destroyed && !res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'complete', result })}\n`);
      }
      (res as Response & { flush?: () => void }).flush?.();
      if (persistProgress === true) {
        this.applicationLogger.writeStructured({
          level: 'info',
          kind: 'application',
          source: StreamResponseService.name,
          event: `${config.eventPrefix}.completed`,
          message: `Stream completed for ${config.eventPrefix}`,
          durationMs: Date.now() - startedAt,
        });
      }
    } catch (error) {
      if (
        (error instanceof Error && error.name === 'AbortError') ||
        (abortController.signal.aborted &&
          config.persistLifecycleLogs !== 'failures')
      ) {
        return;
      }
      const payload = structuredErrorPayload(
        error,
        'STREAM_ACTION_FAILED',
        'Stream action failed',
      );
      const message = payload.message ?? 'Stream action failed';
      if (!res.destroyed && !res.writableEnded) {
        res.write(
          `${JSON.stringify({
            type: 'error',
            ...payload,
            status: error instanceof HttpException ? error.getStatus() : 500,
            correlationId: context?.correlationId,
          })}\n`,
        );
      }
      (res as Response & { flush?: () => void }).flush?.();
      if (config.persistLifecycleLogs === 'failures') {
        const statusCode =
          error instanceof HttpException ? error.getStatus() : 500;
        const refused = statusCode < 500;
        this.applicationLogger.writeStructured({
          level: refused ? 'warn' : 'error',
          kind: 'application',
          source: StreamResponseService.name,
          event: `${config.eventPrefix}.${refused ? 'refused' : 'failed'}`,
          message: `Stream ${refused ? 'refused' : 'failed'} for ${config.eventPrefix}`,
          durationMs: Date.now() - startedAt,
          statusCode,
          errorName: error instanceof Error ? error.name : 'Error',
          errorCode: errorCode(error) ?? payload.code,
        });
      } else if (config.persistLifecycleLogs !== false) {
        this.applicationLogger.writeStructured({
          level: 'error',
          kind: 'application',
          source: StreamResponseService.name,
          event: `${config.eventPrefix}.failed`,
          message,
          durationMs: Date.now() - startedAt,
          errorName: error instanceof Error ? error.name : 'Error',
          stack: error instanceof Error ? error.stack || null : null,
        });
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      res.off('close', abortOnClose);
      if (!res.destroyed && !res.writableEnded) res.end();
    }
  }
}
