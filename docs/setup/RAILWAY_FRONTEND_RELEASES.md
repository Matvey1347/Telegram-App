# Independent Railway frontend releases

The **Nexeloq Frontends** Railway project contains three services. The APIs,
publication workers and their migrations stay in their existing project.

| Release target | Railway service | Build settings |
| --- | --- | --- |
| `groshly` | Groshly Web | `apps/standalone/finance/web/railway.json` |
| `nexeloq` | Nexeloq Web | `apps/web/railway.json` |
| `progress` | Nexeloq Progress | `deploy/progress/railway.json` |

Apply the properties in those files as service settings or via Railway
Infrastructure as Code. The new services do not attach the legacy configuration
file. Keep the workspace root at `/`. The progress service uses
`deploy/progress/Dockerfile` and a private volume.

For each release, fetch `origin/main`, verify the intended commit, then run one
target with an authenticated Railway CLI and the **frontend project** ID:

```sh
export RAILWAY_FRONTENDS_PROJECT_ID=<frontend-project-id>
node scripts/deployment/deploy-railway-frontend.mjs groshly origin/main
```

The command uploads a tracked Git snapshot to one service and prints deployment
information. It excludes the root API's Dockerfile and Railway configuration
so Railway cannot start an API build or migration for a web release. Use the
same command with `nexeloq` or `progress` to release one of those services.
Inspect the target's deployment status, logs and `/health` before promoting
traffic. Confirm the deployment IDs of unrelated services remain unchanged.

Groshly builds with `NEXT_PUBLIC_FINANCE_API_URL=/api` and forwards its API
requests to the existing Finance API via `FINANCE_API_PROXY_URL`. Nexeloq Web
builds with the absolute `NEXT_PUBLIC_API_URL` of the existing Nexeloq API.
Use existing production hostnames for auth flow checks. The temporary Railway
hostname may be outside the API's allowed browser origins.

Use the protected publisher in `deploy/progress/README.md` to update snapshots
without a frontend release. Verify anonymous denial before sending live
snapshots to a new host.
