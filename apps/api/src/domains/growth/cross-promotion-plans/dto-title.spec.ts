import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateCrossPromotionPlanDto,
  RenameCrossPromotionPlanDto,
} from './dto';

const titleErrors = (cls: new () => object, title: string, extra = {}) =>
  validateSync(plainToInstance(cls, { title, ...extra }) as object).filter(
    (error) => error.property === 'title',
  );

describe('cross promotion plan title validation', () => {
  it.each(['', '   '])('rejects blank title %j on create and rename', (title) => {
    expect(titleErrors(CreateCrossPromotionPlanDto, title)).toHaveLength(1);
    expect(titleErrors(RenameCrossPromotionPlanDto, title)).toHaveLength(1);
  });

  it('accepts a generated title', () => {
    expect(titleErrors(CreateCrossPromotionPlanDto, 'Acme · 5/12')).toHaveLength(0);
    expect(titleErrors(RenameCrossPromotionPlanDto, 'Acme · 5/12')).toHaveLength(0);
  });
});
