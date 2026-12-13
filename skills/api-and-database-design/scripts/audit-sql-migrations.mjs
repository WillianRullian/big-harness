import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function stripSqlComments(sql) {
  return String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ');
}

function splitStatements(sql) {
  return stripSqlComments(sql)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function auditSqlContent(sql, fileLabel = 'migration.sql', options = {}) {
  const raw = String(sql || '');
  const allowDestructive = /--\s*allow-destructive\b/i.test(raw);
  const strict = Boolean(options.strict);

  const blockers = [];
  const warnings = [];
  const statements = splitStatements(raw);

  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    const loc = `${fileLabel}#stmt${i + 1}`;

    if (!allowDestructive && /\b(DROP\s+TABLE|TRUNCATE\s+(?:TABLE\s+)?[A-Z0-9_."`]+)/i.test(stmt)) {
      blockers.push({ location: loc, rule: 'destructive-table-op', detail: 'DROP TABLE / TRUNCATE detected without "-- allow-destructive" guard' });
    }

    if (!allowDestructive && /\bALTER\s+TABLE\b[\s\S]*?\bDROP\s+(?:COLUMN\s+)?[A-Z0-9_."`]+/i.test(stmt) && /\bDROP\s+COLUMN\b/i.test(stmt)) {
      blockers.push({ location: loc, rule: 'drop-column', detail: 'Direct DROP COLUMN breaks expand-and-contract unless guarded with "-- allow-destructive"' });
    }

    if (/\bALTER\s+TABLE\b[\s\S]*?\bADD\s+(?:COLUMN\s+)?[A-Z0-9_."`]+[\s\S]*?\bNOT\s+NULL\b/i.test(stmt) && !/\bDEFAULT\b/i.test(stmt)) {
      blockers.push({ location: loc, rule: 'not-null-no-default', detail: 'ALTER TABLE ADD ... NOT NULL without DEFAULT risks table lock / failure on populated tables' });
    }

    if (/^(UPDATE\s+[A-Z0-9_."`]+\s+SET\b|DELETE\s+FROM\s+[A-Z0-9_."`]+)/i.test(stmt) && !/\bWHERE\b/i.test(stmt)) {
      blockers.push({ location: loc, rule: 'unbounded-dml', detail: 'UPDATE / DELETE statement missing WHERE clause' });
    }

    if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(stmt) && !/\bCONCURRENTLY\b/i.test(stmt)) {
      warnings.push({ location: loc, rule: 'index-without-concurrently', detail: 'CREATE INDEX without CONCURRENTLY may lock writes on large tables' });
    }

    if (/\bALTER\s+TABLE\b[\s\S]*?\bRENAME\s+(?:COLUMN|TO)\b/i.test(stmt)) {
      warnings.push({ location: loc, rule: 'rename-breaking-change', detail: 'RENAME COLUMN/TABLE can break active readers during rolling deploys' });
    }

    if (/\bALTER\s+TABLE\b[\s\S]*?\bALTER\s+COLUMN\b[\s\S]*?\bTYPE\b/i.test(stmt)) {
      warnings.push({ location: loc, rule: 'alter-column-type', detail: 'ALTER COLUMN TYPE may rewrite table and hold ACCESS EXCLUSIVE lock' });
    }
  }

  return {
    file: fileLabel,
    statementsCount: statements.length,
    blockers,
    warnings,
    ok: blockers.length === 0 && (!strict || warnings.length === 0),
  };
}

function collectSqlFiles(targets) {
  const out = [];
  function walk(p) {
    if (!existsSync(p)) return;
    const st = statSync(p);
    if (st.isFile()) {
      if (extname(p).toLowerCase() === '.sql') out.push(p);
    } else if (st.isDirectory()) {
      for (const entry of readdirSync(p)) walk(join(p, entry));
    }
  }
  for (const t of targets) walk(resolve(t));
  return out;
}

export function auditSqlTargets(targets, options = {}) {
  const files = collectSqlFiles(targets);
  const reports = files.map((f) => auditSqlContent(readFileSync(f, 'utf-8'), f, options));
  const blockers = reports.flatMap((r) => r.blockers);
  const warnings = reports.flatMap((r) => r.warnings);
  return {
    filesCount: files.length,
    blockers,
    warnings,
    reports,
    ok: blockers.length === 0 && (!options.strict || warnings.length === 0),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const strict = args.includes('--strict');
  const targets = args.filter((a) => !a.startsWith('--'));
  if (targets.length === 0) {
    console.error('Usage: node audit-sql-migrations.mjs <sql-file-or-dir> [...] [--strict] [--json]');
    process.exit(1);
  }
  const report = auditSqlTargets(targets, { strict });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }
  console.log(`[audit-sql] files=${report.filesCount} blockers=${report.blockers.length} warnings=${report.warnings.length}`);
  for (const w of report.warnings) console.warn(`[WARN] ${w.location}: ${w.detail}`);
  for (const b of report.blockers) console.error(`[BLOCKER] ${b.location}: ${b.detail}`);
  process.exit(report.ok ? 0 : 1);
}
