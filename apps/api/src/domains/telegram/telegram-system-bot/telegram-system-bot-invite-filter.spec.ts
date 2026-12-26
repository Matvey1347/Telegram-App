import { ownBotInviteEvent } from './telegram-system-bot-invite-filter';

describe('system bot invite event filter', () => {
  const link = { invite_link: 'https://t.me/+known', creator: { id: 8 } };
  const request = {
    update_id: 1,
    chat_join_request: {
      chat: { id: -1001234567890, type: 'channel' },
      from: { id: 9 },
      date: 100,
      invite_link: link,
    },
  };

  it('accepts a join request for a link owned by this bot', () => {
    expect(ownBotInviteEvent(request, '8')).toMatchObject({
      kind: 'REQUEST',
      chatId: '1234567890',
      url: 'https://t.me/+known',
      telegramUserId: '9',
    });
  });

  it('rejects missing links, foreign creators and non-channel events', () => {
    expect(
      ownBotInviteEvent(
        {
          ...request,
          chat_join_request: {
            ...request.chat_join_request,
            invite_link: undefined,
          },
        },
        '8',
      ),
    ).toBeNull();
    expect(ownBotInviteEvent(request, '99')).toBeNull();
    expect(
      ownBotInviteEvent(
        {
          ...request,
          chat_join_request: {
            ...request.chat_join_request,
            chat: { id: -1, type: 'group' },
          },
        },
        '8',
      ),
    ).toBeNull();
    expect(
      ownBotInviteEvent(
        {
          ...request,
          chat_join_request: {
            ...request.chat_join_request,
            invite_link: { ...link, invite_link: 'https://t.me/+known…' },
          },
        },
        '8',
      ),
    ).toBeNull();
  });
  it('recognises a restricted member entering without counting an existing restricted member twice', () => {
    const event = {
      update_id: 3,
      chat_member: {
        chat: request.chat_join_request.chat,
        date: 101,
        invite_link: link,
        old_chat_member: { status: 'left', user: { id: 9 } },
        new_chat_member: {
          status: 'restricted',
          is_member: true,
          user: { id: 9 },
        },
      },
    };
    expect(ownBotInviteEvent(event, '8')).toMatchObject({ kind: 'JOIN' });
    expect(
      ownBotInviteEvent(
        {
          ...event,
          chat_member: {
            ...event.chat_member,
            old_chat_member: {
              status: 'restricted',
              is_member: true,
              user: { id: 9 },
            },
          },
        },
        '8',
      ),
    ).toBeNull();
  });

  it('accepts a join transition and ignores unchanged membership', () => {
    const event = {
      update_id: 2,
      chat_member: {
        chat: request.chat_join_request.chat,
        date: 101,
        invite_link: link,
        old_chat_member: { status: 'left', user: { id: 9 } },
        new_chat_member: { status: 'member', user: { id: 9 } },
      },
    };
    expect(ownBotInviteEvent(event, '8')).toMatchObject({
      kind: 'JOIN',
      telegramUserId: '9',
    });
    expect(
      ownBotInviteEvent(
        {
          ...event,
          chat_member: {
            ...event.chat_member,
            old_chat_member: { status: 'member', user: { id: 9 } },
          },
        },
        '8',
      ),
    ).toBeNull();
  });
});
