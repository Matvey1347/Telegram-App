import { readFileSync } from 'node:fs';

// A migration may use non-concurrent indexes only for tables it creates itself.
// Quoted identifiers are retained; comments and string literals cannot introduce DDL.
const identifier = '(?:"(?:[^"]|"")*"|[a-zA-Z_][\\w$]*)(?:\\s*\\.\\s*(?:"(?:[^"]|"")*"|[a-zA-Z_][\\w$]*))?';
const tablePattern = new RegExp(`^CREATE\\s+TABLE\\s+(${identifier})\\s*\\(`, 'i');
const indexPattern = new RegExp(`^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?${identifier}\\s+ON\\s+(?:ONLY\\s+)?(${identifier})(?=\\s|\\(|$)`, 'i');

function normalize(name) {
  return name.split(/\s*\.\s*/).map(part => part.startsWith('"') ? part.slice(1, -1).replaceAll('""', '"') : part.toLowerCase()).join('.');
}

// Split only at SQL statement boundaries, preserving quoted identifiers and bodies.
function splitSql(sql) {
  const statements = [];
  let current = '';
  for (let i = 0; i < sql.length;) {
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i + 2);
      i = end < 0 ? sql.length : end;
      current += ' ';
    } else if (sql.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith('/*', i)) { depth++; i += 2; }
        else if (sql.startsWith('*/', i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) throw new Error('Unterminated SQL comment');
      current += ' ';
    } else if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i];
      current += sql[i++];
      let closed = false;
      while (i < sql.length) {
        const ch = sql[i++];
        current += ch;
        if (ch === quote && sql[i] === quote) current += sql[i++];
        else if (ch === quote) { closed = true; break; }
        else if (ch === '\\' && quote === "'" && i < sql.length) current += sql[i++];
      }
      if (!closed) throw new Error('Unterminated SQL quote');
    } else if (sql[i] === '$' && /^\$[a-zA-Z_0-9]*\$/.test(sql.slice(i))) {
      const tag = sql.slice(i).match(/^\$[a-zA-Z_0-9]*\$/)[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0) throw new Error('Unterminated SQL dollar quote');
      current += sql.slice(i, end + tag.length);
      i = end + tag.length;
    } else if (sql[i] === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
      i++;
    } else current += sql[i++];
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

for (const path of process.argv.slice(2)) {
  const created = new Set();
  const statements = splitSql(readFileSync(path, 'utf8'));
  for (const statement of statements) {
    const table = statement.match(tablePattern);
    if (table) created.add(normalize(table[1]));
    // A dropped or renamed table no longer proves the name belongs to a table made here.
    if (/^(?:DROP\s+TABLE|ALTER\s+TABLE\b.*\bRENAME\b)/is.test(statement)) created.clear();
    const index = statement.match(indexPattern);
    if (/^(?:DO|CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE))\b/i.test(statement) && /\bEXECUTE\b/i.test(statement)) {
      console.error(`${path}: dynamic SQL cannot be checked for blocking index creation`);
      process.exitCode = 1;
    }
    if (!index && /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(statement)) {
      console.error(`${path}: unrecognized or procedural CREATE INDEX requires manual review`);
      process.exitCode = 1;
    }
    if (index && !index[1] && !created.has(normalize(index[2]))) {
      console.error(`${path}: CREATE INDEX on existing ${index[2]} requires CONCURRENTLY`);
      process.exitCode = 1;
    }
    if (index?.[1] && statements.length !== 1) {
      console.error(`${path}: CREATE INDEX CONCURRENTLY must be a separate migration`);
      process.exitCode = 1;
    }
  }
}
