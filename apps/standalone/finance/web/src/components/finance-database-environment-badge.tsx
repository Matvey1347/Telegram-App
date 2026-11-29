import { publicFinanceWebEnvironment } from "@finance-web/config/public-env";
import { resolveFinanceDatabaseEnvironment } from "@finance-web/config/server-env";

export function FinanceDatabaseEnvironmentBadge() {
  if (!publicFinanceWebEnvironment.isDevelopment) return null;
  const databaseEnvironment = resolveFinanceDatabaseEnvironment();
  if (databaseEnvironment !== "local") return null;
  return <div className="finance-database-badge" role="status" aria-label="Local database connected">LOCAL DATABASE</div>;
}
