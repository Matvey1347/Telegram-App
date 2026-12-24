import { deployedCommit } from "@/config/deployment-version";

export const dynamic = "force-dynamic";

/**
 * Liveness/readiness for the standalone Nexeloq Web service. It never calls
 * the API or database, so a web deploy cannot depend on (or restart) them.
 */
export function GET() {
  return Response.json(
    {
      status: "ok",
      service: "nexeloq-web",
      version: deployedCommit(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
