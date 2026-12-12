import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceJobsController } from './workspace-jobs.controller';
import type { WorkspaceJobsService } from './workspace-jobs.service';

describe('WorkspaceJobsController', () => {
  const route = (name: keyof WorkspaceJobsController) => {
    const handler = WorkspaceJobsController.prototype[name];
    return {
      method: Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod,
      path: Reflect.getMetadata(PATH_METADATA, handler) as string,
      code: Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number,
    };
  };

  it('puts every route behind the session guard', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, WorkspaceJobsController),
    ).toEqual([JwtAuthGuard]);
    expect(Reflect.getMetadata(PATH_METADATA, WorkspaceJobsController)).toBe(
      'workspace-jobs',
    );
  });

  it('answers cancel and retry with the job and acknowledge with no content', () => {
    expect(route('cancel')).toEqual({
      method: RequestMethod.POST,
      path: ':id/cancel',
      code: 200,
    });
    expect(route('retry')).toEqual({
      method: RequestMethod.POST,
      path: ':id/retry',
      code: 200,
    });
    expect(route('acknowledge')).toEqual({
      method: RequestMethod.POST,
      path: ':id/acknowledge',
      code: 204,
    });
  });

  it('passes the signed-in user and the requested scope to the service', async () => {
    const jobs = { listActive: jest.fn().mockResolvedValue({ items: [] }) };
    const controller = new WorkspaceJobsController(
      jobs as unknown as WorkspaceJobsService,
    );

    await controller.listActive({ sub: 'user-1' } as never, 'active');

    expect(jobs.listActive).toHaveBeenCalledWith('user-1', 'active');
  });
});
