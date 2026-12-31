import { BadRequestException } from '@nestjs/common';
import {
  createLeadType,
  listLeadCatalog,
  updateLeadType,
} from './promo-lead-catalog';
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
        findMany: jest.fn().mockResolvedValue([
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
        upsert: jest.fn().mockResolvedValue({ id: 'type-1' }),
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
        color: null,
        iconPresentation: { type: 'unicode', value: '🚀', name: 'rocket' },
      },
      { name: 'Старый', iconId: null, color: null, iconPresentation: null },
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
    expect(db.promoLeadType.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_nameKey: {
          workspaceId: 'workspace-b',
          nameKey: 'путешествия',
        },
      },
      create: {
        workspaceId: 'workspace-b',
        name: 'Путешествия',
        nameKey: 'путешествия',
        iconId: null,
      },
      update: { nameKey: 'путешествия' },
    });
  });

  it('stores the chosen color when creating a type', async () => {
    const db = setup();
    await createLeadType(db as never, 'workspace-b', {
      name: 'Путешествия',
      iconId: null,
      color: '#3b82f6',
    });
    expect(db.promoLeadType.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ color: '#3b82f6' }),
      }),
    );
  });

  it('does not change an existing type when creating a duplicate', async () => {
    const db = setup();
    await createLeadType(db as never, 'workspace-a', {
      name: 'СПОРТ',
      iconId: null,
      color: '#3b82f6',
    });
    expect(db.promoLeadType.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { nameKey: 'спорт' } }),
    );
  });

  it('returns a stored color and a neutral value for legacy types', async () => {
    const db = setup();
    db.promoLeadType.findMany.mockResolvedValue([
      { name: 'спорт', iconId: null, icon: null, color: '#3b82f6' },
    ]);
    const types = await listLeadCatalog(db as never, 'workspace-a');
    expect(types).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'спорт', color: '#3b82f6' }),
        expect.objectContaining({ name: 'Старый', color: null }),
      ]),
    );
  });

  it('updates the icon and color of a legacy type in the current workspace', async () => {
    const db = setup();
    await updateLeadType(db as never, 'workspace-a', {
      name: 'СТАРЫЙ',
      iconId: null,
      color: '#ef4444',
    });
    expect(db.promoLeadType.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId_nameKey: {
            workspaceId: 'workspace-a',
            nameKey: 'старый',
          },
        },
        create: expect.objectContaining({
          name: 'Старый',
          iconId: null,
          color: '#ef4444',
        }),
        update: { iconId: null, color: '#ef4444' },
      }),
    );
  });

  it('exposes standalone types to the existing type picker', async () => {
    const db = setup();
    await expect(listLeadTypes(db as never, 'workspace-a')).resolves.toEqual([
      'спорт',
      'Старый',
    ]);
  });

  it('rejects empty names', async () => {
    const db = setup();
    await expect(
      createLeadType(db as never, 'workspace-a', { name: ' ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.promoLeadType.upsert).not.toHaveBeenCalled();
  });

  it('keeps a legacy type unchanged when created again using different casing', async () => {
    const db = setup();
    db.promoLeadType.upsert.mockResolvedValue({
      id: 'legacy',
      name: 'Старый',
      iconId: null,
    });
    await expect(
      createLeadType(db as never, 'workspace-a', {
        name: '  СТАРЫЙ  ',
        iconId: 'icon-2',
      }),
    ).resolves.toMatchObject({ name: 'Старый', iconId: null });
    expect(db.promoLeadType.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_nameKey: { workspaceId: 'workspace-a', nameKey: 'старый' },
      },
      create: {
        workspaceId: 'workspace-a',
        name: 'Старый',
        nameKey: 'старый',
        iconId: null,
      },
      update: { nameKey: 'старый' },
    });
  });

  it('keeps an existing icon when no new icon was selected', async () => {
    const db = setup();
    await createLeadType(db as never, 'workspace-a', {
      name: 'СПОРТ',
      iconId: null,
    });
    expect(db.promoLeadType.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { nameKey: 'спорт' } }),
    );
  });
});
