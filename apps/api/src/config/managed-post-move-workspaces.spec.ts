import { managedPostMoveWorkspaceIds } from './deployment-config';

const allowed = (value?: string) => [
  ...managedPostMoveWorkspaceIds({ MANAGED_POST_MOVES_WORKSPACE_IDS: value }),
];

describe('managed post move workspaces', () => {
  it('allows nobody when unset or empty', () => {
    expect(managedPostMoveWorkspaceIds({})).toEqual(new Set());
    expect(allowed('')).toEqual([]);
  });

  it('allows the exact listed workspaces', () => {
    expect(allowed('ws_test-2')).toEqual(['ws_test-2']);
    expect(allowed('ws-a,ws-b')).toEqual(['ws-a', 'ws-b']);
  });

  it.each([
    ' ws-a',
    'ws-a ',
    'ws-a, ws-b',
    'ws-a,,ws-b',
    'ws-a,',
    ',',
    '*',
    'ws a',
  ])('allows nobody for a malformed list %p', (value) =>
    expect(allowed(value)).toEqual([]),
  );
});
