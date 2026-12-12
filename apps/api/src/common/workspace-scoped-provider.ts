import { ContextIdFactory, type ModuleRef } from '@nestjs/core';

/**
 * Resolves a request-scoped provider outside an HTTP request, as if the
 * request had selected this workspace. Without it a user who belongs to
 * several workspaces would be served from the oldest one.
 */
export function resolveForWorkspace<T>(
  moduleRef: ModuleRef,
  provider: new (...args: never[]) => T,
  workspaceId: string,
) {
  const contextId = ContextIdFactory.create();
  moduleRef.registerRequestByContextId(
    { headers: { 'x-workspace-id': workspaceId } },
    contextId,
  );
  return moduleRef.resolve(provider, contextId, { strict: false });
}
