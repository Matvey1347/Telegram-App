import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TelegramInviteLinkCreatorMatchSource,
  WorkspaceRole,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { CreateWorkspaceMemberDto, UpdateWorkspaceMemberDto } from './dto';
import { toWorkspaceMemberResponse } from './workspace-member-response';
import {
  aggregateInvestmentsByMember,
  visibleInvestmentTotal,
  type MemberInvestmentTotals,
} from './workspace-member-investment-aggregation';
import { findWorkspaceMemberInvestmentTransactions } from './workspace-member-investments-read';
import {
  attributeInviteLinkCreator,
  buildInviteLinkAttributionMaps,
} from '@api/telegram/shared/invites/telegram-invite-link-attribution';
import { normalizeTelegramUsername } from '@api/telegram/shared/imports/telegram-import.helpers';
import { provisionWorkspaceMemberAccount } from './workspace-member-account-provisioning';

@Injectable()
export class WorkspaceMembersService {
  private readonly memberSelect = {
    id: true,
    workspaceId: true,
    userId: true,
    role: true,
    avatarIconId: true,
    avatarIcon: true,
    roleDefinitionId: true,
    roleDefinition: {
      select: {
        id: true,
        name: true,
        systemKey: true,
        icon: true,
      },
    },
    user: { select: { id: true, email: true, name: true } },
  } satisfies Prisma.WorkspaceMemberSelect;

  private readonly memberInclude = {
    user: { select: { id: true, email: true, name: true } },
    avatarIcon: true,
    assignedTelegramUserAccounts: {
      select: {
        id: true,
        label: true,
        telegramUserId: true,
        username: true,
        firstName: true,
        lastName: true,
        photoUrl: true,
        status: true,
      },
      orderBy: { createdAt: 'asc' },
    },
    roleDefinition: {
      select: {
        id: true,
        name: true,
        systemKey: true,
        icon: true,
      },
    },
  } satisfies Prisma.WorkspaceMemberInclude;

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly currencyConversionService: CurrencyConversionService = new CurrencyConversionService(
      prisma,
    ),
  ) {}

  private async requireManager(userId: string) {
    return this.workspaceService.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
      WorkspaceRole.admin,
    ]);
  }

  private async roleDefinitionInWorkspace(
    workspaceId: string,
    roleDefinitionId: string,
  ) {
    const role = await this.prisma.workspaceRoleDefinition.findFirst({
      where: { id: roleDefinitionId, workspaceId },
      select: { id: true, systemKey: true },
    });
    if (!role) throw new NotFoundException('Workspace role not found');
    return role;
  }

  private normalizeMemberUsername(input: string | null | undefined) {
    if (input === undefined) return undefined;
    if (input === null) return null;
    const trimmed = String(input).trim();
    if (!trimmed) return null;
    return normalizeTelegramUsername(trimmed);
  }

  private async assertTelegramUsernameAvailable(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    telegramUsername: string | null | undefined,
    excludedMemberId?: string,
  ) {
    if (!telegramUsername) return;
    const existing = await tx.workspaceMember.findFirst({
      where: {
        workspaceId,
        telegramUsername,
        id: excludedMemberId ? { not: excludedMemberId } : undefined,
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        'Telegram username is already assigned to another workspace member',
      );
    }
  }

  private async reattributeWorkspaceInviteLinks(workspaceId: string) {
    const [members, integrations, links] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { workspaceId },
        select: { id: true, telegramUsername: true },
      }),
      this.prisma.telegramUserAccountIntegration.findMany({
        where: { workspaceId },
        select: {
          telegramUserId: true,
          username: true,
          assignedMemberId: true,
        },
      }),
      this.prisma.telegramInviteLink.findMany({
        where: { workspaceId },
        select: {
          id: true,
          creatorTelegramUserId: true,
          creatorUsername: true,
          creatorFirstName: true,
          creatorLastName: true,
          creatorPhotoUrl: true,
          creatorMemberId: true,
          creatorMatchSource: true,
        },
      }),
    ]);

    const maps = buildInviteLinkAttributionMaps({ members, integrations });
    const updates = new Map<
      string,
      {
        ids: string[];
        creatorMemberId: string | null;
        creatorMatchSource: TelegramInviteLinkCreatorMatchSource;
        creatorUsername: string | null;
      }
    >();

    for (const link of links) {
      const attribution = attributeInviteLinkCreator(link, maps);
      if (
        link.creatorMemberId === attribution.creatorMemberId &&
        link.creatorMatchSource === attribution.creatorMatchSource
      ) {
        continue;
      }
      const key = `${attribution.creatorMemberId ?? ''}:${attribution.creatorMatchSource}:${attribution.creatorUsername ?? ''}`;
      const update = updates.get(key) ?? {
        ids: [],
        ...attribution,
      };
      update.ids.push(link.id);
      updates.set(key, update);
    }

    await Promise.all(
      [...updates.values()].map(({ ids, ...data }) =>
        this.prisma.telegramInviteLink.updateMany({
          where: { workspaceId, id: { in: ids } },
          data: {
            creatorMemberId: data.creatorMemberId,
            creatorMatchSource: data.creatorMatchSource,
            creatorUsername: data.creatorUsername,
          },
        }),
      ),
    );
  }

  private async investmentTransactions(workspaceId: string) {
    return this.prisma.investment.findMany({
      where: {
        workspaceId,
      },
      select: {
        workspaceMemberId: true,
        amount: true,
        currency: true,
        amountInPrimaryCurrency: true,
        movementType: true,
      },
    });
  }

  private investmentCurrencyDisplay(totals?: {
    byCurrency: Map<string, { amount: number; primary: number }>;
  }) {
    if (!totals) return null;
    return (
      [...totals.byCurrency.entries()]
        .sort(
          ([leftCurrency, left], [rightCurrency, right]) =>
            Math.abs(right.primary) - Math.abs(left.primary) ||
            leftCurrency.localeCompare(rightCurrency),
        )
        .map(([currency, value]) => ({ currency, amount: value.amount }))[0] ??
      null
    );
  }

  private buildInvestmentSummary(
    memberId: string,
    isHidden: boolean,
    byMember: Map<string, MemberInvestmentTotals>,
    workspaceTotal: number,
  ) {
    if (isHidden) {
      return {
        isInvestor: false,
        totalInvestedPrimary: 0,
        investmentSharePercent: 0,
        investmentsCount: 0,
      };
    }
    const totals = byMember.get(memberId);
    const display = this.investmentCurrencyDisplay(totals);
    return {
      isInvestor: (totals?.total ?? 0) > 0,
      totalInvestedPrimary: totals?.total ?? 0,
      displayCurrency: display?.currency ?? null,
      totalInvestedDisplay: display?.amount ?? null,
      investmentSharePercent:
        workspaceTotal > 0 ? ((totals?.total ?? 0) / workspaceTotal) * 100 : 0,
      investmentsCount: totals?.count ?? 0,
    };
  }

  private async assertAvatarIcon(
    workspaceId: string,
    targetUserId: string,
    avatarIconId?: string | null,
  ) {
    if (avatarIconId === undefined || avatarIconId === null) return;
    const icon = await this.prisma.icon.findFirst({
      where: {
        id: avatarIconId,
        OR: [
          { workspaceId },
          { workspaceId: null, createdByUserId: targetUserId },
        ],
      },
      select: { id: true },
    });
    if (!icon) throw new NotFoundException('Avatar image not found');
  }

  async list(userId: string) {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const [rows, investments] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { workspaceId: membership.workspaceId },
        include: this.memberInclude,
        orderBy: { createdAt: 'asc' },
      }),
      this.investmentTransactions(membership.workspaceId),
    ]);

    const byMember = aggregateInvestmentsByMember(investments);
    const visibleMemberIds = new Set(
      rows.filter((row) => !row.isHidden).map((row) => row.id),
    );
    const workspaceTotal = visibleInvestmentTotal(byMember, visibleMemberIds);

    return rows.map((row) => ({
      ...toWorkspaceMemberResponse(row, userId),
      investmentSummary: this.buildInvestmentSummary(
        row.id,
        Boolean(row.isHidden),
        byMember,
        workspaceTotal,
      ),
    }));
  }

  async selectOptions(userId: string) {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const rows = await this.prisma.workspaceMember.findMany({
      where: { workspaceId: membership.workspaceId },
      select: this.memberSelect,
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((row) => toWorkspaceMemberResponse(row, userId));
  }

  async memberInvestments(
    userId: string,
    memberId: string,
    displayCurrency?: string,
  ) {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    if (membership.role !== WorkspaceRole.owner && membership.id !== memberId) {
      throw new ForbiddenException(
        'You can only view your own investment transactions',
      );
    }
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId: membership.workspaceId },
    });
    if (!member) throw new NotFoundException('Workspace member not found');

    return findWorkspaceMemberInvestmentTransactions(
      this.prisma,
      membership.workspaceId,
      memberId,
      displayCurrency
        ? {
            currency: displayCurrency,
            conversion: this.currencyConversionService,
          }
        : undefined,
    );
  }

  async investmentsSummary(userId: string) {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const [investments, members] = await Promise.all([
      this.investmentTransactions(membership.workspaceId),
      this.prisma.workspaceMember.findMany({
        where: { workspaceId: membership.workspaceId },
        include: { user: { select: { id: true, name: true, email: true } } },
      }),
    ]);

    const byMember = aggregateInvestmentsByMember(investments);

    const visibleMembers = members.filter((member) => !member.isHidden);
    const visibleMemberIds = new Set(visibleMembers.map((member) => member.id));
    const total = visibleInvestmentTotal(byMember, visibleMemberIds);

    return visibleMembers
      .filter((m) => byMember.has(m.id))
      .map((member) => {
        const item = byMember.get(member.id)!;
        return {
          member,
          totalInvestedPrimary: item.total,
          displayCurrency:
            this.investmentCurrencyDisplay(item)?.currency ?? null,
          totalInvestedDisplay:
            this.investmentCurrencyDisplay(item)?.amount ?? null,
          investmentsCount: item.count,
          investmentSharePercent: total > 0 ? (item.total / total) * 100 : 0,
        };
      });
  }

  async create(userId: string, dto: CreateWorkspaceMemberDto) {
    const current = await this.requireManager(userId);
    const email = dto.email.toLowerCase().trim();
    const roleDefinition = dto.roleDefinitionId
      ? await this.roleDefinitionInWorkspace(
          current.workspaceId,
          dto.roleDefinitionId,
        )
      : null;
    const role = roleDefinition
      ? roleDefinition.systemKey === 'OWNER'
        ? WorkspaceRole.owner
        : WorkspaceRole.member
      : (dto.role ?? WorkspaceRole.member);
    const telegramUsername = this.normalizeMemberUsername(dto.telegramUsername);
    const requestedAccountIds = [...new Set(dto.telegramUserAccountIds ?? [])];

    if (telegramUsername && requestedAccountIds.length) {
      throw new BadRequestException(
        'Choose either a Telegram username or a connected Telegram account',
      );
    }

    if (current.role === WorkspaceRole.admin && role !== WorkspaceRole.member) {
      throw new ForbiddenException('Admin can only add member role');
    }
    if (role === WorkspaceRole.owner && current.role !== WorkspaceRole.owner) {
      throw new ForbiddenException('Only owner can add owner role');
    }
    const { user, temporaryPassword, passwordHashToSet } =
      await provisionWorkspaceMemberAccount({
        prisma: this.prisma,
        email,
        name: dto.name,
        password: dto.password,
      });
    await this.assertAvatarIcon(current.workspaceId, user.id, dto.avatarIconId);
    const membershipAvatarIconId =
      dto.avatarIconId ?? user.profileAvatarIconId ?? null;
    const membershipTelegramUsername =
      telegramUsername ?? user.telegramUsername ?? null;

    const already = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: current.workspaceId,
          userId: user.id,
        },
      },
    });
    if (already)
      throw new ConflictException('User is already a member of this workspace');
    const created = await this.prisma.$transaction(async (tx) => {
      if (passwordHashToSet) {
        await tx.user.update({
          where: { id: user.id },
          data: {
            passwordHash: passwordHashToSet,
            authVersion: { increment: 1 },
          },
        });
      }
      await this.assertTelegramUsernameAvailable(
        tx,
        current.workspaceId,
        membershipTelegramUsername,
      );
      if (requestedAccountIds.length) {
        const accounts = await tx.telegramUserAccountIntegration.findMany({
          where: {
            workspaceId: current.workspaceId,
            id: { in: requestedAccountIds },
          },
          select: { id: true, assignedMemberId: true },
        });
        if (accounts.length !== requestedAccountIds.length) {
          throw new NotFoundException(
            'One or more Telegram accounts were not found in this workspace',
          );
        }
        if (accounts.some((account) => account.assignedMemberId)) {
          throw new ConflictException(
            'One or more Telegram accounts are already linked to another workspace member',
          );
        }
      }

      const member = await tx.workspaceMember.create({
        data: {
          workspaceId: current.workspaceId,
          userId: user.id,
          role,
          roleDefinitionId: roleDefinition?.id,
          avatarIconId: membershipAvatarIconId,
          telegramUsername: membershipTelegramUsername,
        },
        include: this.memberInclude,
      });

      if (requestedAccountIds.length) {
        const assignment = await tx.telegramUserAccountIntegration.updateMany({
          where: {
            workspaceId: current.workspaceId,
            id: { in: requestedAccountIds },
            assignedMemberId: null,
          },
          data: { assignedMemberId: member.id },
        });
        if (assignment.count !== requestedAccountIds.length) {
          throw new ConflictException(
            'One or more Telegram accounts are already linked to another workspace member',
          );
        }
      }

      return requestedAccountIds.length
        ? tx.workspaceMember.findUniqueOrThrow({
            where: { id: member.id },
            include: this.memberInclude,
          })
        : member;
    });

    if (telegramUsername || requestedAccountIds.length) {
      await this.reattributeWorkspaceInviteLinks(current.workspaceId);
    }

    return {
      ...toWorkspaceMemberResponse(created, userId),
      temporaryPassword: dto.password ? undefined : temporaryPassword,
    };
  }

  async update(
    userId: string,
    memberId: string,
    dto: UpdateWorkspaceMemberDto,
  ) {
    const current = await this.requireManager(userId);
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId: current.workspaceId },
    });
    if (!member) throw new NotFoundException('Workspace member not found');
    const roleDefinition = dto.roleDefinitionId
      ? await this.roleDefinitionInWorkspace(
          current.workspaceId,
          dto.roleDefinitionId,
        )
      : null;
    const nextRole = roleDefinition
      ? roleDefinition.systemKey === 'OWNER'
        ? WorkspaceRole.owner
        : WorkspaceRole.member
      : dto.role;
    const nextTelegramUsername = this.normalizeMemberUsername(
      dto.telegramUsername,
    );

    if (current.role === WorkspaceRole.admin) {
      if (member.role !== WorkspaceRole.member) {
        throw new ForbiddenException('Admin cannot edit owner/admin');
      }
      if (nextRole !== undefined && nextRole !== WorkspaceRole.member) {
        throw new ForbiddenException('Admin can only assign member role');
      }
    }

    if (
      nextRole === WorkspaceRole.owner &&
      current.role !== WorkspaceRole.owner
    ) {
      throw new ForbiddenException('Only owner can promote to owner');
    }

    await this.assertAvatarIcon(
      current.workspaceId,
      member.userId,
      dto.avatarIconId,
    );
    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextRole !== undefined) {
        await this.lockWorkspace(tx, current.workspaceId);
        const actor = await tx.workspaceMember.findFirst({
          where: {
            workspaceId: current.workspaceId,
            userId,
            role: { in: [WorkspaceRole.owner, WorkspaceRole.admin] },
          },
          select: { role: true },
        });
        if (!actor) throw new ForbiddenException('Insufficient workspace role');
        const fresh = await tx.workspaceMember.findFirst({
          where: { id: memberId, workspaceId: current.workspaceId },
          select: { role: true },
        });
        if (!fresh) throw new NotFoundException('Workspace member not found');
        if (
          actor.role === WorkspaceRole.admin &&
          fresh.role !== WorkspaceRole.member
        ) {
          throw new ForbiddenException('Admin cannot edit owner/admin');
        }
        if (
          nextRole === WorkspaceRole.owner &&
          actor.role !== WorkspaceRole.owner
        ) {
          throw new ForbiddenException('Only owner can promote to owner');
        }
        if (
          fresh.role === WorkspaceRole.owner &&
          nextRole !== WorkspaceRole.owner
        ) {
          const ownersCount = await tx.workspaceMember.count({
            where: {
              workspaceId: current.workspaceId,
              role: WorkspaceRole.owner,
            },
          });
          if (ownersCount <= 1)
            throw new ForbiddenException('Cannot demote the last owner');
        }
      }
      await this.assertTelegramUsernameAvailable(
        tx,
        current.workspaceId,
        nextTelegramUsername,
        member.id,
      );

      const requestedAccountIds = dto.telegramUserAccountIds
        ? [...new Set(dto.telegramUserAccountIds)]
        : undefined;
      const currentAssignedAccounts =
        await tx.telegramUserAccountIntegration.findMany({
          where: {
            workspaceId: current.workspaceId,
            assignedMemberId: member.id,
          },
          select: { id: true },
        });
      const effectiveAccountIds =
        requestedAccountIds ??
        currentAssignedAccounts.map((account) => account.id);
      if (nextTelegramUsername && effectiveAccountIds.length) {
        throw new BadRequestException(
          'Choose either a Telegram username or a connected Telegram account',
        );
      }

      if (requestedAccountIds) {
        const accounts = requestedAccountIds.length
          ? await tx.telegramUserAccountIntegration.findMany({
              where: {
                workspaceId: current.workspaceId,
                id: { in: requestedAccountIds },
              },
              select: { id: true, assignedMemberId: true },
            })
          : [];
        if (accounts.length !== requestedAccountIds.length) {
          throw new NotFoundException(
            'One or more Telegram accounts were not found in this workspace',
          );
        }
        const occupied = accounts.find(
          (account) =>
            account.assignedMemberId && account.assignedMemberId !== member.id,
        );
        if (occupied) {
          throw new ConflictException(
            'One or more Telegram accounts are already linked to another workspace member',
          );
        }
        const currentAssignedIds = new Set(
          currentAssignedAccounts.map((account) => account.id),
        );
        const requestedSet = new Set(requestedAccountIds);
        const toAssign = requestedAccountIds.filter(
          (id) => !currentAssignedIds.has(id),
        );
        const toUnassign = currentAssignedAccounts
          .map((account) => account.id)
          .filter((id) => !requestedSet.has(id));

        if (toAssign.length) {
          await tx.telegramUserAccountIntegration.updateMany({
            where: {
              workspaceId: current.workspaceId,
              id: { in: toAssign },
              assignedMemberId: null,
            },
            data: { assignedMemberId: member.id },
          });
        }
        if (toUnassign.length) {
          await tx.telegramUserAccountIntegration.updateMany({
            where: {
              workspaceId: current.workspaceId,
              id: { in: toUnassign },
              assignedMemberId: member.id,
            },
            data: { assignedMemberId: null },
          });
        }
      }

      let saved = await tx.workspaceMember.update({
        where: { id: memberId },
        data: {
          role: nextRole,
          roleDefinitionId: roleDefinition?.id,
          isHidden: dto.isHidden,
          avatarIconId:
            dto.avatarIconId === undefined ? undefined : dto.avatarIconId,
          telegramUsername:
            nextTelegramUsername === undefined
              ? undefined
              : nextTelegramUsername,
        },
        include: this.memberInclude,
      });

      if (
        member.role === WorkspaceRole.owner &&
        nextRole === WorkspaceRole.member &&
        roleDefinition
      ) {
        saved = await tx.workspaceMember.update({
          where: { id: memberId },
          data: { roleDefinitionId: roleDefinition.id },
          include: this.memberInclude,
        });
      }

      return saved;
    });
    if (
      nextTelegramUsername !== undefined ||
      dto.telegramUserAccountIds !== undefined
    ) {
      await this.reattributeWorkspaceInviteLinks(current.workspaceId);
    }
    return toWorkspaceMemberResponse(updated, userId);
  }

  async remove(userId: string, memberId: string) {
    const current = await this.requireManager(userId);
    return this.prisma.$transaction(async (tx) => {
      // Only owner removal can break the last-owner invariant: serialise
      // those per workspace; ordinary members are deleted without the lock.
      const target = await tx.workspaceMember.findFirst({
        where: { id: memberId, workspaceId: current.workspaceId },
        select: { role: true },
      });
      if (target?.role === WorkspaceRole.owner) {
        await this.lockWorkspace(tx, current.workspaceId);
      }
      const actor = await tx.workspaceMember.findFirst({
        where: {
          workspaceId: current.workspaceId,
          userId,
          role: { in: [WorkspaceRole.owner, WorkspaceRole.admin] },
        },
        select: { role: true },
      });
      if (!actor) throw new ForbiddenException('Insufficient workspace role');
      const member = await tx.workspaceMember.findFirst({
        where: { id: memberId, workspaceId: current.workspaceId },
      });
      if (!member) throw new NotFoundException('Workspace member not found');

      if (
        actor.role === WorkspaceRole.admin &&
        member.role !== WorkspaceRole.member
      ) {
        throw new ForbiddenException('Admin cannot remove owner/admin');
      }

      if (member.role === WorkspaceRole.owner) {
        const ownersCount = await tx.workspaceMember.count({
          where: {
            workspaceId: current.workspaceId,
            role: WorkspaceRole.owner,
          },
        });
        if (ownersCount <= 1)
          throw new ForbiddenException('Cannot remove the last owner');
      }

      if (target?.role !== WorkspaceRole.owner) {
        // Promoted to owner since the unlocked read: never delete unlocked.
        const removed = await tx.workspaceMember.deleteMany({
          where: { id: memberId, role: { not: WorkspaceRole.owner } },
        });
        if (!removed.count)
          throw new ConflictException('Member role changed, retry');
        return member;
      }
      return tx.workspaceMember.delete({ where: { id: memberId } });
    });
  }

  private async lockWorkspace(
    tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
    workspaceId: string,
  ) {
    await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR UPDATE`;
  }
}
