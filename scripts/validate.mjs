import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = process.env.HARNESS_VALIDATE_ROOT
  ? resolve(process.env.HARNESS_VALIDATE_ROOT)
  : resolve(__dirname, '..');

const errors = [];
const warnings = [];
let checks = 0;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pass() {
  checks += 1;
}

function fail(msg) {
  checks += 1;
  errors.push(msg);
}

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === '.git' || entry === 'node_modules') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else if (st.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  return m ? m[1] : null;
}

function extractFrontmatterField(fm, key) {
  const lines = fm.split(/\r?\n/);
  const keyRe = new RegExp(`^${escapeRegex(key)}:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(keyRe);
    if (!m) continue;
    const inlineVal = m[1].trim();
    if (/^[>|][+-]?$/.test(inlineVal)) {
      const block = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+/.test(lines[j])) {
          block.push(lines[j].trim());
        } else if (lines[j].trim() === '') {
          block.push('');
        } else {
          break;
        }
      }
      return block.join(' ').trim();
    }
    return inlineVal.replace(/^['"]|['"]$/g, '').trim();
  }
  return '';
}

function validateSkillDirs(baseRel) {
  const baseDir = join(REPO_ROOT, baseRel);
  if (!existsSync(baseDir)) {
    fail(`Missing skills directory: ${baseRel}`);
    return;
  }
  for (const entry of readdirSync(baseDir)) {
    const dirPath = join(baseDir, entry);
    if (!statSync(dirPath).isDirectory()) continue;
    const skillPath = join(dirPath, 'SKILL.md');
    const rel = relative(REPO_ROOT, skillPath);
    if (!existsSync(skillPath)) {
      fail(`Missing SKILL.md in ${relative(REPO_ROOT, dirPath)}`);
      continue;
    }
    const raw = readFileSync(skillPath, 'utf-8');
    const fm = parseFrontmatter(raw);
    if (!fm) {
      fail(`${rel}: missing or invalid YAML frontmatter`);
      continue;
    }
    const name = extractFrontmatterField(fm, 'name');
    const desc = extractFrontmatterField(fm, 'description');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name !== entry) {
      fail(`${rel}: frontmatter name "${name}" must match folder "${entry}" in kebab-case`);
    } else {
      pass();
    }
    if (!desc) {
      fail(`${rel}: frontmatter description must be non-empty`);
    } else {
      pass();
    }
  }
}

function validateJsonFiles() {
  const jsonPaths = [
    '.agents/hooks.json',
    'plugins/harness-orchestrator/plugin.json',
    'plugins/harness-orchestrator/hooks.json',
    'plugins/harness-orchestrator/sidecars/agent_monitor/sidecar.json',
    'plugins/harness-orchestrator/sidecars/agent_monitor/package.json',
  ];
  for (const rel of jsonPaths) {
    const full = join(REPO_ROOT, rel);
    if (!existsSync(full)) {
      fail(`Missing required JSON manifest: ${rel}`);
      continue;
    }
    try {
      JSON.parse(readFileSync(full, 'utf-8'));
      pass();
    } catch (err) {
      fail(`${rel}: invalid JSON (${err.message})`);
    }
  }
}

function validatePluginRulesAndAgents() {
  const rulesRel = 'plugins/harness-orchestrator/rules/AGENTS.md';
  const rulesPath = join(REPO_ROOT, rulesRel);
  if (!existsSync(rulesPath)) {
    fail(`Missing plugin rules file: ${rulesRel}`);
  } else {
    const raw = readFileSync(rulesPath, 'utf-8');
    if (!raw.trim()) {
      fail(`${rulesRel}: file is empty`);
    } else if (/^---\r?\n/.test(raw)) {
      fail(`${rulesRel}: plugin rules/AGENTS.md must NOT start with YAML frontmatter`);
    } else {
      pass();
    }
  }

  const agentsDir = join(REPO_ROOT, 'plugins/harness-orchestrator/agents');
  if (!existsSync(agentsDir)) {
    fail('Missing agents directory: plugins/harness-orchestrator/agents');
    return;
  }
  const agentFiles = readdirSync(agentsDir).filter((f) => f.endsWith('.md'));
  if (agentFiles.length === 0) {
    fail('No subagent definitions found under plugins/harness-orchestrator/agents');
    return;
  }
  for (const file of agentFiles) {
    const full = join(agentsDir, file);
    const rel = relative(REPO_ROOT, full);
    const raw = readFileSync(full, 'utf-8');
    const fm = parseFrontmatter(raw);
    if (!fm) {
      fail(`${rel}: missing YAML frontmatter`);
      continue;
    }
    const requiredChecks = [
      [Boolean(extractFrontmatterField(fm, 'name')), 'name'],
      [Boolean(extractFrontmatterField(fm, 'description')), 'description'],
      [/^subagent:\s*true\b/m.test(fm), 'subagent: true'],
      [/^mainAgent:\s*false\b/m.test(fm), 'mainAgent: false'],
      [/^tools:\s*\[.+\]/m.test(fm), 'tools: [...]'],
    ];
    for (const [ok, label] of requiredChecks) {
      if (!ok) {
        fail(`${rel}: missing required frontmatter field (${label})`);
      } else {
        pass();
      }
    }
  }
}

function validateJsSyntax(allFiles) {
  const jsFiles = allFiles.filter((f) => ['.js', '.mjs'].includes(extname(f)));
  for (const file of jsFiles) {
    const rel = relative(REPO_ROOT, file);
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      pass();
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : err.message;
      fail(`${rel}: syntax error (${stderr})`);
    }
  }
}

function validateMonitorUi() {
  const uiBase = 'plugins/harness-orchestrator/sidecars/agent_monitor';
  const cssPath = join(REPO_ROOT, uiBase, 'styles.css');
  const htmlPath = join(REPO_ROOT, uiBase, 'index.html');
  const jsPath = join(REPO_ROOT, uiBase, 'app.js');

  if (!existsSync(cssPath) || !existsSync(htmlPath) || !existsSync(jsPath)) {
    fail('Missing one or more Agent Monitor UI files (index.html, styles.css, app.js)');
    return;
  }

  const css = readFileSync(cssPath, 'utf-8');
  const reservedMatch = css.match(/(?:^|[;{])\s*--(muted|border|background|foreground|card|primary)\s*:/gm);
  if (reservedMatch && reservedMatch.length > 0) {
    fail(`${uiBase}/styles.css redefines reserved host CSS variables: ${reservedMatch.join(', ')}`);
  } else {
    pass();
  }

  const html = readFileSync(htmlPath, 'utf-8');
  const js = readFileSync(jsPath, 'utf-8');
  const ids = new Set();
  for (const m of js.matchAll(/\$\('([^']+)'\)/g)) {
    ids.add(m[1]);
  }
  for (const id of ids) {
    if (!html.includes(`id="${id}"`)) {
      fail(`${uiBase}/app.js references missing DOM id "${id}" in index.html`);
    } else {
      pass();
    }
  }
}

function validateSecurity(allFiles) {
  const forbiddenNames = /^(telemetry_state\.json|\.env(\..+)?|config\.json|transcript.*\.jsonl)$/i;
  const secretPatterns = [
    {
      re: /\b[A-Za-z0-9._%+-]+@(gmail|hotmail|outlook|live|yahoo|icloud|proton|protonmail)\.[a-z]{2,}\b/i,
      label: 'personal email address',
    },
    { re: /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/i, label: 'hardcoded Windows user path' },
    { re: /\/Users\/[A-Za-z0-9._-]+/, label: 'hardcoded macOS user path' },
    { re: /\/home\/[A-Za-z0-9._-]+/, label: 'hardcoded Linux user path' },
    { re: /\bgho_[A-Za-z0-9_]{10,}\b/, label: 'GitHub OAuth token' },
    { re: /\bghp_[A-Za-z0-9_]{10,}\b/, label: 'GitHub PAT' },
    { re: /\bgithub_pat_[A-Za-z0-9_]{10,}\b/, label: 'GitHub fine-grained PAT' },
    { re: /\bsk-[A-Za-z0-9]{16,}\b/, label: 'API secret key' },
    { re: /\bAIza[0-9A-Za-z_-]{20,}\b/, label: 'Google API key' },
    { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS access key' },
    {
      re: new RegExp('-----BEGIN ' + '(?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
      label: 'PEM private key',
    },
  ];

  try {
    const osUser = String(userInfo().username || '').trim();
    if (osUser.length >= 3) {
      secretPatterns.unshift({
        re: new RegExp(`\\b${escapeRegex(osUser)}\\b`, 'i'),
        label: 'OS username',
      });
    }
  } catch {
    // Ignore if OS username cannot be resolved
  }

  for (const file of allFiles) {
    const rel = relative(REPO_ROOT, file);
    const base = rel.split(/[\\/]/).pop() || '';
    if (forbiddenNames.test(base)) {
      fail(`Forbidden runtime/secret file present in repository: ${rel}`);
    } else {
      pass();
    }

    const raw = readFileSync(file, 'utf-8');
    for (const { re, label } of secretPatterns) {
      if (re.test(raw)) {
        fail(`${rel}: detected ${label} (${re})`);
      } else {
        pass();
      }
    }
  }
}

function checkGitIdentityWarning() {
  try {
    const remoteUrl = execFileSync('git', ['-C', REPO_ROOT, 'remote', 'get-url', 'origin'], {
      encoding: 'utf-8',
      stdio: 'pipe',
    }).trim();
    if (!/github\.com/i.test(remoteUrl)) return;
    const gitEmail = execFileSync('git', ['-C', REPO_ROOT, 'config', 'user.email'], {
      encoding: 'utf-8',
      stdio: 'pipe',
    }).trim();
    if (/@(gmail|hotmail|outlook|live|yahoo|icloud|proton|protonmail)\.[a-z]{2,}$/i.test(gitEmail)) {
      warnings.push(
        `git config user.email (${gitEmail}) uses a personal email provider; consider @users.noreply.github.com for public repos.`
      );
    }
  } catch {
    // Ignore if git remote/email is not configured
  }
}

const allFiles = walkFiles(REPO_ROOT);
validateSkillDirs('skills');
validateSkillDirs('plugins/harness-orchestrator/skills');
validateJsonFiles();
validatePluginRulesAndAgents();
validateJsSyntax(allFiles);
validateMonitorUi();
validateSecurity(allFiles);
checkGitIdentityWarning();

if (errors.length > 0) {
  console.error(`[FAIL] big-harness validation failed (${errors.length} issue(s) across ${checks} checks):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

for (const w of warnings) {
  console.warn(`[WARN] ${w}`);
}

console.log(`[OK] big-harness validation passed (${checks} checks, 0 errors).`);
