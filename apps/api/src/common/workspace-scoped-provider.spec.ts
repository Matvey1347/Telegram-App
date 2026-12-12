import type { ModuleRef } from '@nestjs/core';
import { resolveForWorkspace } from './workspace-scoped-provider';

describe('resolveForWorkspace', () => {
  it('resolves the provider for a request that selected the workspace', async () => {
    class Provider {}
    const instance = new Provider();
    const registered: { request: unknown; contextId: unknown }[] = [];
    const moduleRef = {
      registerRequestByContextId: (request: unknown, contextId: unknown) =>
        registered.push({ request, contextId }),
      resolve: jest.fn(() => Promise.resolve(instance)),
    };

    await expect(
      resolveForWorkspace(
        moduleRef as unknown as ModuleRef,
        Provider,
        'workspace-7',
      ),
    ).resolves.toBe(instance);

    expect(registered).toHaveLength(1);
    expect(registered[0].request).toEqual({
      headers: { 'x-workspace-id': 'workspace-7' },
    });
    expect(moduleRef.resolve).toHaveBeenCalledWith(
      Provider,
      registered[0].contextId,
      { strict: false },
    );
  });
});
