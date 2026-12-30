import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { mergeMap } from 'rxjs';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

// Applied at the HTTP boundary so internal publication and bot flows retain their full data.
@Injectable()
export class SaleAccountVisibilityInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>) {
    const userId = context
      .switchToHttp()
      .getRequest<{ user: { sub: string } }>().user.sub;
    return next.handle().pipe(
      mergeMap(async (body) => {
        const canView = await this.authorization.can(userId, 'finance.view');
        if (!canView) return redact(body, new Set());
        const ownOnly =
          (await this.authorization.can(userId, 'finance.editOwn')) &&
          !(await this.authorization.can(userId, 'finance.editAny'));
        if (!ownOnly) return body;
        const ids = new Set<string>();
        collect(body, ids);
        if (!ids.size) return body;
        const { workspaceId, memberId } = await this.authorization.require(
          userId,
          'finance.view',
        );
        const accounts = await this.prisma.account.findMany({
          where: {
            workspaceId,
            assignedMemberId: memberId,
            id: { in: [...ids] },
          },
          select: { id: true },
        });
        return redact(body, new Set(accounts.map((account) => account.id)));
      }),
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
function collect(value: unknown, ids: Set<string>): void {
  if (Array.isArray(value)) return value.forEach((item) => collect(item, ids));
  if (!isRecord(value)) return;
  for (const key of ['accountId', 'expectedAccountId'])
    if (typeof value[key] === 'string') ids.add(value[key]);
  for (const key of ['account', 'expectedAccount']) {
    const account = value[key];
    if (isRecord(account) && typeof account.id === 'string')
      ids.add(account.id);
  }
  Object.values(value).forEach((item) => collect(item, ids));
}
function redact(value: unknown, visible: Set<string>): unknown {
  if (Array.isArray(value))
    return (value as unknown[]).map((item) => redact(item, visible));
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (
      (key === 'accountId' || key === 'expectedAccountId') &&
      typeof item === 'string' &&
      !visible.has(item)
    )
      continue;
    if (
      (key === 'account' || key === 'expectedAccount') &&
      isRecord(item) &&
      (typeof item.id !== 'string' || !visible.has(item.id))
    )
      continue;
    output[key] = redact(item, visible);
  }
  return output;
}
