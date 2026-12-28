import type { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

/** Whether a member who may view sales sees only the deals assigned to them. */
export async function ownAdSalesOnly(
  authorization: Pick<WorkspaceAuthorizationService, 'can'>,
  userId: string,
): Promise<boolean> {
  return (
    (await authorization.can(userId, 'adSales.sales.editOwn')) &&
    !(await authorization.can(userId, 'adSales.sales.editAny'))
  );
}
