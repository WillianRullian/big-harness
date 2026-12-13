import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const VALIDATE_SCRIPT = join(REPO_ROOT, 'scripts', 'validate.mjs');
const DECK_VALIDATOR = join(REPO_ROOT, 'skills', 'presentation-deck', 'scripts', 'validate-deck-spec.mjs');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf-8');
}

function makeSyntheticRepo(root) {
  writeText(
    join(root, 'skills', 'sample-skill', 'SKILL.md'),
    '---\nname: sample-skill\ndescription: >-\n  Sample skill description.\n---\n# Sample Skill\n'
  );
  writeText(join(root, '.agents', 'hooks.json'), JSON.stringify({ preCommit: { enabled: true } }));

  const pluginDir = join(root, 'plugins', 'harness-orchestrator');
  writeText(join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'harness-orchestrator', version: '1.0.0' }));
  writeText(join(pluginDir, 'hooks.json'), JSON.stringify({ telemetry: { enabled: true } }));
  writeText(join(pluginDir, 'rules', 'AGENTS.md'), '# Global Rules\nFollow strict checks.\n');
  writeText(
    join(pluginDir, 'agents', 'sample-agent.md'),
    '---\nname: sample-agent\ndescription: >-\n  Read-only sample agent.\nsubagent: true\nmainAgent: false\ntools: [read_file]\n---\n# Agent\n'
  );
  writeText(
    join(pluginDir, 'skills', 'sample-plugin-skill', 'SKILL.md'),
    '---\nname: sample-plugin-skill\ndescription: Plugin skill description.\n---\n# Plugin Skill\n'
  );

  const monitorDir = join(pluginDir, 'sidecars', 'agent_monitor');
  writeText(join(monitorDir, 'sidecar.json'), JSON.stringify({ command: 'node', args: ['main.mjs'] }));
  writeText(join(monitorDir, 'package.json'), JSON.stringify({ name: 'agent_monitor', type: 'module' }));
  writeText(join(monitorDir, 'index.html'), '<html><body><div id="status-ok"></div></body></html>\n');
  writeText(join(monitorDir, 'styles.css'), ':root { --am-fg: #111; }\n');
  writeText(join(monitorDir, 'app.js'), "const el = $('status-ok');\n");
}

function runValidator(root) {
  try {
    const out = execFileSync(process.execPath, [VALIDATE_SCRIPT], {
      env: { ...process.env, HARNESS_VALIDATE_ROOT: root },
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, output: out };
  } catch (err) {
    return {
      code: err.status ?? 1,
      output: `${err.stdout || ''}\n${err.stderr || ''}`,
    };
  }
}

test('validate.mjs passes on valid synthetic repo and rejects broken frontmatter, UI, rule, and leaks', () => {
  const baseTemp = mkdtempSync(join(tmpdir(), 'bh-val-test-'));
  try {
    const cleanRepo = join(baseTemp, 'clean');
    makeSyntheticRepo(cleanRepo);
    const okRes = runValidator(cleanRepo);
    assert.equal(okRes.code, 0, okRes.output);
    assert.match(okRes.output, /\[OK\] big-harness validation passed/);

    // 1. Empty multiline YAML description
    const emptyDescRepo = join(baseTemp, 'empty-desc');
    makeSyntheticRepo(emptyDescRepo);
    writeText(
      join(emptyDescRepo, 'skills', 'sample-skill', 'SKILL.md'),
      '---\nname: sample-skill\ndescription: >-\n\n---\n# Broken\n'
    );
    const emptyDescRes = runValidator(emptyDescRepo);
    assert.notEqual(emptyDescRes.code, 0);
    assert.match(emptyDescRes.output, /frontmatter description must be non-empty/);

    // 2. Reserved CSS variable
    const cssRepo = join(baseTemp, 'bad-css');
    makeSyntheticRepo(cssRepo);
    writeText(
      join(cssRepo, 'plugins', 'harness-orchestrator', 'sidecars', 'agent_monitor', 'styles.css'),
      ':root { --muted: #999; }\n'
    );
    const cssRes = runValidator(cssRepo);
    assert.notEqual(cssRes.code, 0);
    assert.match(cssRes.output, /reserved host CSS variables/);

    // 3. Missing DOM id in app.js
    const domRepo = join(baseTemp, 'bad-dom');
    makeSyntheticRepo(domRepo);
    writeText(
      join(domRepo, 'plugins', 'harness-orchestrator', 'sidecars', 'agent_monitor', 'app.js'),
      "const el = $('non-existent-id');\n"
    );
    const domRes = runValidator(domRepo);
    assert.notEqual(domRes.code, 0);
    assert.match(domRes.output, /missing DOM id "non-existent-id"/);

    // 4. YAML frontmatter in rules/AGENTS.md
    const ruleRepo = join(baseTemp, 'bad-rule');
    makeSyntheticRepo(ruleRepo);
    writeText(
      join(ruleRepo, 'plugins', 'harness-orchestrator', 'rules', 'AGENTS.md'),
      '---\nname: bad\n---\n# Rules\n'
    );
    const ruleRes = runValidator(ruleRepo);
    assert.notEqual(ruleRes.code, 0);
    assert.match(ruleRes.output, /must NOT start with YAML frontmatter/);

    // 5. Hardcoded user path + personal email leak (constructed dynamically)
    const leakRepo = join(baseTemp, 'bad-leak');
    makeSyntheticRepo(leakRepo);
    const syntheticWinPath = ['C:', 'Users', 'somebody', 'project'].join('\\');
    const syntheticEmail = ['person', 'gmail.com'].join('@');
    writeText(
      join(leakRepo, 'skills', 'sample-skill', 'SKILL.md'),
      `---\nname: sample-skill\ndescription: Valid desc.\n---\nPath: ${syntheticWinPath}\nMail: ${syntheticEmail}\n`
    );
    const leakRes = runValidator(leakRepo);
    assert.notEqual(leakRes.code, 0);
    assert.match(leakRes.output, /hardcoded Windows user path/);
    assert.match(leakRes.output, /personal email address/);
  } finally {
    rmSync(baseTemp, { recursive: true, force: true });
  }
});

test('validate-deck-spec.mjs accepts valid deck-spec.json and rejects slop/lazy titles', () => {
  const baseTemp = mkdtempSync(join(tmpdir(), 'bh-deck-test-'));
  try {
    const validPath = join(baseTemp, 'valid-deck.json');
    writeText(
      validPath,
      JSON.stringify({
        title: 'Quarterly Engineering Reliability Review',
        language: 'en',
        template: 'swiss-editorial',
        slides: [
          {
            id: 'slide-1',
            role: 'cover',
            layoutArchetype: 'cover-editorial',
            title: 'Engineering Reliability Q4',
          },
          {
            id: 'slide-2',
            role: 'executive-summary',
            layoutArchetype: 'split-4-8',
            title: 'Latency dropped 42% after queue isolation',
            bullets: ['P99 fell from 410ms to 238ms across primary endpoints'],
          },
        ],
      })
    );

    const okOut = execFileSync(process.execPath, [DECK_VALIDATOR, validPath], { encoding: 'utf-8' });
    assert.match(okOut, /\[OK\] deck-spec valid/);

    const badPath = join(baseTemp, 'bad-deck.json');
    writeText(
      badPath,
      JSON.stringify({
        title: 'Bad Deck',
        language: 'en',
        template: 'swiss-editorial',
        slides: [
          {
            id: 'slide-1',
            role: 'executive-summary',
            layoutArchetype: 'split-4-8',
            title: 'Overview',
            bullets: ['A cutting-edge solution with TODO'],
          },
        ],
      })
    );

    assert.throws(() => {
      execFileSync(process.execPath, [DECK_VALIDATOR, badPath], { stdio: 'pipe' });
    });
  } finally {
    rmSync(baseTemp, { recursive: true, force: true });
  }
});
