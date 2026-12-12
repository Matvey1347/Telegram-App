import {
  Controller,
  Get,
  HttpStatus,
  type INestApplication,
  Param,
  Patch,
  Scope,
  UseGuards,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { StructuredHttpException } from '../../../common/http/structured-http-error';
import { WorkspaceJobSubjectIdle } from './workspace-job-subject-idle.guard';
import { WorkspaceJobsService } from './workspace-jobs.service';

@Controller('plans')
class PlansController {
  @Get(':id')
  read(@Param('id') id: string) {
    return { read: id };
  }

  @Patch(':id')
  @UseGuards(WorkspaceJobSubjectIdle('CROSS_PROMOTION_PLAN'))
  change(@Param('id') id: string) {
    return { changed: id };
  }

  @Patch('sales/:saleId')
  @UseGuards(WorkspaceJobSubjectIdle('TELEGRAM_AD_SALE', 'saleId'))
  changeSale(@Param('saleId') id: string) {
    return { changed: id };
  }
}

describe('WorkspaceJobSubjectIdle', () => {
  let app: INestApplication;
  /** Item id → id of its unfinished job. */
  const busy = new Map<string, string>();
  const assertSubjectIdle = jest.fn(
    (_userId: string, subject: { type: string; id: string }) => {
      const jobId = busy.get(`${subject.type}:${subject.id}`);
      return jobId
        ? Promise.reject(
            new StructuredHttpException(HttpStatus.CONFLICT, {
              code: 'WORKSPACE_JOB_SUBJECT_BUSY',
              message: 'Another job is already running for this item',
              details: { jobId },
            }),
          )
        : Promise.resolve();
    },
  );

  const http = () =>
    request(app.getHttpServer() as Parameters<typeof request>[0]);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PlansController],
      providers: [
        {
          // As in the application, where the service depends on the request.
          provide: WorkspaceJobsService,
          scope: Scope.REQUEST,
          useFactory: () => ({ assertSubjectIdle }),
        },
      ],
    }).compile();
    app = module.createNestApplication();
    // Stands in for the authentication guard of a real controller.
    app.use(
      (
        req: { user?: object; headers: Record<string, string> },
        _res: unknown,
        next: () => void,
      ) => {
        if (!req.headers.anonymous) req.user = { sub: 'user-1' };
        next();
      },
    );
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    busy.clear();
    assertSubjectIdle.mockClear();
  });

  it('lets a change through while the item has no unfinished job', async () => {
    await http().patch('/plans/plan-1').expect(200, { changed: 'plan-1' });
    expect(assertSubjectIdle).toHaveBeenCalledWith('user-1', {
      type: 'CROSS_PROMOTION_PLAN',
      id: 'plan-1',
    });
  });

  it('answers a change of a busy item with the job that holds it', async () => {
    busy.set('CROSS_PROMOTION_PLAN:plan-1', 'job-7');

    await http()
      .patch('/plans/plan-1')
      .expect(409, {
        code: 'WORKSPACE_JOB_SUBJECT_BUSY',
        message: 'Another job is already running for this item',
        details: { jobId: 'job-7' },
      });
    await http().patch('/plans/plan-2').expect(200, { changed: 'plan-2' });
  });

  it('does not stand in the way of reading a busy item', async () => {
    busy.set('CROSS_PROMOTION_PLAN:plan-1', 'job-7');

    await http().get('/plans/plan-1').expect(200, { read: 'plan-1' });
    expect(assertSubjectIdle).not.toHaveBeenCalled();
  });

  it('refuses a request that carries no user instead of failing', async () => {
    await http().patch('/plans/plan-1').set('anonymous', '1').expect(401);
    expect(assertSubjectIdle).not.toHaveBeenCalled();
  });

  it('reads the item id from the named route parameter', async () => {
    busy.set('TELEGRAM_AD_SALE:sale-1', 'job-9');

    await http().patch('/plans/sales/sale-1').expect(409);
    await http().patch('/plans/sales/sale-2').expect(200);
  });
});
