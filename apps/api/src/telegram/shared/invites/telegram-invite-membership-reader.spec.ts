import { Api } from 'telegram';
import { readInviteMembershipEvents } from './telegram-invite-membership-reader';

const leaveEvent = (id: number) =>
  ({
    id: BigInt(id),
    date: 100,
    userId: BigInt(id),
    action: new Api.ChannelAdminLogEventActionParticipantLeave(),
  }) as unknown as Api.ChannelAdminLogEvent;

describe('readInviteMembershipEvents', () => {
  it('pages the admin log newest first until a short page and parses the events', async () => {
    const pages = [[leaveEvent(5), leaveEvent(4)], [leaveEvent(3)]];
    const requests: Array<{ maxId: unknown; limit: number }> = [];
    const invoke = jest.fn(async (request: Api.channels.GetAdminLog) => {
      requests.push({ maxId: request.maxId, limit: request.limit });
      return { events: pages.shift() ?? [] };
    });

    const events = await readInviteMembershipEvents(invoke as never, {} as never, { limit: 2 });

    expect(events.map((event) => event.eventId)).toEqual(['3', '4', '5']);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(String(requests[1].maxId)).toBe('4');
    expect(requests[0].limit).toBe(2);
  });

  it('stops at the page cap', async () => {
    let id = 100;
    const invoke = jest.fn(async () => ({ events: [leaveEvent(id--)] }));
    await readInviteMembershipEvents(invoke as never, {} as never, { limit: 1, maxPages: 3 });
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});
