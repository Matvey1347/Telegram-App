import { Api } from 'telegram';
import { parseInviteMembershipEvents } from './telegram-invite-membership-events';

const at = (s: number) => s;
const joinByInvite = (id: number, userId: number, date: number, link: string) =>
  ({
    id: BigInt(id),
    date: at(date),
    userId: BigInt(userId),
    action: new Api.ChannelAdminLogEventActionParticipantJoinByInvite({
      invite: new Api.ChatInviteExported({
        link,
        adminId: 1 as never,
        date: 1,
      }),
    }),
  }) as unknown as Api.ChannelAdminLogEvent;
const leave = (id: number, userId: number, date: number) =>
  ({
    id: BigInt(id),
    date: at(date),
    userId: BigInt(userId),
    action: new Api.ChannelAdminLogEventActionParticipantLeave(),
  }) as unknown as Api.ChannelAdminLogEvent;
const plainJoin = (id: number, userId: number, date: number) =>
  ({
    id: BigInt(id),
    date: at(date),
    userId: BigInt(userId),
    action: new Api.ChannelAdminLogEventActionParticipantJoin(),
  }) as unknown as Api.ChannelAdminLogEvent;

describe('parseInviteMembershipEvents', () => {
  it('keeps joins by invite link and leaves, oldest first, ignoring other actions', () => {
    const events = [
      leave(4, 10, 400),
      plainJoin(3, 11, 300),
      joinByInvite(2, 10, 200, 'https://t.me/+AAA'),
      joinByInvite(1, 12, 100, 'https://t.me/+BBB'),
    ];
    expect(parseInviteMembershipEvents(events)).toEqual([
      { kind: 'join', userId: '12', at: new Date(100_000), link: 'https://t.me/+BBB' },
      { kind: 'join', userId: '10', at: new Date(200_000), link: 'https://t.me/+AAA' },
      { kind: 'leave', userId: '10', at: new Date(400_000) },
    ]);
  });

  it('skips events without a user id', () => {
    const broken = { ...leave(1, 10, 100), userId: undefined } as unknown as Api.ChannelAdminLogEvent;
    expect(parseInviteMembershipEvents([broken])).toEqual([]);
  });
});
