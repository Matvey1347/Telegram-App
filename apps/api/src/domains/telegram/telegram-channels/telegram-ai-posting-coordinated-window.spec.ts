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
  const first = coordinatedWindow(config!, new Date('2027-01-08T06:00:00Z'));
  expect(first).toMatchObject({
    start: new Date('2027-01-07T22:00:00Z'),
    end: new Date('2027-01-30T22:00:00Z'),
    nextStart: new Date('2027-01-27T22:00:00Z'),
  });
  expect(coordinatedWindow(config!, new Date('2027-01-09T06:00:00Z'))).toEqual(
    first,
  );
});

it('preserves local midnight across a daylight saving transition', () => {
  expect(
    coordinatedWindow(config!, new Date('2027-03-29T06:00:00Z')),
  ).toMatchObject({
    end: new Date('2027-04-20T21:00:00Z'),
  });
});
