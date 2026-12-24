import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');

const { auditSkills } = await import(pathToFileURL(join(REPO_ROOT, 'scripts', 'audit-skills.mjs')).href);
const { auditDiffText } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', 'git-and-release-hygiene', 'scripts', 'audit-diff.mjs')).href
);
const { auditSqlContent } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', 'api-and-database-design', 'scripts', 'audit-sql-migrations.mjs')).href
);

function writeText(p, content) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content, 'utf-8');
}

test('auditSkills validates real repository budget/links and detects broken links on synthetic repo', () => {
  const realReport = auditSkills(REPO_ROOT);
  assert.equal(realReport.ok, true, realReport.errors.join('; '));
  assert.equal(realReport.skillsCount, 18);
  assert.equal(realReport.agentsCount, 7);
  assert.equal(realReport.brokenLinks.length, 0);
  assert.ok(realReport.budget.totalBytes < realReport.budget.maxAlwaysOnBytes);

  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-audit-test-'));
  try {
    writeText(join(tempRoot, 'README.md'), '# Test\nSee [Missing](./does-not-exist.md).\n');
    writeText(
      join(tempRoot, 'skills', 'alpha', 'SKILL.md'),
      '---\nname: alpha\ndescription: Alpha skill.\n---\nSee [broken](./scripts/missing.mjs).\n'
    );
    writeText(join(tempRoot, 'plugins', 'harness-orchestrator', 'rules', 'AGENTS.md'), '# Rules\n');

    const badReport = auditSkills(tempRoot, { maxAlwaysOnBytes: 5000 });
    assert.equal(badReport.ok, false);
    assert.equal(badReport.brokenLinks.length, 2);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('auditDiffText blocks forbidden files, secrets, PII, and warns on debug leftovers while allowing clean diffs', () => {
  const cleanDiff = [
    'diff --git a/src/service.js b/src/service.js',
    '--- a/src/service.js',
    '+++ b/src/service.js',
    '@@ -1 +1,2 @@',
    '+// Author: maintainer@users.noreply.github.com',
    '+export const ok = true;',
  ].join('\n');

  const cleanReport = auditDiffText(cleanDiff, { skipOsUser: true });
  assert.equal(cleanReport.ok, true);
  assert.equal(cleanReport.blockers.length, 0);
  assert.equal(cleanReport.warnings.length, 0);

  const fakeToken = ['ghp', '1234567890abcdef1234'].join('_');
  const fakeWinPath = ['C:', 'Users', 'alice', 'secret.txt'].join('\\');
  const fakeEmail = ['dev', 'gmail.com'].join('@');

  const dirtyDiff = [
    'diff --git a/.env.production b/.env.production',
    '+++ b/.env.production',
    '+NODE_ENV=production',
    'diff --git a/src/app.js b/src/app.js',
    '+++ b/src/app.js',
    `+const token = "${fakeToken}";`,
    `+const p = "${fakeWinPath}";`,
    `+const mail = "${fakeEmail}";`,
    '+console.log("debug");',
  ].join('\n');

  const dirtyReport = auditDiffText(dirtyDiff, { skipOsUser: true, maxFiles: 1 });
  assert.equal(dirtyReport.ok, false);
  assert.ok(dirtyReport.blockers.some((b) => b.rule === 'forbidden-file'));
  assert.ok(dirtyReport.blockers.filter((b) => b.rule === 'secret-or-pii').length >= 3);
  assert.ok(dirtyReport.warnings.some((w) => w.rule === 'debug-leftover'));
  assert.ok(dirtyReport.warnings.some((w) => w.rule === 'diff-files-size'));
});

test('auditSqlContent enforces expand-and-contract safety and allows guarded or safe migrations', () => {
  const safeSql = [
    'ALTER TABLE orders ADD COLUMN status TEXT DEFAULT \'pending\' NOT NULL;',
    'CREATE INDEX CONCURRENTLY idx_orders_tenant_created ON orders (tenant_id, created_at);',
    'UPDATE orders SET status = \'done\' WHERE id = 1;',
  ].join('\n');

  const safeReport = auditSqlContent(safeSql, '001_safe.sql');
  assert.equal(safeReport.ok, true);
  assert.equal(safeReport.blockers.length, 0);
  assert.equal(safeReport.warnings.length, 0);

  const riskySql = [
    'DROP TABLE legacy_users;',
    'ALTER TABLE orders DROP COLUMN old_col;',
    'ALTER TABLE orders ADD COLUMN required_note TEXT NOT NULL;',
    'DELETE FROM orders;',
    'CREATE INDEX idx_orders_status ON orders (status);',
    'ALTER TABLE orders RENAME COLUMN note TO notes;',
  ].join('\n');

  const riskyReport = auditSqlContent(riskySql, '002_risky.sql');
  assert.equal(riskyReport.ok, false);
  assert.equal(riskyReport.blockers.length, 4);
  assert.equal(riskyReport.warnings.length, 2);

  const guardedDrop = '-- allow-destructive\nALTER TABLE orders DROP COLUMN deprecated_col;\n';
  const guardedReport = auditSqlContent(guardedDrop, '003_contract.sql');
  assert.equal(guardedReport.ok, true);
  assert.equal(guardedReport.blockers.length, 0);
});
