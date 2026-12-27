import { BadRequestException } from '@nestjs/common';
import { createLeadType, listLeadCatalog } from './promo-lead-catalog';
import { listLeadTypes } from './promo-leads';

describe('workspace lead type catalog', () => {
  const setup = () => {
    const db = {
      promo: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ leadTypes: ['Спорт', 'Старый'] }]),
      },
      promoLeadType: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            {
              name: 'спорт',
              iconId: 'icon-1',
              icon: {
                id: 'icon-1',
                type: 'emoji',
                name: 'rocket',
                emoji: '🚀',
                imageUrl: null,
              },
            },
          ]),
        create: jest.fn().mockResolvedValue({ id: 'type-1' }),
      },
    };
    return db;
  };

  it('combines persistent and legacy types within the workspace', async () => {
    const db = setup();
    await expect(listLeadCatalog(db as never, 'workspace-a')).resolves.toEqual([
      {
        name: 'спорт',
        iconId: 'icon-1',
        iconPresentation: { type: 'unicode', value: '🚀', name: 'rocket' },
      },
      { name: 'Старый', iconId: null, iconPresentation: null },
    ]);
    expect(db.promoLeadType.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'workspace-a' } }),
    );
    expect(db.promo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-a', isLeads: true },
      }),
    );
  });

  it('persists a standalone type without creating a promo', async () => {
    const db = setup();
    await createLeadType(db as never, 'workspace-b', {
      name: '  Путешествия  ',
      iconId: null,
    });
    expect(db.promoLeadType.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'workspace-b',
        name: 'Путешествия',
        nameKey: 'путешествия',
        iconId: null,
      },
    });
  });

  it('exposes standalone types to the existing type picker', async () => {
    const db = setup();
    await expect(listLeadTypes(db as never, 'workspace-a')).resolves.toEqual([
      'спорт',
      'Старый',
    ]);
  });

  it('rejects empty names and legacy duplicates regardless of case', async () => {
    const db = setup();
    await expect(
      createLeadType(db as never, 'workspace-a', { name: ' ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      createLeadType(db as never, 'workspace-a', { name: 'СТАРЫЙ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.promoLeadType.create).not.toHaveBeenCalled();
  });
});
