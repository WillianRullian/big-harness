import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FORBIDDEN_FILE_RE = /(^|[\\/])(\.env(\..+)?|telemetry_state\.json|config\.json|transcript.*\.jsonl|id_rsa|.*\.(pem|key|dump))$/i;
const DEBUG_LEFTOVER_RE = /\b(console\.log\s*\(|debugger\s*;)/;
const NON_CODE_DOC_OR_TEST_RE = /(\.(md|txt)$)|((^|[\\/])(tests?|__tests__|scripts[\\/]audit-diff\.mjs)([\\/]|$))/i;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSecretPatterns(skipOsUser = false) {
  const patterns = [
    { re: new RegExp('\\b' + 'gho' + '_[A-Za-z0-9_]{10,}\\b'), label: 'GitHub OAuth token' },
    { re: new RegExp('\\b' + 'ghp' + '_[A-Za-z0-9_]{10,}\\b'), label: 'GitHub PAT' },
    { re: new RegExp('\\b' + 'github_pat' + '_[A-Za-z0-9_]{10,}\\b'), label: 'GitHub fine-grained PAT' },
    { re: new RegExp('\\b' + 'sk' + '-[A-Za-z0-9]{16,}\\b'), label: 'API secret key' },
    { re: new RegExp('\\b' + 'AIza' + '[0-9A-Za-z_-]{20,}\\b'), label: 'Google API key' },
    { re: new RegExp('\\b' + 'AKIA' + '[0-9A-Z]{16}\\b'), label: 'AWS access key' },
    { re: new RegExp('-----BEGIN ' + '(?:RSA |EC |OPENSSH )?PRIVATE KEY-----'), label: 'PEM private key' },
    { re: new RegExp('[A-Za-z]:\\\\' + 'Users\\\\[A-Za-z0-9._-]+', 'i'), label: 'hardcoded Windows user path' },
    { re: new RegExp('/' + 'Users/[A-Za-z0-9._-]+'), label: 'hardcoded macOS user path' },
    { re: new RegExp('/' + 'home/[A-Za-z0-9._-]+'), label: 'hardcoded Linux user path' },
    {
      re: new RegExp('\\b[A-Za-z0-9._%+-]+@' + '(gmail|hotmail|outlook|live|yahoo|icloud|proton|protonmail)\\.[a-z]{2,}\\b', 'i'),
      label: 'personal email address',
    },
  ];

  if (!skipOsUser) {
    try {
      const osUser = String(userInfo().username || '').trim();
      if (osUser.length >= 3) {
        patterns.unshift({
          re: new RegExp(`\\b${escapeRegex(osUser)}\\b`, 'i'),
          label: 'OS username',
        });
      }
    } catch {
      // Ignore if OS username cannot be resolved
    }
  }

  return patterns;
}

export function auditDiffText(diffText, options = {}) {
  const maxFiles = Number(options.maxFiles) || 20;
  const maxLines = Number(options.maxLines) || 800;
  const strict = Boolean(options.strict);
  const patterns = buildSecretPatterns(Boolean(options.skipOsUser));

  const blockers = [];
  const warnings = [];
  const files = new Set();
  let addedLinesCount = 0;
  let currentFile = '';

  for (const line of String(diffText || '').split(/\r?\n/)) {
    const fileMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (fileMatch) {
      currentFile = fileMatch[2];
      files.add(currentFile);
      if (FORBIDDEN_FILE_RE.test(currentFile) || FORBIDDEN_FILE_RE.test(basename(currentFile))) {
        blockers.push({ file: currentFile, rule: 'forbidden-file', detail: `Forbidden or runtime file in diff: ${currentFile}` });
      }
      continue;
    }

    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    if (!line.startsWith('+')) continue;

    addedLinesCount += 1;
    const added = line.slice(1);

    for (const { re, label } of patterns) {
      if (re.test(added)) {
        blockers.push({ file: currentFile || '(diff)', rule: 'secret-or-pii', detail: `Detected ${label} in added line` });
      }
    }

    if (currentFile && !NON_CODE_DOC_OR_TEST_RE.test(currentFile) && DEBUG_LEFTOVER_RE.test(added)) {
      warnings.push({ file: currentFile, rule: 'debug-leftover', detail: `Debug statement added in ${currentFile}` });
    }
  }

  if (files.size > maxFiles) {
    warnings.push({ file: '(diff)', rule: 'diff-files-size', detail: `Diff touches ${files.size} files (> ${maxFiles}); consider splitting into atomic commits` });
  }
  if (addedLinesCount > maxLines) {
    warnings.push({ file: '(diff)', rule: 'diff-lines-size', detail: `Diff adds ${addedLinesCount} lines (> ${maxLines}); consider splitting PR` });
  }

  const ok = blockers.length === 0 && (!strict || warnings.length === 0);
  return {
    filesCount: files.size,
    addedLinesCount,
    blockers,
    warnings,
    ok,
  };
}

export function auditGitRepo(repoPath = process.cwd(), options = {}) {
  const args = ['-C', resolve(repoPath), 'diff', '--unified=0'];
  if (options.staged !== false) args.push('--cached');
  const diffText = execFileSync('git', args, { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 });
  return auditDiffText(diffText, options);
}

function parseCliArgs(argv) {
  const opts = { repo: process.cwd(), staged: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--unstaged') opts.staged = false;
    else if (arg === '--staged') opts.staged = true;
    else if (arg === '--skip-os-user') opts.skipOsUser = true;
    else if (arg === '--repo' && argv[i + 1]) opts.repo = argv[++i];
    else if (arg === '--max-files' && argv[i + 1]) opts.maxFiles = Number(argv[++i]);
    else if (arg === '--max-lines' && argv[i + 1]) opts.maxLines = Number(argv[++i]);
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = auditGitRepo(opts.repo, opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }
  console.log(`[audit-diff] files=${report.filesCount} addedLines=${report.addedLinesCount} blockers=${report.blockers.length} warnings=${report.warnings.length}`);
  for (const w of report.warnings) console.warn(`[WARN] ${w.file}: ${w.detail}`);
  for (const b of report.blockers) console.error(`[BLOCKER] ${b.file}: ${b.detail}`);
  process.exit(report.ok ? 0 : 1);
}
