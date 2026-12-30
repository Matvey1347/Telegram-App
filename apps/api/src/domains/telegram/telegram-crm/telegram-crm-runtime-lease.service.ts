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
  private readonly ownerId = randomUUID();
  private renewalTimer?: NodeJS.Timeout;
  private ownsLease = false;
  private acquiring?: Promise<boolean>;

  constructor(private readonly locks: ScheduledTaskLockService) {}

  async acquire() {
    if (this.ownsLease) return true;
    if (!this.acquiring) {
      this.acquiring = this.locks
        .acquire({
          lockKey: LEASE_KEY,
          taskKey: LEASE_KEY,
          workspaceId: null,
          ownerId: this.ownerId,
          ttlMs: CRM_RUNTIME_LEASE_TTL_MS,
        })
        .then((acquired) => {
          this.ownsLease = acquired;
          return acquired;
        })
        .finally(() => {
          this.acquiring = undefined;
        });
    }
    return this.acquiring;
  }

  startRenewing(onLost: () => void) {
    if (!this.ownsLease || this.renewalTimer) return;
    this.renewalTimer = setInterval(() => {
      void this.renew(onLost);
    }, LEASE_RENEWAL_MS);
    this.renewalTimer.unref?.();
  }

  stopRenewing() {
    if (this.renewalTimer) clearInterval(this.renewalTimer);
    this.renewalTimer = undefined;
  }

  async release() {
    await this.acquiring?.catch(() => false);
    this.stopRenewing();
    if (!this.ownsLease) return;
    this.ownsLease = false;
    await this.locks.release(LEASE_KEY, this.ownerId);
  }

  private async renew(onLost: () => void) {
    if (!this.ownsLease) return;
    try {
      const renewal = await this.locks.renew(
        LEASE_KEY,
        this.ownerId,
        CRM_RUNTIME_LEASE_TTL_MS,
      );
      if (renewal.count === 1) return;
    } catch {
      // A database failure means we can no longer prove exclusive ownership.
    }
    this.ownsLease = false;
    if (this.renewalTimer) clearInterval(this.renewalTimer);
    this.renewalTimer = undefined;
    onLost();
  }
}
