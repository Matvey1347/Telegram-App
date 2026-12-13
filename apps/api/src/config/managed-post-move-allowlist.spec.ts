import { managedPostMoveAllowlist } from './deployment-config';

const workspaces = (value?: string) => [
  ...managedPostMoveAllowlist({ MANAGED_POST_MOVES_WORKSPACE_IDS: value })
    .workspaceIds,
];
const channels = (value?: string) => [
  ...managedPostMoveAllowlist({ MANAGED_POST_MOVES_CHANNEL_IDS: value })
    .channelIds,
];
const malformed = [
  ' ws-a',
  'ws-a ',
  'ws-a, ws-b',
  'ws-a,,ws-b',
  'ws-a,',
  ',',
  '*',
  'ws a',
];

describe('managed post move allowlist', () => {
  it('allows nobody when unset or empty', () => {
    expect(managedPostMoveAllowlist({})).toEqual({
      workspaceIds: new Set(),
      channelIds: new Set(),
    });
    expect(workspaces('')).toEqual([]);
    expect(channels('')).toEqual([]);
  });

  it('allows the exact listed workspaces and channels', () => {
    expect(workspaces('ws_test-2')).toEqual(['ws_test-2']);
    expect(workspaces('ws-a,ws-b')).toEqual(['ws-a', 'ws-b']);
    expect(channels('ch-test-2')).toEqual(['ch-test-2']);
  });

  it('never takes one list for the other', () => {
    expect([
      ...managedPostMoveAllowlist({ MANAGED_POST_MOVES_WORKSPACE_IDS: 'ws-a' })
        .channelIds,
    ]).toEqual([]);
  });

  it.each(malformed)('allows no workspace for a malformed list %p', (value) =>
    expect(workspaces(value)).toEqual([]),
  );

  it.each(malformed)('allows no channel for a malformed list %p', (value) =>
    expect(channels(value)).toEqual([]),
  );
});
