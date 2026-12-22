import {
  readCoordinatedAutopilot,
  coordinatedWindow,
} from './telegram-ai-posting-coordinated-window';

const config = readCoordinatedAutopilot(
  JSON.stringify({
    workspaceId: 'test-workspace',
    channelIds: ['a', 'b', 'c', 'd', 'e'],
    firstRunOn: '2027-01-08',
    firstThrough: '2027-01-30',
  }),
);

it('keeps the same batch across restarts and includes the last Kyiv day', () => {
  const first = coordinatedWindow(
    config.dates!,
    new Date('2027-01-08T06:00:00Z'),
  );
  expect(first).toMatchObject({
    start: new Date('2027-01-07T22:00:00Z'),
    end: new Date('2027-01-30T22:00:00Z'),
    nextStart: new Date('2027-01-27T22:00:00Z'),
  });
  expect(
    coordinatedWindow(config.dates!, new Date('2027-01-09T06:00:00Z')),
  ).toEqual(first);
});

it('preserves local midnight across a daylight saving transition', () => {
  expect(
    coordinatedWindow(config.dates!, new Date('2027-03-29T06:00:00Z')),
  ).toMatchObject({
    end: new Date('2027-04-20T21:00:00Z'),
  });
});

it('holds a valid allowlist if its dates are invalid and fails closed for unreadable scope', () => {
  expect(
    readCoordinatedAutopilot(
      JSON.stringify({
        workspaceId: 'ws',
        channelIds: ['a', 'b', 'c', 'd', 'e'],
        firstRunOn: 'invalid',
        firstThrough: '2027-01-30',
      }),
    ),
  ).toMatchObject({
    scope: { workspaceId: 'ws' },
    dates: null,
    forceStockOnly: false,
  });
  expect(readCoordinatedAutopilot('{broken')).toMatchObject({
    scope: null,
    dates: null,
    forceStockOnly: true,
  });
  expect(readCoordinatedAutopilot()).toMatchObject({
    scope: null,
    dates: null,
    forceStockOnly: false,
  });
});
