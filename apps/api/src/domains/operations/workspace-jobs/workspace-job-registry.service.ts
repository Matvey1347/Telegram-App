import { Injectable } from '@nestjs/common';
import type { WorkspaceJobKind } from '@telegram-system/shared';

export type WorkspaceJobAccessTarget = {
  workspaceId: string;
  subjectType: string | null;
  subjectId: string | null;
};

/**
 * Port a section implements for its own job kind and registers at module
 * init. This module never imports section code; execution joins the port
 * together with the runner.
 */
export type WorkspaceJobKindDefinition = {
  kind: WorkspaceJobKind;
  /** Section-level access for members other than the job author. */
  authorize(
    userId: string,
    job: WorkspaceJobAccessTarget,
    action: 'view' | 'manage',
  ): Promise<boolean>;
};

@Injectable()
export class WorkspaceJobRegistry {
  private readonly definitions = new Map<string, WorkspaceJobKindDefinition>();

  register(definition: WorkspaceJobKindDefinition) {
    if (this.definitions.has(definition.kind)) {
      throw new Error(`Job kind ${definition.kind} is already registered`);
    }
    this.definitions.set(definition.kind, definition);
  }

  get(kind: string) {
    return this.definitions.get(kind);
  }
}
