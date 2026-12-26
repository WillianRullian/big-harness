import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const { parseColorToRgb, contrastRatio, auditCssText, auditHtmlText, auditDtcgTokens } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', 'frontend-design', 'scripts', 'audit-design-tokens.mjs')).href
);
const { compileBlockout, buildSceneFromSpec, serializeObj } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', '3d-modeling', 'scripts', 'compile-blockout.mjs')).href
);
const { auditMeshFile, analyzeMeshGeometry } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', '3d-modeling', 'scripts', 'audit-mesh.mjs')).href
);
const { scaffoldThreejsStudio } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', '3d-modeling', 'scripts', 'scaffold-threejs-studio.mjs')).href
);
const { buildPbrViewer } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', '3d-modeling', 'scripts', 'render-pbr-viewer.mjs')).href
);
const { scaffoldCadBlender } = await import(
  pathToFileURL(join(REPO_ROOT, 'skills', '3d-modeling', 'scripts', 'scaffold-cad-blender.mjs')).href
);

function writeText(p, content) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content, 'utf-8');
}

test('auditSkills validates real repository budget/links and detects broken links on synthetic repo', () => {
  const realReport = auditSkills(REPO_ROOT);
  assert.equal(realReport.ok, true, realReport.errors.join('; '));
  assert.equal(realReport.skillsCount, 19);
  assert.equal(realReport.agentsCount, 8);
  assert.equal(realReport.brokenLinks.length, 0);
  assert.equal(realReport.warnings.length, 0, realReport.warnings.join('; '));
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

test('audit-design-tokens validates WCAG AA contrast, oklch, W3C DTCG tokens, motion, and semantic HTML', () => {
  assert.deepEqual(parseColorToRgb('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.ok(contrastRatio('#ffffff', '#18202c') > 15);
  assert.ok(contrastRatio('oklch(0.95 0.01 250)', 'oklch(0.2 0.02 250)') > 10);

  const goodCss = [
    ':root { --bg: #f8fafc; --fg: #0f172a; }',
    '.btn { color: var(--fg); background: var(--bg); transition: opacity 150ms ease; }',
    '.btn:hover { opacity: 0.9; }',
    '.btn:focus-visible { outline: 2px solid #2563eb; }',
    '@media (prefers-reduced-motion: reduce) { .btn { transition: none; } }',
  ].join('\n');
  const goodRes = auditCssText(goodCss, 'good.css');
  assert.equal(goodRes.ok, true, JSON.stringify(goodRes.blockers));
  assert.equal(goodRes.warnings.length, 0, JSON.stringify(goodRes.warnings));

  const badCss = [
    '[data-theme="dark"] { --bg: #000000; --fg: #333333; }',
    '.card { color: #9ca3af; background-color: #ffffff; transition: all 200ms; }',
    '.box { transition: width 200ms ease; }',
    '.box:hover { opacity: 0.8; }',
  ].join('\n');
  const badRes = auditCssText(badCss, 'bad.css');
  assert.equal(badRes.ok, false);
  assert.ok(badRes.blockers.some((b) => b.rule === 'transition-all'));
  assert.ok(badRes.blockers.some((b) => b.rule === 'layout-transition'));
  assert.ok(badRes.blockers.some((b) => b.rule === 'wcag-contrast-fail'));
  assert.ok(badRes.warnings.some((w) => w.rule === 'pure-black-dark-bg'));
  assert.ok(badRes.warnings.some((w) => w.rule === 'missing-reduced-motion'));
  assert.ok(badRes.warnings.some((w) => w.rule === 'missing-focus-visible'));

  const badHtml = '<html><body><div onclick="x()">Hi</div><button><svg></svg></button><img src="a.png"></body></html>';
  const htmlRes = auditHtmlText(badHtml, 'bad.html');
  assert.equal(htmlRes.ok, false);
  assert.ok(htmlRes.blockers.some((b) => b.rule === 'clickable-div'));
  assert.ok(htmlRes.blockers.some((b) => b.rule === 'icon-button-no-label'));
  assert.ok(htmlRes.blockers.some((b) => b.rule === 'img-no-alt'));
  assert.ok(htmlRes.warnings.some((w) => w.rule === 'missing-lang'));

  const dtcg = {
    palette: {
      slate: { 900: { $value: '#0f172a', $type: 'color' } },
      white: { $value: '#f8fafc', $type: 'color' },
    },
    color: {
      bg: { $value: '{palette.white}', $type: 'color' },
      fg: { $value: '{palette.slate.900}', $type: 'color' },
    },
    contrastPairs: [
      { name: 'body', fg: '{color.fg}', bg: '{color.bg}', minRatio: 4.5 },
    ],
  };
  assert.equal(auditDtcgTokens(dtcg, 'tokens.json').ok, true);
  dtcg.contrastPairs.push({ name: 'bad', fg: '#cccccc', bg: '#ffffff', minRatio: 4.5 });
  assert.equal(auditDtcgTokens(dtcg, 'tokens.json').ok, false);
});

test('compile-blockout and audit-mesh handle all primitives, modifiers, watertightness, and failure checks', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-3d-test-'));
  try {
    const spec = {
      meta: { name: 'unit-rig', units: 'm', groundToZero: true },
      budget: { blockoutMaxTris: 2500 },
      materials: {
        steel: { color: '#475569', roughness: 0.4, metalness: 0.8 },
        accent: { color: '#f59e0b', roughness: 0.5, metalness: 0.1 },
      },
      parts: [
        { id: 'base', shape: 'box', params: { width: 1, height: 0.2, depth: 0.8 }, material: 'steel', position: [0, 0.5, 0] },
        { id: 'leg', shape: 'cylinder', params: { radius: 0.06, height: 0.4, radialSegments: 10 }, material: 'steel', position: [0.35, 0.2, 0.25], mirror: 'x' },
        { id: 'cap', shape: 'cone', params: { radius: 0.12, height: 0.2, radialSegments: 10 }, material: 'accent', position: [0, 0.7, 0] },
        { id: 'orb', shape: 'sphere', params: { radius: 0.1, widthSegments: 8, heightSegments: 6 }, material: 'accent', position: [0, 0.9, 0] },
        { id: 'ring', shape: 'torus', params: { radius: 0.18, tube: 0.04, radialSegments: 6, tubularSegments: 10 }, material: 'steel', position: [0, 0.65, 0] },
        { id: 'fin', shape: 'extrude', params: { points: [[0, 0], [0.2, 0], [0.2, 0.08], [0.08, 0.08], [0.08, 0.2], [0, 0.2]], height: 0.05 }, material: 'accent', position: [-0.3, 0.65, -0.2] },
        { id: 'knob', shape: 'lathe', params: { profile: [[0.08, 0], [0.1, 0.06], [0.05, 0.14], [0, 0.18]], radialSegments: 10 }, material: 'steel', position: [0, 1.0, 0] },
        { id: 'bolt', shape: 'cylinder', params: { radius: 0.02, height: 0.04, radialSegments: 8 }, material: 'accent', position: [-0.4, 0.61, 0], array: { type: 'linear', count: 3, offset: [0.15, 0, 0] } },
      ],
    };

    const specPath = join(tempRoot, 'model-spec.json');
    const outDir = join(tempRoot, 'blockout');
    writeFileSync(specPath, JSON.stringify(spec, null, 2), 'utf-8');

    const compiled = compileBlockout(specPath, outDir, { mode: 'blockout' });
    assert.equal(compiled.ok, true);
    assert.ok(compiled.totalTriangles <= 2500);
    assert.ok(Math.abs(compiled.bounds.min[1]) < 1e-4);

    const html = readFileSync(compiled.outputs.previewPath, 'utf-8');
    assert.ok(!/https?:\/\//i.test(html), 'preview-blockout.html must be 100% offline with zero external URLs');
    assert.ok(html.includes('unit-rig'));
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'preview-blockout.html must contain an inline script');
    assert.doesNotThrow(() => new Function(scriptMatch[1]), 'inline preview script must have valid JS syntax');

    const glbAudit = auditMeshFile(compiled.outputs.glbPath, { mode: 'blockout', requireWatertight: true, spec });
    assert.equal(glbAudit.ok, true, JSON.stringify(glbAudit.blockers));
    assert.equal(glbAudit.isWatertight, true, JSON.stringify(glbAudit.edges));
    assert.ok(glbAudit.bounds.min[1] < 0.01);

    const objAudit = auditMeshFile(compiled.outputs.objPath, { mode: 'blockout', requireWatertight: true, spec });
    assert.equal(objAudit.ok, true, JSON.stringify(objAudit.blockers));
    assert.equal(objAudit.isWatertight, true, JSON.stringify(objAudit.edges));

    // Verify failure detection on an open single triangle & over-budget mesh
    const openAudit = analyzeMeshGeometry({
      format: 'obj',
      triangles: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]],
      names: [],
    }, { mode: 'blockout', requireWatertight: true });
    assert.equal(openAudit.ok, false);
    assert.equal(openAudit.isWatertight, false);
    assert.ok(openAudit.blockers.some((b) => b.rule === 'not-watertight'));

    const overBudget = analyzeMeshGeometry({
      format: 'obj',
      triangles: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[1, 0, 0], [1, 1, 0], [0, 1, 0]]],
      names: [],
    }, { mode: 'blockout', maxTris: 1 });
    assert.equal(overBudget.ok, false);
    assert.ok(overBudget.blockers.some((b) => b.rule === 'poly-budget-exceeded'));

    // Quick serializeObj smoke check
    const scene = buildSceneFromSpec(spec, { mode: 'blockout' });
    assert.ok(serializeObj(scene).includes('g leg_mirror'));
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('scaffoldThreejsStudio creates valid local Three.js studio files', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-studio-test-'));
  try {
    const res = scaffoldThreejsStudio(tempRoot);
    assert.equal(res.ok, true);
    for (const f of ['package.json', 'server.mjs', 'index.html', 'studio.js', 'build-model.mjs', 'README.md']) {
      assert.ok(existsSync(join(tempRoot, f)), `Missing studio file: ${f}`);
    }
    const pkg = JSON.parse(readFileSync(join(tempRoot, 'package.json'), 'utf-8'));
    assert.ok(pkg.dependencies.three);
    assert.ok(pkg.dependencies['three-bvh-csg']);
    for (const jsFile of ['server.mjs', 'studio.js', 'build-model.mjs']) {
      execFileSync(process.execPath, ['--check', join(tempRoot, jsFile)], { stdio: 'pipe' });
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('render-pbr-viewer generates offline GGX PBR HTML with dynamic contact shadows and valid JS/CSS', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-pbr-test-'));
  try {
    const spec = {
      meta: { name: 'pbr-lamp', units: 'm', groundToZero: true },
      budget: { detailMaxTris: 20000 },
      materials: {
        metal: { color: '#475569', roughness: 0.35, metalness: 0.85, finish: 'brushed' },
        glow: { color: '#f59e0b', roughness: 0.2, metalness: 0.1, finish: 'emissive' },
      },
      parts: [
        { id: 'base', shape: 'cylinder', params: { radius: 0.12, height: 0.03, radialSegments: 24 }, material: 'metal', position: [0, 0.015, 0] },
        { id: 'stem', shape: 'cylinder', params: { radius: 0.015, height: 0.28, radialSegments: 20 }, material: 'metal', position: [0, 0.16, 0] },
        { id: 'bulb', shape: 'sphere', params: { radius: 0.04, widthSegments: 16, heightSegments: 12 }, material: 'glow', position: [0, 0.32, 0] },
      ],
    };
    const specPath = join(tempRoot, 'model-spec.json');
    const outPath = join(tempRoot, 'preview-pbr.html');
    writeFileSync(specPath, JSON.stringify(spec, null, 2), 'utf-8');

    const res = buildPbrViewer(specPath, outPath, { mode: 'detail' });
    assert.equal(res.ok, true);
    assert.ok(res.contactShadowsCount >= 1);
    const html = readFileSync(outPath, 'utf-8');
    assert.ok(!/https?:\/\//i.test(html), 'preview-pbr.html must have zero external URLs');
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'preview-pbr.html must contain inline script');
    assert.doesNotThrow(() => new Function(scriptMatch[1]), 'inline PBR script must have valid JS syntax');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('scaffoldCadBlender generates syntax-valid Python scripts for build123d, manifold3d, and blender', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-cad-test-'));
  try {
    const res = scaffoldCadBlender(tempRoot, { track: 'all' });
    assert.equal(res.ok, true);
    for (const f of ['build_build123d.py', 'build_manifold.py', 'build_blender.py', 'README.md']) {
      assert.ok(existsSync(join(tempRoot, f)), `Missing CAD/Blender template: ${f}`);
    }
    execFileSync(
      'python',
      ['-m', 'py_compile', join(tempRoot, 'build_build123d.py'), join(tempRoot, 'build_manifold.py'), join(tempRoot, 'build_blender.py')],
      { stdio: 'pipe' }
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
