import { Api } from 'telegram';
import { parseInviteMembershipEvents } from './telegram-invite-membership-events';

const invite = (link: string) => new Api.ChatInviteExported({ link, adminId: 1 as never, date: 1 });
const event = (id: number, userId: number, date: number, action: unknown) =>
  ({ id: BigInt(id), date, userId: BigInt(userId), action }) as unknown as Api.ChannelAdminLogEvent;

describe('parseInviteMembershipEvents', () => {
  it('keeps joins by link, joins by approved request and leaves, ordered by event id', () => {
    const events = [
      event(4, 10, 100, new Api.ChannelAdminLogEventActionParticipantLeave()),
      event(3, 11, 100, new Api.ChannelAdminLogEventActionParticipantJoin()),
      event(2, 13, 100, new Api.ChannelAdminLogEventActionParticipantJoinByRequest({ invite: invite('https://t.me/+REQ'), approvedBy: 1 as never })),
      event(1, 10, 100, new Api.ChannelAdminLogEventActionParticipantJoinByInvite({ invite: invite('https://t.me/+AAA') })),
    ];
    expect(parseInviteMembershipEvents(events)).toEqual([
      { kind: 'join', eventId: '1', userId: '10', at: new Date(100_000), link: 'https://t.me/+AAA' },
      { kind: 'join', eventId: '2', userId: '13', at: new Date(100_000), link: 'https://t.me/+REQ' },
      { kind: 'join', eventId: '3', userId: '11', at: new Date(100_000), link: null },
      { kind: 'leave', eventId: '4', userId: '10', at: new Date(100_000) },
    ]);
  });

  it('skips events without a user id', () => {
    expect(parseInviteMembershipEvents([{ ...event(1, 10, 100, new Api.ChannelAdminLogEventActionParticipantLeave()), userId: undefined } as never])).toEqual([]);
  });

  it('keeps an approved request when Telegram supplies no link', () => {
    const action = new Api.ChannelAdminLogEventActionParticipantJoinByRequest({
      invite: new Api.ChatInvitePublicJoinRequests(), approvedBy: 1 as never,
    });
    expect(parseInviteMembershipEvents([event(7, 42, 100, action)])).toEqual([
      { kind: 'join', eventId: '7', userId: '42', at: new Date(100_000), link: null },
    ]);
  });

  it('uses the invited participant rather than the administrator as the member', () => {
    const action = new Api.ChannelAdminLogEventActionParticipantInvite({
      participant: new Api.ChannelParticipant({ userId: 42 as never, date: 1 }),
    });
    expect(parseInviteMembershipEvents([event(8, 99, 100, action)])).toEqual([
      { kind: 'join', eventId: '8', userId: '42', at: new Date(100_000), link: null },
    ]);
  });
});
