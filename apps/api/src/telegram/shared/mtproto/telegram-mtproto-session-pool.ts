import { telegramTrackedRead } from './telegram-operation-signal';
/** Marks an unconfirmed physical shutdown; its session must remain reserved. */
export class TelegramSessionCloseError extends Error {}

export class TelegramOperatorSessionHandoff extends Error {
  constructor(readonly finished: Promise<void>) {
    super('Telegram session yielded to operator withdrawal');
  }
}

const CLOSE_WAIT_MS = 5_000;

type InvalidationHandler = (error: Error) => void | Promise<void>;

type PoolEntry<T> = {
  key: string | symbol;
  identity: string;
  controller: AbortController;
  ready: Promise<T>;
  references: number;
  closing: boolean;
  closePromise?: Promise<boolean>;
  invalidationNotified?: boolean;
  invalidationHandlers: Set<InvalidationHandler>;
  handoffParticipants: Map<InvalidationHandler, () => boolean>;
  pendingCalls: number;
};

type Borrower<T> = {
  entry: PoolEntry<T>;
  closed: boolean;
  signal?: AbortSignal;
  cancellationMode: 'transport' | 'read' | 'borrower';
  pendingCalls: Set<() => void>;
  invalidationHandlers: Set<InvalidationHandler>;
  removeAbort: () => void;
};

/** Shares one physical transport while retaining independent caller lifetimes. */
export class TelegramMtprotoSessionPool<T extends object> {
  private readonly entries = new Map<string | symbol, PoolEntry<T>>();
  private readonly borrowers = new WeakMap<object, Borrower<T>>();

  constructor(private readonly closePhysical: (client: T) => Promise<void>) {}

  subscribeInvalidation(
    client: T,
    handler: InvalidationHandler,
    canYield?: () => boolean,
  ): () => void {
    const borrower = this.borrowers.get(client);
    if (!borrower || borrower.closed) return () => undefined;
    const listener: InvalidationHandler = (error) => handler(error);
    borrower.invalidationHandlers.add(listener);
    borrower.entry.invalidationHandlers.add(listener);
    if (canYield) borrower.entry.handoffParticipants.set(listener, canYield);
    return () => {
      borrower.invalidationHandlers.delete(listener);
      borrower.entry.invalidationHandlers.delete(listener);
      borrower.entry.handoffParticipants.delete(listener);
    };
  }

  async yieldIdleCrmSession(
    key: string,
    identity: string,
    reason: TelegramOperatorSessionHandoff,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const entry = this.entries.get(key);
    if (!entry) return;
    if (
      entry.identity !== identity ||
      (!entry.closing &&
        (entry.references !== 1 ||
          entry.handoffParticipants.size !== 1 ||
          entry.pendingCalls !== 0 ||
          !entry.handoffParticipants.values().next().value?.()))
    )
      throw new Error('Telegram session is in use');
    const closed = await this.wait(this.closeEntry(entry, reason), signal);
    if (!closed)
      throw new TelegramSessionCloseError(
        'Telegram transport shutdown timed out',
      );
  }

  private async wait<R>(promise: Promise<R>, signal?: AbortSignal): Promise<R> {
    signal?.throwIfAborted();
    if (!signal) return promise;
    return new Promise<R>((resolve, reject) => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort);
        const reason: unknown = signal.reason;
        const error =
          reason instanceof Error
            ? reason
            : Object.assign(new Error('Telegram session wait cancelled'), {
                name: 'AbortError',
              });
        reject(error);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(
            error instanceof Error
              ? error
              : new Error('Telegram session unavailable'),
          );
        },
      );
      if (signal.aborted) onAbort();
    });
  }

  private closeEntry(entry: PoolEntry<T>, reason?: Error): Promise<boolean> {
    if (entry.closePromise) return entry.closePromise;
    entry.closing = true;
    entry.controller.abort();
    const closed = entry.ready
      .then(
        (client) => this.closePhysical(client),
        (error: unknown) => {
          if (error instanceof TelegramSessionCloseError) throw error;
        },
      )
      .then(() => {
        if (this.entries.get(entry.key) === entry)
          this.entries.delete(entry.key);
        return true;
      });
    // Bound the caller's wait. Only the physical shutdown can free the key.
    let timer: NodeJS.Timeout;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), CLOSE_WAIT_MS);
      timer.unref();
    });
    entry.closePromise = Promise.race([closed, timeout]).finally(() =>
      clearTimeout(timer),
    );
    if (reason && !entry.invalidationNotified) {
      entry.invalidationNotified = true;
      const handlers = [...entry.invalidationHandlers];
      for (const handler of handlers)
        void Promise.resolve()
          .then(() => handler(reason))
          .catch(() => undefined);
    }
    return entry.closePromise;
  }

  async acquire(
    key: string | undefined,
    identity: string,
    open: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    cancellationMode: 'transport' | 'read' | 'borrower' = 'transport',
  ): Promise<T> {
    signal?.throwIfAborted();
    const entryKey = key ?? Symbol('unpersisted Telegram session');
    let entry = this.entries.get(entryKey);
    if (entry?.closing) {
      const closed = await this.wait(this.closeEntry(entry), signal);
      if (!closed && this.entries.get(entryKey) === entry)
        throw new TelegramSessionCloseError(
          'Telegram transport shutdown timed out',
        );
      return this.acquire(key, identity, open, signal, cancellationMode);
    }
    if (entry && entry.identity !== identity)
      throw new Error(
        'Telegram session credentials differ from the active connection',
      );
    if (!entry) {
      const controller = new AbortController();
      entry = {
        key: entryKey,
        identity,
        controller,
        references: 0,
        closing: false,
        invalidationHandlers: new Set(),
        handoffParticipants: new Map(),
        pendingCalls: 0,
        ready: Promise.resolve().then(() => open(controller.signal)),
      };
      this.entries.set(entryKey, entry);
      const created = entry;
      // A failed connect may be retried only after open confirmed cleanup.
      void created.ready.catch((error: unknown) => {
        if (error instanceof TelegramSessionCloseError) {
          created.closing = true;
        } else if (this.entries.get(entryKey) === created) {
          this.entries.delete(entryKey);
        }
      });
    }
    entry.references += 1;
    const borrowedEntry = entry;
    let client: T;
    try {
      client = await this.wait(entry.ready, signal);
      signal?.throwIfAborted();
      if (entry.closing) throw new Error('Telegram session is closing');
    } catch (error) {
      entry.references -= 1;
      if (!entry.references) void this.closeEntry(entry).catch(() => undefined);
      throw error;
    }
    const borrower: Borrower<T> = {
      entry,
      closed: false,
      signal,
      cancellationMode,
      pendingCalls: new Set(),
      invalidationHandlers: new Set(),
      removeAbort: () => undefined,
    };
    const methods = new Map<PropertyKey, unknown>();
    const proxy = new Proxy(client, {
      get: (target, property) => {
        if (property === 'destroy' || property === 'disconnect')
          return () => this.close(proxy);
        const value: unknown = Reflect.get(target, property, target);
        if (typeof value !== 'function' || property === 'onError') return value;
        if (!methods.has(property))
          methods.set(property, (...args: unknown[]) => {
            if (
              (borrower.closed || borrowedEntry.closing) &&
              property !== 'removeEventHandler'
            )
              throw new Error('Telegram session borrower is closed');
            const readSignal = telegramTrackedRead.getStore();
            readSignal?.throwIfAborted();
            const result: unknown = Reflect.apply(value, target, args);
            if (
              borrowedEntry.handoffParticipants.size &&
              result instanceof Promise
            ) {
              borrowedEntry.pendingCalls += 1;
              const finish = () => {
                if (!borrower.pendingCalls.delete(finish)) return;
                readSignal?.removeEventListener('abort', finish);
                borrowedEntry.pendingCalls -= 1;
              };
              borrower.pendingCalls.add(finish);
              readSignal?.addEventListener('abort', finish, { once: true });
              if (readSignal?.aborted) finish();
              void result.then(finish, finish);
            }
            return result;
          });
        return methods.get(property);
      },
      set: (target, property, value: unknown) => {
        if (
          (borrower.closed || borrowedEntry.closing) &&
          property !== 'onError'
        )
          throw new Error('Telegram session borrower is closed');
        return Reflect.set(target, property, value, target);
      },
    });
    this.borrowers.set(proxy, borrower);
    const onAbort = () => {
      if (borrower.cancellationMode !== 'transport') {
        void this.close(proxy).catch(() => undefined);
        return;
      }
      // Publication deadlines cancel physical work and invalidate siblings.
      void this.closeEntry(
        borrowedEntry,
        new Error(
          'Telegram shared transport was cancelled; reconnect required',
        ),
      ).catch(() => undefined);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    borrower.removeAbort = () => signal?.removeEventListener('abort', onAbort);
    if (signal?.aborted) {
      onAbort();
      await this.close(proxy);
      signal.throwIfAborted();
    }
    return proxy;
  }

  /** Returns false for external clients so the factory can close them directly. */
  async close(client: T): Promise<boolean> {
    const borrower = this.borrowers.get(client);
    if (!borrower) return false;
    if (!borrower.closed) {
      // A deadline wrapper may close before our own abort listener runs.
      if (borrower.signal?.aborted && borrower.cancellationMode === 'transport')
        void this.closeEntry(
          borrower.entry,
          new Error(
            'Telegram shared transport was cancelled; reconnect required',
          ),
        ).catch(() => undefined);
      borrower.closed = true;
      borrower.removeAbort();
      if (borrower.cancellationMode === 'read' && borrower.signal?.aborted)
        for (const finish of borrower.pendingCalls) finish();
      for (const handler of borrower.invalidationHandlers) {
        borrower.entry.invalidationHandlers.delete(handler);
        borrower.entry.handoffParticipants.delete(handler);
      }
      borrower.invalidationHandlers.clear();
      borrower.entry.references -= 1;
    }
    if (!borrower.entry.references || borrower.entry.closing)
      await this.closeEntry(borrower.entry);
    return true;
  }
}
