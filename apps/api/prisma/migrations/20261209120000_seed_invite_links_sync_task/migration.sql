-- R10: add the invite-link sync task to every workspace that already has the
-- automatic channel sync configured. It inherits that task's enabled state, so
-- a workspace with automatic sync switched off stays switched off. New
-- workspaces get the task from the scheduler's normal default materialization.
INSERT INTO "ScheduledTaskConfig" (
    "id", "workspaceId", "taskKey", "scope", "lockKey", "enabled", "autoDisarmed",
    "schedule", "notificationChannel", "notifyOnSuccess", "notifyOnFailure",
    "nextScheduledRunAt", "createdAt", "updatedAt"
)
SELECT
    'r10_' || md5(c."workspaceId" || ':telegram.invite_links.sync'),
    c."workspaceId",
    'telegram.invite_links.sync',
    'WORKSPACE_OPERATION',
    'telegram.invite_links.sync:workspace:' || c."workspaceId",
    c."enabled",
    c."autoDisarmed",
    jsonb_build_object(
        'frequency', 'INTERVAL',
        'intervalMinutes', 360,
        'timezone', COALESCE(c."schedule"->>'timezone', 'Europe/Warsaw')
    ),
    'SYSTEM_TELEGRAM_BOT',
    false,
    false,
    -- Spread first runs over the 6-hour interval so workspaces stay out of phase.
    CASE WHEN c."enabled"
        THEN CURRENT_TIMESTAMP + INTERVAL '10 minutes'
            + (abs(hashtext(c."workspaceId")::bigint) % 360) * INTERVAL '1 minute'
        ELSE NULL END,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "ScheduledTaskConfig" c
WHERE c."taskKey" = 'telegram.channels.full_sync'
  AND c."workspaceId" IS NOT NULL
ON CONFLICT ("lockKey") DO NOTHING;
