-- DENYLIST roles inherit permissions that are absent from their exception set.
-- Keep the new `advertising.schedule` off for every existing non-owner role, so
-- a view-only role gets neither a write right nor the advertising section.
-- Roles with `posts.schedule` go on scheduling promotions through that right.
INSERT INTO "WorkspaceRolePermission" (
  "id",
  "roleId",
  "permissionKey",
  "effect"
)
SELECT
  'wrp_' || MD5(r."id" || ':advertising.schedule'),
  r."id",
  'advertising.schedule',
  'DENY'::"WorkspaceRolePermissionEffect"
FROM "WorkspaceRoleDefinition" r
WHERE r."mode" = 'DENYLIST'
  AND r."systemKey" IS DISTINCT FROM 'OWNER'
ON CONFLICT ("roleId", "permissionKey")
DO UPDATE SET "effect" = EXCLUDED."effect";
