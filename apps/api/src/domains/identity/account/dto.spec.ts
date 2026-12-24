import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateAppearanceDto, UpdateLocaleDto, UpdateMeDto } from './dto';

describe('UpdateMeDto locale preference', () => {
  it.each(['en', 'ru'])('accepts supported locale %s', (locale) => {
    expect(validateSync(plainToInstance(UpdateMeDto, { locale }))).toEqual([]);
  });

  it('rejects unsupported locale before persistence', () => {
    const errors = validateSync(plainToInstance(UpdateMeDto, { locale: 'de' }));
    expect(errors[0]?.property).toBe('locale');
  });

  it('requires a supported locale on the narrow preference endpoint', () => {
    expect(
      validateSync(plainToInstance(UpdateLocaleDto, {}))[0]?.property,
    ).toBe('locale');
    expect(
      validateSync(plainToInstance(UpdateLocaleDto, { locale: 'ru' })),
    ).toEqual([]);
  });
});

describe('UpdateAppearanceDto', () => {
  it('accepts only a known design and theme pair', () => {
    const errors = (appearance?: string) => validateSync(plainToInstance(UpdateAppearanceDto, { appearance }));
    expect(errors('v2.system')).toEqual([]);
    expect(errors('classic.light')).toEqual([]);
    for (const value of [undefined, 'v2', 'v3.dark', 'v2.dark; Path=/']) {
      expect(errors(value)[0]?.property).toBe('appearance');
    }
  });
});
