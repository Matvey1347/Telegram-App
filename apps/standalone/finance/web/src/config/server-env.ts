import { resolve } from "node:path";
import { localDatabaseEnvironment } from "../../../../../../scripts/dev/dev-database-environment.mjs";
import { publicFinanceWebEnvironment } from "./public-env";

export function isFinanceDevelopment() {
  return process.env.NODE_ENV === "development";
}

export function resolveFinanceDatabaseEnvironment() {
  return (
    publicFinanceWebEnvironment.databaseEnvironment ??
    localDatabaseEnvironment(
      process.env,
      resolve(process.cwd(), "../../../../.env"),
    )
  );
}
