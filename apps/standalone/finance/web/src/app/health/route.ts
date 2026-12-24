import { deployedCommit } from "../../config/deployment-version";

export function GET() {
  return Response.json({
    status: "ok",
    service: "finance-web",
    version: deployedCommit(),
  });
}
