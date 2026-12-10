-- R10: add the invite-link sync task to every workspace that already has the
-- automatic channel sync configured. Every row is created DISABLED with no
-- next run, so a build that does not know this task key never sees an enabled
-- row (its wake timer would loop on an overdue unknown key). The task is armed
-- only by the API once INVITE_LINKS_DISCOVERY_ENABLED=true and the workspace
-- has an eligible channel. autoDisarmed marks rows the API may arm: rows of a
-- workspace whose automatic sync was switched off by hand stay off.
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
    false,
    c."enabled" OR c."autoDisarmed",
    jsonb_build_object(
        'frequency', 'INTERVAL',
        'intervalMinutes', 360,
        'timezone', COALESCE(c."schedule"->>'timezone', 'Europe/Warsaw')
    ),
    'SYSTEM_TELEGRAM_BOT',
    false,
    false,
    NULL,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "ScheduledTaskConfig" c
WHERE c."taskKey" = 'telegram.channels.full_sync'
  AND c."workspaceId" IS NOT NULL
ON CONFLICT ("lockKey") DO NOTHING;
