import { isProductionBotInviteCreator } from './telegram-system-bot-creator';

describe('production bot invite creator', () => {
  it('uses the production bot ID, never a display name or local bot ID', () => {
    expect(isProductionBotInviteCreator('42', '42')).toBe(true);
    expect(isProductionBotInviteCreator('43', '42')).toBe(false);
    expect(isProductionBotInviteCreator('Nexeloq', '42')).toBe(false);
    expect(isProductionBotInviteCreator('42', null)).toBe(false);
  });
});
