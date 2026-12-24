#!/usr/bin/env node
/** Static Prisma call inventory. Run after pnpm install: node tools/audit/tenant-prisma-inventory.cjs > inventory.ndjson */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const apiRequire = createRequire(path.join(root, 'apps/api/package.json'));
const ts = process.env.AUDIT_TYPESCRIPT_PATH
  ? require(process.env.AUDIT_TYPESCRIPT_PATH)
  : apiRequire('typescript');
const methods = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'update', 'delete', 'upsert', 'updateMany', 'deleteMany']);
const ownerFields = new Set(['workspaceId', 'profileId', 'ownerId', 'userId']);

function schemaModels(schema) {
  const models = new Map();
  for (const match of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const [, name, body] = match;
    const fields = [...body.matchAll(/^\s*(\w+)\s+[^\s]+[^\n]*$/gm)].map((field) => field[1]);
    const scope = fields.filter((field) => field === 'workspaceId' || field === 'profileId');
    const unique = [...body.matchAll(/^\s*(\w+)\s+[^\n]*?@(id|unique)\b/gm)].map((item) => item[1]);
    for (const item of body.matchAll(/@@(?:id|unique)\s*\(\s*\[([^\]]+)\]/g)) unique.push(item[1].split(',').map((field) => field.trim()).join('_'));
    models.set(name[0].toLowerCase() + name.slice(1), { name, scope, unique });
  }
  return models;
}
function filesBelow(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);
    if (entry.isDirectory()) return filesBelow(name);
    return entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [name] : [];
  });
}
function unwrap(node) {
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
  return node;
}
function propertyName(name, source) {
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) ? name.text : name?.getText(source) || '?';
}
// Resolve only a single unambiguous declaration in the same file. Everything else remains unknown.
function initializer(node, declarations, seen = new Set()) {
  node = unwrap(node);
  if (!node || !ts.isIdentifier(node) || seen.has(node.text)) return node;
  const entries = declarations.get(node.text) || [];
  if (entries.length !== 1) return node;
  seen.add(node.text);
  return initializer(entries[0], declarations, seen);
}
function keysOf(node, source, declarations, keys = new Set(), seen = new Set()) {
  node = unwrap(node);
  if (!node || seen.has(node)) return { keys, unresolved: true };
  seen.add(node);
  if (ts.isArrayLiteralExpression(node)) {
    let unresolved = false;
    for (const element of node.elements) unresolved = keysOf(element, source, declarations, keys, seen).unresolved || unresolved;
    return { keys, unresolved };
  }
  if (!ts.isObjectLiteralExpression(node)) return { keys, unresolved: true };
  let unresolved = false;
  for (const property of node.properties) {
    if (ts.isSpreadAssignment(property)) {
      unresolved = keysOf(property.expression, source, declarations, keys, seen).unresolved || unresolved;
      continue;
    }
    const key = propertyName(property.name, source);
    keys.add(key);
    const value = ts.isPropertyAssignment(property) ? unwrap(property.initializer) : undefined;
    if (value && (ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value))) {
      unresolved = keysOf(value, source, declarations, keys, seen).unresolved || unresolved;
    } else if (value && ['AND', 'OR', 'NOT'].includes(key)) {
      unresolved = keysOf(value, source, declarations, keys, seen).unresolved || unresolved;
    }
  }
  return { keys, unresolved };
}
function hasOwner(key) {
  return [...ownerFields].some((field) => key === field || key.split('_').includes(field));
}
function whereFor(call, source, declarations) {
  const argument = unwrap(call.arguments[0]);
  if (!argument || !ts.isObjectLiteralExpression(argument)) return { keys: [], unresolved: true, reason: 'arguments not statically resolved' };
  const where = argument.properties.find((p) => propertyName(p.name, source) === 'where');
  if (!where) return { keys: [], unresolved: true, reason: argument.properties.some(ts.isSpreadAssignment) ? 'argument spread' : 'no explicit where' };
  const expression = ts.isShorthandPropertyAssignment(where) ? where.name : where.initializer;
  const result = keysOf(expression, source, declarations);
  return { keys: [...result.keys].sort(), unresolved: result.unresolved, reason: result.unresolved ? 'where contains unresolved expression or spread' : null };
}
function enclosing(node, source) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isMethodDeclaration(current) || ts.isFunctionDeclaration(current) || ts.isConstructorDeclaration(current)) {
      const container = current.parent && ts.isClassDeclaration(current.parent) ? `${current.parent.name?.text || '<class>'}.` : '';
      return container + (current.name?.getText(source) || (ts.isConstructorDeclaration(current) ? 'constructor' : '<anonymous>'));
    }
  }
  return '<module>';
}
function inspectFile(file, models) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const declarations = new Map();
  function collect(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const old = declarations.get(node.name.text) || [];
      old.push(node.initializer); declarations.set(node.name.text, old);
    }
    ts.forEachChild(node, collect);
  }
  collect(source);
  const rows = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && methods.has(node.expression.name.text)) {
      const access = node.expression.expression;
      const alias = ts.isIdentifier(access) ? initializer(access, declarations) : undefined;
      const delegate = ts.isPropertyAccessExpression(access) ? access : alias && ts.isPropertyAccessExpression(alias) ? alias : undefined;
      const modelKey = delegate?.name.text;
      const model = models.get(modelKey);
      if (model) {
        const where = whereFor(node, source, declarations);
        const scoped = where.keys.some(hasOwner);
        const unique = where.keys.some((key) => key === 'id' || model.unique.includes(key));
        rows.push({
          file: path.relative(root, file), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          symbol: enclosing(node, source), model: model.name, method: node.expression.name.text,
          modelScopeFields: model.scope,
          whereKeys: where.keys, whereUnresolved: where.unresolved, reason: where.reason,
          classification: !model.scope.length ? 'model-without-direct-tenant-field' : scoped ? 'tenant-key-present-review-logic' : unique ? 'suspicious-unscoped-unique' : where.unresolved ? 'unknown-where' : 'unscoped-nonunique',
          testFile: /(?:\.(?:spec|test|e2e-spec)\.tsx?$|\/__tests__\/|\/__fixtures__\/)/.test(file),
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return rows;
}
if (require.main === module) {
  let schema = path.join(root, 'apps/api/prisma/schema.prisma');
  let directories = [path.join(root, 'apps/api/src'), path.join(root, 'products/finance/api')];
  for (let i = 2; i < process.argv.length; i += 2) {
    const flag = process.argv[i];
    const value = process.argv[i + 1];
    if (!value || !['--schema', '--source'].includes(flag)) throw new Error('Expected --schema <file> or --source <directory>');
    if (flag === '--schema') schema = path.resolve(value);
    else directories = [path.resolve(value)];
  }
  const models = schemaModels(fs.readFileSync(schema, 'utf8'));
  const sources = directories.flatMap(filesBelow).sort();
  for (const file of sources) for (const row of inspectFile(file, models)) process.stdout.write(`${JSON.stringify(row)}\n`);
}
