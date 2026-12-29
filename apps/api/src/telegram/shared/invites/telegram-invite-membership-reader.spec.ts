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
  it('pages newest first until a short page and reports the newest event id', async () => {
    const pages = [[leaveEvent(5), leaveEvent(4)], [leaveEvent(3)]];
    const requests: Array<{ maxId: unknown; limit: number }> = [];
    const invoke = jest.fn(async (request: Api.channels.GetAdminLog) => {
      requests.push({ maxId: request.maxId, limit: request.limit });
      return { events: pages.shift() ?? [] };
    });

    const read = await readInviteMembershipEvents(invoke as never, {} as never, { limit: 2 });

    expect(read.events.map((event) => event.eventId)).toEqual(['3', '4', '5']);
    expect(read.newestEventId).toBe('5');
    expect(read.truncated).toBe(false);
    expect(read.diagnostics).toEqual({ pages: 2, events: 3, actions: { ChannelAdminLogEventActionParticipantLeave: 3 } });
    expect(String(requests[1].maxId)).toBe('4');
  });

  it('asks only for events after the saved position', async () => {
    const invoke = jest.fn(async () => ({ events: [] }));
    await readInviteMembershipEvents(invoke as never, {} as never, { minEventId: '42' });
    const request = invoke.mock.calls[0] as unknown as [Api.channels.GetAdminLog];
    expect(String(request[0].minId)).toBe('42');
    expect(request[0].eventsFilter).toMatchObject({ join: true, leave: true, invite: true });
  });

  it('reads the whole backlog after a long gap before reporting the newest id', async () => {
    // 450 events between runs: more than the old five pages of 100 would reach.
    let next = 450;
    const invoke = jest.fn(async (request: Api.channels.GetAdminLog) => {
      const floor = Number(String(request.minId));
      const page: Api.ChannelAdminLogEvent[] = [];
      while (page.length < request.limit && next > floor) page.push(leaveEvent(next--));
      return { events: page };
    });
    const read = await readInviteMembershipEvents(invoke as never, {} as never, { minEventId: '0' });
    expect(read.events).toHaveLength(450);
    expect(read.truncated).toBe(false);
    expect(read.newestEventId).toBe('450');
  });

  it('flags a read cut short by the page cap', async () => {
    let id = 100;
    const invoke = jest.fn(async () => ({ events: [leaveEvent(id--)] }));
    const read = await readInviteMembershipEvents(invoke as never, {} as never, { limit: 1, maxPages: 3 });
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(read.truncated).toBe(true);
  });
});

describe('readInviteMembershipEvents across several runs', () => {
  it('reads more than 500 new events in one run and only new ones in the next', async () => {
    const log: number[] = [];
    const invoke = async (request: Api.channels.GetAdminLog) => {
      const min = Number(String(request.minId));
      const max = Number(String(request.maxId)) || Infinity;
      const page = log.filter((id) => id > min && id < max).sort((a, b) => b - a).slice(0, request.limit);
      return { events: page.map(leaveEvent) };
    };
    for (let id = 1; id <= 650; id += 1) log.push(id);
    const first = await readInviteMembershipEvents(invoke as never, {} as never);
    expect(first.events).toHaveLength(650);
    expect(first.truncated).toBe(false);
    for (let id = 651; id <= 660; id += 1) log.push(id);
    const second = await readInviteMembershipEvents(invoke as never, {} as never, {
      minEventId: first.newestEventId,
    });
    expect(second.events.map((event) => event.eventId)).toEqual(
      Array.from({ length: 10 }, (_, i) => String(651 + i)),
    );
  });
});
