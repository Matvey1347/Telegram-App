import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ScheduledTaskLockService } from '../../operations/scheduled-tasks/scheduled-task-lock.service';

// A StringSession is an MTProto authorization key, not a reconnectable socket
// credential. Telegram revokes it when two API instances connect with it at
// once. This one shared lease makes the CRM live runtime single-instance while
// preserving failover after a bounded expiry.
const LEASE_KEY = 'telegram-crm-runtime';
export const CRM_RUNTIME_LEASE_TTL_MS = 90_000;
const LEASE_RENEWAL_MS = 30_000;

@Injectable()
export class TelegramCrmRuntimeLeaseService {
  private ownerId?: string;
  private acquisition?: Promise<boolean>;
  private releasing?: Promise<void>;
  private renewalTimer?: NodeJS.Timeout;
  private renewingOwner?: string;

  constructor(private readonly locks: ScheduledTaskLockService) {}

  async acquire() {
    if (this.releasing) return false;
    if (this.ownerId) return true;
    if (this.acquisition) return this.acquisition;
    const ownerId = randomUUID();
    const pending = this.locks
      .acquire({
        lockKey: LEASE_KEY,
        taskKey: LEASE_KEY,
        workspaceId: null,
        ownerId,
        ttlMs: CRM_RUNTIME_LEASE_TTL_MS,
      })
      .then(async (acquired) => {
        if (!acquired) return false;
        if (this.releasing) {
          await this.locks.release(LEASE_KEY, ownerId);
          return false;
        }
        this.ownerId = ownerId;
        return true;
      });
    this.acquisition = pending;
    try {
      return await pending;
    } finally {
      if (this.acquisition === pending) this.acquisition = undefined;
    }
  }

  startRenewing(onLost: () => void) {
    const ownerId = this.ownerId;
    if (!ownerId || this.renewalTimer) return;
    this.renewalTimer = setInterval(() => {
      void this.renew(ownerId, onLost);
    }, LEASE_RENEWAL_MS);
    this.renewalTimer.unref?.();
  }

  async release() {
    if (this.releasing) return this.releasing;
    if (this.renewalTimer) clearInterval(this.renewalTimer);
    this.renewalTimer = undefined;
    const ownerId = this.ownerId;
    this.ownerId = undefined;
    const acquiring = this.acquisition;
    // While release is in flight, a pending acquisition must return false and
    // release its own token instead of starting a transport.
    const pending = (async () => {
      if (acquiring) await acquiring;
      if (ownerId) await this.locks.release(LEASE_KEY, ownerId);
    })();
    this.releasing = pending;
    try {
      await pending;
    } finally {
      if (this.releasing === pending) this.releasing = undefined;
    }
  }

  private async renew(ownerId: string, onLost: () => void) {
    if (this.ownerId !== ownerId) return;
    if (this.renewingOwner === ownerId) {
      // A stalled renewal is not proof of ownership. Close the local runtime
      // on the existing next tick; do not release or overlap the live DB request.
      this.lose(ownerId, onLost);
      return;
    }
    this.renewingOwner = ownerId;
    try {
      const renewal = await this.locks.renew(
        LEASE_KEY,
        ownerId,
        CRM_RUNTIME_LEASE_TTL_MS,
      );
      if (renewal.count === 1) return;
    } catch {
      // A database failure means we can no longer prove exclusive ownership.
    } finally {
      if (this.renewingOwner === ownerId) this.renewingOwner = undefined;
    }
    this.lose(ownerId, onLost);
  }

  private lose(ownerId: string, onLost: () => void) {
    // A late result for a released lease must not stop the replacement owner.
    if (this.ownerId !== ownerId) return;
    this.ownerId = undefined;
    if (this.renewalTimer) clearInterval(this.renewalTimer);
    this.renewalTimer = undefined;
    onLost();
  }
}
