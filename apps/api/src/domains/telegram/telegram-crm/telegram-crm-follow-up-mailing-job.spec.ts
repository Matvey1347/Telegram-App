import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  WorkspaceJobStop,
  type WorkspaceJobKindDefinition,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramCrmFollowUpMailingAdmissionService } from './telegram-crm-follow-up-mailing-admission.service';
import { CRM_RUNTIME_ELSEWHERE } from './telegram-crm-runtime-operations';
import {
  TelegramCrmFollowUpMailingJob,
  type FollowUpMailingPayload,
} from './telegram-crm-follow-up-mailing-job';

const waterline = '2026-12-20T10:00:00.000Z';

/** A job row that keeps its payload, and a sender that answers by client. */
function setup() {
  const errors = new Map<string, Error>();
  const send = jest.fn((_user: string, id: string, _dto: { text: string }) => {
    const error = errors.get(id);
    return error ? Promise.reject(error) : Promise.resolve({});
  });
  const row = {
    payload: {
      text: 'Hello',
      recipients: ['a', 'b', 'c'].map((id) => ({
        conversationId: id,
        waterline,
        title: `Client ${id}`,
      })),
    } as FollowUpMailingPayload,
  };
  const completed: number[] = [];
  const job = new TelegramCrmFollowUpMailingJob({} as never, {} as never);
  const run = (checkpoint = () => Promise.resolve()) =>
    job.run(
      {
        job: {
          id: 'job-1',
          workspaceId: 'w1',
          actorUserId: 'u1',
          payload: structuredClone(row.payload),
        } as never,
        checkpoint,
        progress: ({ completed: done }) => {
          completed.push(done);
          return Promise.resolve();
        },
        keep: (payload) => {
          row.payload = structuredClone(payload) as FollowUpMailingPayload;
        },
      },
      { send } as never,
    );
  const written = () => send.mock.calls.map(([, id]) => id);
  return { run, errors, send, completed, written };
}

describe('TelegramCrmFollowUpMailingJob', () => {
  it('writes to every client with the key that forbids a second message', async () => {
    const h = setup();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.written()).toEqual(['a', 'b', 'c']);
    expect(h.send).toHaveBeenCalledWith('u1', 'a', {
      text: 'Hello',
      clientIdempotencyKey: `follow-up:${waterline}`,
      followUpWaterline: waterline,
    });
    expect(h.completed).toEqual([0, 1, 2, 3]);
  });

  it('continues after a restart with the clients who are left', async () => {
    const h = setup();
    let steps = 2;
    await expect(
      h.run(() =>
        steps-- > 0
          ? Promise.resolve()
          : Promise.reject(new WorkspaceJobStop('shutdown')),
      ),
    ).rejects.toBeInstanceOf(WorkspaceJobStop);

    h.completed.length = 0;
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.written()).toEqual(['a', 'b', 'c']);
    expect(h.completed).toEqual([2, 3]);
  });

  it('stops at a limit of Telegram and later continues from there', async () => {
    const h = setup();
    h.errors.set('b', new Error('FLOOD_WAIT_300'));
    await expect(h.run()).resolves.toMatchObject({
      status: 'PARTIAL',
      errorCode: 'CRM_MAILING_LIMITED',
      failures: [{ stepKey: 'b', title: 'Client b', retryable: true }],
    });
    expect(h.written()).toEqual(['a', 'b']);

    h.errors.clear();
    h.send.mockClear();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.written()).toEqual(['b', 'c']);
  });

  it('says why a client was not written to and goes on', async () => {
    const h = setup();
    h.errors.set(
      'a',
      new ConflictException('CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE'),
    );
    h.errors.set('b', new ForbiddenException('Do not contact'));
    h.errors.set(
      'c',
      new ConflictException('CHAT_SEND_OUTCOME_UNKNOWN_RECONCILE_TELEGRAM'),
    );
    await expect(h.run()).resolves.toMatchObject({
      status: 'FAILED',
      failures: [
        {
          stepKey: 'a',
          retryable: false,
          error: { code: 'CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE' },
        },
        {
          stepKey: 'b',
          retryable: true,
          error: { code: 'CRM_MAILING_REFUSED' },
        },
        {
          stepKey: 'c',
          retryable: false,
          error: { code: 'CRM_MAILING_UNCONFIRMED' },
        },
      ],
    });
  });

  it('waits while the previous instance still owns Telegram', async () => {
    const h = setup();
    h.errors.set('b', new ConflictException(CRM_RUNTIME_ELSEWHERE));
    // Thrown after a report, outside a step: the runner takes the job later.
    await expect(h.run()).rejects.toThrow(CRM_RUNTIME_ELSEWHERE);
    expect(h.completed).toEqual([0, 1, 1]);
    h.errors.clear();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.written()).toEqual(['a', 'b', 'b', 'c']);
  });

  it('does not call a lost answer of Telegram a refusal', async () => {
    const h = setup();
    h.errors.set('a', new Error('connection closed'));
    await expect(h.run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [{ error: { code: 'CRM_MAILING_UNCONFIRMED' } }],
    });
  });
});

describe('access to a mailing', () => {
  const allowed = async (
    userId: string,
    permissionKeys: string[],
    action: 'view' | 'manage' = 'manage',
  ) => {
    let definition: WorkspaceJobKindDefinition | undefined;
    new TelegramCrmFollowUpMailingJob(
      {
        register: (value: WorkspaceJobKindDefinition) => {
          definition = value;
        },
      } as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () =>
          Promise.resolve({
            context: () => Promise.resolve({ isOwner: false, permissionKeys }),
          }),
      } as never,
    ).onModuleInit();
    return definition!.authorize(
      userId,
      {
        id: 'job-1',
        workspaceId: 'w1',
        actorUserId: 'author',
        subjectType: 'CRM_FOLLOW_UP',
        subjectId: 'w1',
      },
      action,
    );
  };
  const send = 'adSales.crm.sendManualMessages';

  it('lets the author with only own clients stop and retry it', async () => {
    await expect(
      allowed('author', [send, 'adSales.crm.viewOwn']),
    ).resolves.toBe(true);
    await expect(allowed('author', ['adSales.crm.viewOwn'])).resolves.toBe(
      false,
    );
  });

  it('shows it to another member only with access to all clients', async () => {
    await expect(
      allowed('other', [send, 'adSales.crm.viewOwn'], 'view'),
    ).resolves.toBe(false);
    await expect(
      allowed('other', [send, 'adSales.crm.viewAny'], 'view'),
    ).resolves.toBe(true);
  });
});

describe('TelegramCrmFollowUpMailingAdmissionService', () => {
  function admission(pages: string[][]) {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'job-1' } }),
    };
    const list = jest.fn((_user: string, _workspace: string, cursor = '0') =>
      Promise.resolve({
        items: pages[Number(cursor)].map((id) => ({
          conversationId: id,
          waterline,
          title: id,
        })),
        nextCursor:
          Number(cursor) + 1 < pages.length ? `${Number(cursor) + 1}` : null,
      }),
    );
    const service = new TelegramCrmFollowUpMailingAdmissionService(
      { require: () => Promise.resolve({ workspaceId: 'w1' }) } as never,
      { list } as never,
      jobs as never,
    );
    const admit = (workspace = 'w1') =>
      service.admit('u1', workspace, 'Hello', 'key-1');
    return { jobs, list, admit };
  }

  it('takes the clients of every page into one mailing of the workspace', async () => {
    const { jobs, admit } = admission([['a', 'b'], ['c']]);
    await admit();
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'crm.follow_up_mailing',
        subject: { type: 'CRM_FOLLOW_UP', id: 'w1', title: '' },
        fingerprint: { text: 'Hello' },
        total: 3,
      }),
    );
  });

  it('answers a repeated request with its job and reads nobody again', async () => {
    const { jobs, list, admit } = admission([['a']]);
    jobs.findReplay.mockResolvedValue({ job: { id: 'job-1' }, replayed: true });
    await expect(admit()).resolves.toMatchObject({ replayed: true });
    expect(list).not.toHaveBeenCalled();
  });

  it('writes to nobody when another workspace is selected by now', async () => {
    const { jobs, admit } = admission([['a']]);
    await expect(admit('w2')).rejects.toMatchObject({
      response: { code: 'CRM_WORKSPACE_CHANGED' },
    });
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses when nobody waits', async () => {
    const { jobs, admit } = admission([[]]);
    await expect(admit()).rejects.toMatchObject({
      response: { code: 'CRM_MAILING_NO_RECIPIENTS' },
    });
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
