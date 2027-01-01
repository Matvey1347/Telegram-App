import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DashboardTheoryOutcome,
  DashboardTheoryTest,
  DashboardTheoryTests,
} from '@telegram-system/shared';
import { deploymentValue } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  DEFAULT_INTAKE_CHANNELS,
  readIntakeTest,
} from './dashboard-intake-test';
import { readIntakeTable } from './dashboard-intake-table';
import { dashboardReadAccess } from './dashboard-surface';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

const select = {
  id: true,
  title: true,
  startedOn: true,
  endedOn: true,
  outcome: true,
} as const;
type Row = {
  id: string;
  title: string;
  startedOn: Date;
  endedOn: Date | null;
  outcome: string | null;
};
const present = (row: Row): DashboardTheoryTest => ({
  ...row,
  startedOn: row.startedOn.toISOString().slice(0, 10),
  endedOn: row.endedOn?.toISOString().slice(0, 10) ?? null,
  outcome: row.outcome as DashboardTheoryOutcome | null,
});

function day(value: string) {
  const result = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(result.getTime()) ||
    result.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException('Invalid experiment date');
  }
  return result;
}

// First documented in task 106. Reading a dashboard must never seed the DB.
function defaultVp(workspaceId: string) {
  return {
    id: 'listivky-' + workspaceId,
    workspaceId,
    title: 'ВП только в Листівках',
    startedOn: day('2026-12-12'),
  };
}

@Injectable()
export class DashboardTheoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  private async context(userId: string, manage = false) {
    const access = await this.authorization.require(userId, 'dashboard.view');
    // Experiments are workspace-wide decisions, not personal dashboard preferences.
    const canManage = access.isOwner || access.isAdmin === true;
    if (manage && !canManage) throw new ForbiddenException();
    return { workspaceId: access.workspaceId, canManage };
  }

  async list(userId: string): Promise<DashboardTheoryTests> {
    const { workspaceId, canManage } = await this.context(userId);
    const tests = await this.prisma.dashboardTheoryTest.findMany({
      where: { workspaceId },
      orderBy: [
        { endedOn: { sort: 'asc', nulls: 'first' } },
        { startedOn: 'desc' },
      ],
      select,
    });
    const vp = defaultVp(workspaceId);
    const existing =
      tests.find((t) => t.id === vp.id) ??
      tests.find((t) => /лист[іо]в|postcard|listivky/i.test(t.title));
    if (!existing) tests.unshift({ ...vp, endedOn: null, outcome: null });
    return {
      canManage,
      vpTestId: existing?.id ?? vp.id,
      tests: tests.map(present),
    };
  }

  private async ensureVp(workspaceId: string, id: string) {
    const vp = defaultVp(workspaceId);
    if (id === vp.id) {
      await this.prisma.dashboardTheoryTest.createMany({
        data: [vp],
        skipDuplicates: true,
      });
    }
  }

  async setStart(userId: string, id: string, value: string) {
    const { workspaceId } = await this.context(userId, true);
    const startedOn = day(value);
    if (startedOn > new Date()) throw new BadRequestException('Future start');
    await this.ensureVp(workspaceId, id);
    const [saved] = await this.prisma.dashboardTheoryTest.updateManyAndReturn({
      where: { workspaceId, id, endedOn: null },
      data: { startedOn },
      select,
    });
    if (!saved) throw new NotFoundException('Active experiment not found');
    return present(saved);
  }

  /** Test 2: channels by name (default three, `names` overrides), see INTAKE_TEST.md. */
  async intakeTest(userId: string, names?: string, since?: string) {
    const { workspaceId, channels } = await this.intakeChannels(userId);
    const groups = names?.trim()
      ? names
          .split('|')
          .map((n) => n.trim())
          .filter(Boolean)
          .slice(0, 6)
          .map((n) => [n])
      : DEFAULT_INTAKE_CHANNELS;
    return readIntakeTest(
      this.prisma,
      workspaceId,
      channels,
      groups,
      new Date(),
      intakeSince(since),
    );
  }

  /** The same admissions for every own channel, without views and reactions. */
  async intakeTable(userId: string) {
    const { workspaceId, channels } = await this.intakeChannels(userId);
    return readIntakeTable(
      this.prisma,
      workspaceId,
      channels,
      new Date(),
      intakeSince(),
    );
  }

  /** Own channels, or none without access to traffic figures. */
  private async intakeChannels(userId: string) {
    const { workspaceId, featureIds, permissionKeys, isOwner } =
      await this.authorization.require(userId, 'dashboard.view');
    const channels = dashboardReadAccess(featureIds, permissionKeys, isOwner)
      .traffic
      ? await this.prisma.telegramChannel.findMany({
          where: {
            workspaceId,
            archivedAt: null,
            adminLinks: { some: { workspaceId } },
          },
          select: { id: true, title: true, photoUrl: true },
        })
      : [];
    return { workspaceId, channels };
  }

  async create(userId: string, input: { title: string; startedOn: string }) {
    const { workspaceId } = await this.context(userId, true);
    const title = input.title.trim();
    if (!title) throw new BadRequestException('Experiment title is required');
    const row = await this.prisma.dashboardTheoryTest.create({
      data: { workspaceId, title, startedOn: day(input.startedOn) },
      select,
    });
    return present(row);
  }

  async complete(
    userId: string,
    id: string,
    input: { endedOn: string; outcome: DashboardTheoryOutcome },
  ) {
    const { workspaceId } = await this.context(userId, true);
    const endedOn = day(input.endedOn);
    await this.ensureVp(workspaceId, id);
    const row = await this.prisma.dashboardTheoryTest.findFirst({
      where: { workspaceId, id },
      select,
    });
    if (!row) throw new NotFoundException('Experiment not found');
    if (endedOn < row.startedOn)
      throw new BadRequestException('End date precedes experiment start');
    if (row.outcome)
      throw new BadRequestException('Experiment already completed');
    const saved = await this.prisma.dashboardTheoryTest.updateMany({
      where: { id, workspaceId, endedOn: null, startedOn: { lte: endedOn } },
      data: { endedOn, outcome: input.outcome },
    });
    if (saved.count !== 1)
      throw new BadRequestException('Experiment already completed');
    return present({ ...row, endedOn, outcome: input.outcome });
  }

  /** Takes a verdict back: the experiment runs again from its own start date. */
  async reopen(userId: string, id: string) {
    const { workspaceId } = await this.context(userId, true);
    const [saved] = await this.prisma.dashboardTheoryTest.updateManyAndReturn({
      where: { workspaceId, id, endedOn: { not: null } },
      data: { endedOn: null, outcome: null },
      select,
    });
    if (!saved) throw new NotFoundException('Completed experiment not found');
    return present(saved);
  }
}

/** Explicit start of the new admission: the query wins over INTAKE_TEST_SINCE; unset or invalid means none. */
export function intakeSince(query?: string) {
  for (const raw of [query, deploymentValue('INTAKE_TEST_SINCE')]) {
    if (raw && !Number.isNaN(Date.parse(raw))) return new Date(raw);
  }
  return undefined;
}
