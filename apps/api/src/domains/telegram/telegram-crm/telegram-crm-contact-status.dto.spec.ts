import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateCrmContactDto } from './telegram-crm.dto';

describe('CRM client status request', () => {
  const validation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const parse = (body: unknown) => validation.transform(body, {
    type: 'body',
    metatype: UpdateCrmContactDto,
  });

  it.each(['INTERESTED', 'CLOSED', 'HUMAN_REVIEW'])('accepts the manual status %s in the update body', async (manualSalesStatus) => {
    await expect(parse({ manualSalesStatus })).resolves.toMatchObject({ manualSalesStatus });
  });

  it.each(['NO_REPLY', 'SCHEDULED', 'UNKNOWN'])('rejects the unsupported manual status %s', async (manualSalesStatus) => {
    await expect(parse({ manualSalesStatus })).rejects.toBeInstanceOf(BadRequestException);
  });
});
