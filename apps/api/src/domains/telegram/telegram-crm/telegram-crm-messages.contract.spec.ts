import {
  CRM_MESSAGE_DIRECTIONS,
  CRM_MESSAGE_ORIGINS,
  type CrmDeliveryState,
  type CrmMessageListItem,
  type CrmMessagesCursorPage,
  type CrmReadState,
} from '@telegram-system/shared';

/** Characterization of the public CRM message contract (STRUCT-07). */
describe('CRM messages shared contract', () => {
  it('keeps message direction and origin constants', () => {
    expect([...CRM_MESSAGE_DIRECTIONS]).toEqual(['INBOUND', 'OUTBOUND']);
    expect([...CRM_MESSAGE_ORIGINS]).toEqual([
      'MANUAL',
      'SYSTEM',
      'TELEGRAM_SYNC',
    ]);
  });

  it('keeps the serialized message page shape', () => {
    const readState: CrmReadState = 'READ';
    const deliveryState: CrmDeliveryState = 'DELIVERED';
    const item: CrmMessageListItem = {
      id: 'm1',
      workspaceId: 'w1',
      conversationId: 'c1',
      telegramMessageId: '10',
      telegramMessageIdNumeric: 10,
      clientIdempotencyKey: null,
      mtprotoAccountId: 'a1',
      direction: 'OUTBOUND',
      origin: 'MANUAL',
      sentByMemberId: 'u1',
      text: 'hi',
      contentMetadata: null,
      sentAt: '2026-12-01T00:00:00.000Z',
      editedAt: null,
      readState,
      deliveryState,
      createdAt: '2026-12-01T00:00:00.000Z',
      account: { id: 'a1', label: 'L', username: null, photoUrl: null },
      sentByMember: {
        id: 'u1',
        name: 'N',
        email: null,
        avatarPresentation: null,
      },
    };
    const page: CrmMessagesCursorPage = {
      items: [item],
      nextCursor: null,
      hasMore: false,
    };
    expect(JSON.parse(JSON.stringify(page))).toEqual(page);
  });
});
