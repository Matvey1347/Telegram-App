import { crmChatRollout } from './deployment-config';
describe('chat rollout', () => {
  it('defaults to authorized chat actions and attachment reads', () =>
    expect(crmChatRollout({})).toEqual({ actions: true, media: true }));
  it('supports disabling actions and media independently', () =>
    expect(
      crmChatRollout({
        CRM_CHAT_ACTIONS_ENABLED: 'false',
        CRM_CHAT_MEDIA_ENABLED: 'false',
      }),
    ).toEqual({ actions: false, media: false }));
  it('rejects invalid deployment booleans', () =>
    expect(() => crmChatRollout({ CRM_CHAT_ACTIONS_ENABLED: 'yes' })).toThrow(
      'must be true or false',
    ));
});
