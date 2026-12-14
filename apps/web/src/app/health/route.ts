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
      deployment: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) ?? null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
