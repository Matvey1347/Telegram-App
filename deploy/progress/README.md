# Private Progress service

Deploy this as a separate Railway service from the repository root, applying
the service settings from `deploy/progress/railway.json` and its Dockerfile.
New services use Railway Infrastructure as Code or service settings rather than
attaching the legacy config file.
Use exactly one replica and attach a private persistent volume at the absolute
path in `PROGRESS_DATA_DIR`. The process prepares this directory before
dropping to UID/GID 1000 and checks write access before listening. Do not expose
the volume through another service. The process
fails closed unless both distinct secrets contain at least 32 bytes:

- `PROGRESS_VIEW_SECRET`: HTTP Basic password, username `progress`.
- `PROGRESS_PUBLISH_SECRET`: independent bearer token, available only to the
  publisher and this service. It cannot authenticate to the website.
- `PROGRESS_DATA_DIR`: volume mount path, e.g. `/data/progress`.
- `PORT`: Railway-provided listening port.

Use HTTPS at the Railway edge, long random secrets, and a private secret manager.
`GET /health` returns only `ok`; every HTML, asset and data route requires the
view credential. The volume contains immutable timestamp-named JSON snapshots
and an atomically replaced `index.json`. Temporary files can remain after a
crash but are never served. The index is the visibility boundary: an interrupted
publish can be safely retried with identical bytes. A different snapshot at the
same timestamp is rejected. Restore backups only while the service is stopped.
History is retained until an operator explicitly archives it; the server caps
history at 10,000 snapshots and each input at 4 MiB. Back up the volume before
cutover; no retention job or database is introduced.

To transfer existing history or publish new snapshots, on the coordinator's
machine run `node tools/agents/progress.mjs site --no-deploy`, then run
`node tools/agents/progress-publish.mjs <generated-site-dir> <https-origin>`
with `PROGRESS_PUBLISH_SECRET` supplied through the process environment by a
secret manager. The site command prints the generated directory. The publisher
uses the existing generated, account-filtered snapshot data; it sends the index's
snapshots one at a time, safely retrying already stored identical files. It does
not change DNS, deploy applications, or run on a schedule. Failures return a
nonzero exit code. Keep the generated directory private and remove it when no
longer needed.

Before routing the real domain, verify `/health` and anonymous rejection of
`/`, `/brand/claude.svg`, and `/data/index.json`, then authenticate and compare
historical snapshots with the current protected site. Test a new snapshot and
repeat after restarting the service. Ensure the old VPS origin also blocks
anonymous HTML, assets and data before any public routing; this repository cannot
change that origin's access controls. Keep the old protected service and volume
backup available for rollback. Do not copy secrets into commands or logs.

The host does no idle polling, database queries, external calls or channel work.
CPU/RAM baseline and egress depend on Railway and have not been measured. Each
publication uses at most one 4 MiB snapshot in memory, and an index bounded to
10,000 entries. Channel count does not change idle work. A volume file-upload
approach would require a separately controlled write mechanism and coordinated
atomic promotion; the authenticated endpoint provides these checks without
requiring Railway API credentials on the publisher.

## Sign-in with Nexeloq accounts

`PROGRESS_ALLOWED_EMAILS` (comma separated) enables the `/login` page. The host checks
email and password against `PROGRESS_LOGIN_API_URL` (default `https://api.nexeloq.com/api/auth/login`),
never stores the password, and issues a signed HttpOnly session cookie (30 days) only for
the listed emails. Basic auth (`progress` / `PROGRESS_VIEW_SECRET`) keeps working for scripts.

The publisher (`progress.mjs publish` / `watch`) also pushes the newest snapshots
to this host after every site build, best effort and independent of the Vercel
deploy (`progressHostPublisher`). The secret comes from `PROGRESS_PUBLISH_SECRET`
or the local `railway-frontends/progress-publish.secret`; without it the push is
skipped. Override the origin with `PROGRESS_HOST_URL`.
