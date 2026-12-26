import { isProductionBotInviteCreator } from './telegram-system-bot-creator';

describe('production bot invite creator', () => {
  it('uses the production bot ID, never a display name or local bot ID', () => {
    expect(isProductionBotInviteCreator('42', '42:secret')).toBe(true);
    expect(isProductionBotInviteCreator('43', '42:secret')).toBe(false);
    expect(isProductionBotInviteCreator('Nexeloq', '42:secret')).toBe(false);
    expect(isProductionBotInviteCreator('42', '')).toBe(false);
  });
});
