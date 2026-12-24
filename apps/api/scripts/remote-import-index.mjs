// A catalog row counts as the expected index only when it is unique, partial on
// "remoteImportKey" IS NOT NULL, and PostgreSQL reports it valid and ready
// (an interrupted CREATE INDEX CONCURRENTLY leaves indisvalid = false).
export function isUsableRemoteImportIndex(row) {
  return (
    row.indisunique === true &&
    row.indisvalid === true &&
    row.indisready === true &&
    row.predicate?.replaceAll(/[()\s]/g, '') === '"remoteImportKey"ISNOTNULL'
  );
}
