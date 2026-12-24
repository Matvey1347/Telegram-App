# Migration index checks

CI checks added or changed Prisma migration SQL against the pull request base.
An ordinary `CREATE INDEX` is allowed only after an unconditional `CREATE TABLE`
for the same table in that migration. For existing tables use a separate migration
containing only `CREATE INDEX CONCURRENTLY`. CI also checks PostgreSQL's index
readiness and validity after applying migrations. Dynamic SQL in procedural
migration bodies is rejected because the checker cannot inspect the generated DDL.

Run `node scripts/migrations/check-indexes.mjs path/to/migration.sql` locally.
The checker is conservative, not a general PostgreSQL parser: unrecognized index
syntax is rejected for manual rewrite. It does not modify historical migrations.
