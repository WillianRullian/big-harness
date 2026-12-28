import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const VAULT_SUBDIRS = ['sessions', 'projects', 'lessons', 'reports', 'templates', 'assets', '.obsidian'];

const VAULT_GITIGNORE = `# Obsidian local UI state & cache
.obsidian/workspace.json
.obsidian/workspace-mobile.json
.obsidian/cache
.trash/

# OS / editor artifacts
.DS_Store
Thumbs.db
*.tmp
*.bak

# Never allow secrets, credentials, or raw transcripts in vault
.env
.env.*
*.env
*.pem
*.key
*.p12
*.pfx
*secret*
*credential*
*token*.json
transcript*.jsonl
telemetry_state/
`;

const VAULT_GITATTRIBUTES = `* text=auto eol=lf\n`;

const VAULT_FORBIDDEN_FILE_RE = /(^|[\\/])([^\\/]*\.env(\..+)?|telemetry_state(\.json|[\\/].*)?|transcript.*\.jsonl|id_rsa|id_ed25519|id_ecdsa|id_dsa|workspace(-mobile)?\.json|.*secret.*|.*credential.*|.*token.*\.json|.*\.(pem|key|p12|pfx|kdbx|ppk|jks|dump))$/i;
const PUBLIC_HARNESS_REMOTE_RE = /[/:]big-harness$/i;
const VALID_REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CONFLICT_MARKER_RE = /^(<{7}|={7}|>{7})( |$)/m;
const CONFLICT_SCAN_EXTS = new Set(['.md', '.json', '.canvas', '.txt']);
const SYNC_LOCK_STALE_MS = 5 * 60 * 1000;

const ALLOWED_TASK_TYPES = new Set(['code', 'docs', 'creative-media', 'research', 'refactor']);
const ALLOWED_OUTCOMES = new Set(['completed', 'partial', 'blocked', 'abandoned']);

export function resolveMemoryVaultDir(options = {}) {
  if (options.memoryDir) return resolve(options.memoryDir);
  if (process.env.HARNESS_MEMORY_DIR) return resolve(process.env.HARNESS_MEMORY_DIR);
  const baseAppData = options.appDataDir
    ? resolve(options.appDataDir)
    : join(homedir(), '.gemini', 'antigravity');
  return join(baseAppData, 'scratch', 'harness_memory');
}

function writeIfMissing(filePath, content) {
  if (existsSync(filePath)) return false;
  writeFileSync(filePath, content, 'utf-8');
  return true;
}

function slugify(value, fallback = 'geral') {
  const clean = String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

function formatDateYmd(dateInput) {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput ? new Date(dateInput) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n) => String(n).padStart(2, '0');
  return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`;
}

function formatYamlArray(items) {
  const list = Array.isArray(items)
    ? items.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  if (list.length === 0) return '[]';
  return `[${list.map((x) => JSON.stringify(x)).join(', ')}]`;
}

function buildHomeMarkdown() {
  return `---
type: home
tags: [harness-memory, moc]
---

# Memória do Big-Harness (Cofre Obsidian Gratuito)

Cofre local 100% em arquivos Markdown — **zero plugins pagos e zero MCP externo**.

## Estrutura
- \`sessions/\` — Notas por sessão/chat com o *porquê* das decisões e escolhas intencionais.
- \`projects/\` — Contexto vivo por projeto (evita reexplicar decisões em novos chats).
- \`lessons/\` — Lições aprendidas e ajustes de longo prazo no harness.
- \`reports/\` — Cópias em Markdown dos relatórios salvos pelo **Agent Monitor**.
- \`templates/\` — Modelos prontos para usar com o plugin nativo **Templates**.

## Como o Agent Monitor lê estas notas
O \`report_engine.mjs\` cruza o frontmatter YAML das notas em \`sessions/\` pelo \`session_id\` ou \`short_id\`:

### Valores recomendados de \`task_type\`
- \`code\` — Implementação ou correção de código executável
- \`docs\` — Documentação, roteiros, Markdown ou texto
- \`creative-media\` — Vídeo, áudio, imagem, design iterativo
- \`research\` — Pesquisa ampla, mapeamento ou análise
- \`refactor\` — Refatoração estrutural

### Valores de \`intentional_patterns\` (suprimem falsos positivos)
- \`docs-only-no-build\` — Suprime \`UNVERIFIED_EDITS\`
- \`skip-verification-intentional\` — Suprime \`UNVERIFIED_EDITS\`
- \`iterative-refinement\` — Suprime \`RETRY_HOTSPOTS\`
- \`broad-research-reads\` — Suprime \`CONTEXT_POLLUTION\`
- \`long-session-no-compact\` — Suprime \`CONTEXT_BLOAT_NO_COMPACT\`

## Comece por aqui
- [[projects/big-harness]]
- Use a visualização em **Grafo** (\`Ctrl+G\`) para ver a ligação entre sessões, projetos e relatórios.
- **Segurança:** nunca salve senhas, chaves de API, tokens ou dados pessoais neste cofre.
`;
}

function buildSessionTemplate() {
  return `---
type: session-memory
session_id: ""
short_id: ""
date: {{date}}
project: big-harness
task_type: code
outcome: completed
intentional_patterns: []
real_frictions: []
harness_lessons: []
tags: [session-memory]
---

# Sessão — {{title}}

- **Projeto:** [[projects/big-harness]]
- **Data:** {{date}}

## Resumo
- 

## Decisões Arquiteturais
- 

## Atritos Reais (para melhorar o harness)
- 

## Lições Aprendidas
- 
`;
}

function buildProjectTemplate() {
  return `---
type: project-memory
project: {{title}}
tags: [project-memory]
---

# Projeto: {{title}}

## Visão Geral
- 

## Decisões Estáveis
- 

## Sessões Relacionadas
- 
`;
}

function buildLessonTemplate() {
  return `---
type: lesson
date: {{date}}
target_file: ""
tags: [harness-lesson]
---

# Lição — {{title}}

## Contexto
- 

## Evidência
- 

## Ação Aplicada no Harness
- 
`;
}

function buildBigHarnessProjectNote() {
  return `---
type: project-memory
project: big-harness
tags: [project-memory, harness]
---

# Projeto: big-harness

## Arquitetura
- Harness pessoal **Orchestrator-First** com skills progressivas, subagentes especialistas, hooks de telemetria e painel **Agent Monitor**.
- Memória semântica local neste cofre Obsidian (100% gratuito, offline, zero MCP externo).

## Políticas Fixas
- Responder ao usuário em **Português**; manter arquivos internos do harness e código em **Inglês técnico**.
- **Zero MCP externo de terceiros** — preferir utilitários locais em Node.js puro.
- Nunca gravar credenciais, caminhos pessoais ou dados sensíveis no repositório nem neste cofre.

## Links
- [[00-Home]]
`;
}

export function initMemoryVault(options = {}) {
  const vaultDir = resolveMemoryVaultDir(options);
  for (const sub of VAULT_SUBDIRS) {
    mkdirSync(join(vaultDir, sub), { recursive: true });
  }

  const created = [];
  const tryWrite = (relPath, content) => {
    const full = join(vaultDir, relPath);
    if (writeIfMissing(full, content)) created.push(relPath);
  };

  // Free-plan native Obsidian configuration (Sync and Publish explicitly disabled)
  tryWrite(
    join('.obsidian', 'app.json'),
    JSON.stringify(
      {
        strictLineBreaks: false,
        showFrontmatter: true,
        newFileLocation: 'folder',
        newFileFolderPath: 'sessions',
        attachmentFolderPath: 'assets',
        alwaysUpdateLinks: true,
      },
      null,
      2
    )
  );

  tryWrite(
    join('.obsidian', 'core-plugins.json'),
    JSON.stringify(
      {
        'file-explorer': true,
        'global-search': true,
        switcher: true,
        graph: true,
        backlink: true,
        'outgoing-link': true,
        'tag-pane': true,
        'page-preview': true,
        templates: true,
        'note-composer': true,
        'command-palette': true,
        outline: true,
        properties: true,
        bookmarks: true,
        sync: false,
        publish: false,
      },
      null,
      2
    )
  );

  tryWrite(
    join('.obsidian', 'templates.json'),
    JSON.stringify(
      {
        folder: 'templates',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: 'HH:mm',
      },
      null,
      2
    )
  );

  tryWrite(
    join('.obsidian', 'graph.json'),
    JSON.stringify(
      {
        'collapse-filter': false,
        search: '',
        showTags: true,
        showAttachments: false,
        hideUnresolved: false,
        showOrphans: true,
        colorGroups: [
          { query: 'path:sessions', color: { a: 1, rgb: 3655640 } },
          { query: 'path:projects', color: { a: 1, rgb: 1413181 } },
          { query: 'path:lessons', color: { a: 1, rgb: 11817737 } },
          { query: 'path:reports', color: { a: 1, rgb: 8149240 } },
        ],
      },
      null,
      2
    )
  );

  tryWrite('00-Home.md', buildHomeMarkdown());
  tryWrite(join('templates', 'session-note.md'), buildSessionTemplate());
  tryWrite(join('templates', 'project-note.md'), buildProjectTemplate());
  tryWrite(join('templates', 'lesson-note.md'), buildLessonTemplate());
  tryWrite(join('projects', 'big-harness.md'), buildBigHarnessProjectNote());
  tryWrite(join('sessions', 'README.md'), '# Sessões\n\nNotas de memória por chat (`YYYY-MM-DD-<shortId>.md`).\n');
  tryWrite(join('lessons', 'README.md'), '# Lições\n\nAprendizados consolidados para evoluir skills e regras do harness.\n');
  tryWrite(join('reports', 'README.md'), '# Relatórios\n\nEspelhos automáticos dos relatórios exportados pelo Agent Monitor.\n');

  return {
    ok: true,
    vaultDir,
    createdCount: created.length,
    created,
  };
}

export function saveSessionNote(params = {}, options = {}) {
  const { vaultDir } = initMemoryVault(options);
  const dateStr = formatDateYmd(params.date);
  const rawSessionId = String(params.sessionId || params.session_id || '').trim();
  const shortId = (rawSessionId ? rawSessionId.slice(0, 8) : slugify(params.shortId || params.title || 'session')).replace(/[^a-zA-Z0-9_-]/g, '');
  const projectSlug = slugify(params.project || 'geral');
  const taskType = ALLOWED_TASK_TYPES.has(params.taskType) ? params.taskType : 'code';
  const outcome = ALLOWED_OUTCOMES.has(params.outcome) ? params.outcome : 'completed';

  const toList = (val) => {
    if (Array.isArray(val)) return val.map((x) => String(x || '').trim()).filter(Boolean);
    if (typeof val === 'string' && val.trim()) {
      return val.split(',').map((x) => x.trim()).filter(Boolean);
    }
    return [];
  };

  const intentionalPatterns = toList(params.intentionalPatterns);
  const realFrictions = toList(params.realFrictions);
  const harnessLessons = toList(params.harnessLessons);
  const skillsUsed = toList(params.skillsUsed);
  const decisions = toList(params.decisions);
  const summary = String(params.summary || 'Sessão registrada via CLI `session-memory`.').trim();

  const stem = `${dateStr}-${projectSlug}-${shortId}`;
  const filename = `${stem}.md`;
  const notePath = join(vaultDir, 'sessions', filename);
  const projectPath = join(vaultDir, 'projects', `${projectSlug}.md`);

  const tags = ['session-memory', `task/${taskType}`, `project/${projectSlug}`];
  const lines = [
    '---',
    'type: session-memory',
    `session_id: ${JSON.stringify(rawSessionId || shortId)}`,
    `short_id: ${JSON.stringify(shortId)}`,
    `aliases: [${JSON.stringify(`${projectSlug} (${shortId})`)}]`,
    `date: ${dateStr}`,
    `project: ${JSON.stringify(projectSlug)}`,
    `task_type: ${taskType}`,
    `outcome: ${outcome}`,
    `intentional_patterns: ${formatYamlArray(intentionalPatterns)}`,
    `real_frictions: ${formatYamlArray(realFrictions)}`,
    `harness_lessons: ${formatYamlArray(harnessLessons)}`,
    `tags: ${formatYamlArray(tags)}`,
    '---',
    '',
    `# Sessão ${projectSlug} (\`${shortId}\`)`,
    '',
    `- **Projeto:** [[projects/${projectSlug}]]`,
    `- **Data:** ${dateStr} | **Tipo:** \`${taskType}\` | **Resultado:** \`${outcome}\``,
    skillsUsed.length ? `- **Skills usadas:** ${skillsUsed.map((s) => `\`${s}\``).join(', ')}` : '- **Skills usadas:** —',
    '',
    '## Resumo',
    summary,
    '',
    '## Decisões',
    ...(decisions.length ? decisions.map((d) => `- ${d}`) : ['- —']),
    '',
    '## Padrões Intencionais',
    ...(intentionalPatterns.length ? intentionalPatterns.map((p) => `- \`${p}\``) : ['- Nenhum declarado']),
    '',
    '## Atritos Reais',
    ...(realFrictions.length ? realFrictions.map((f) => `- ${f}`) : ['- Nenhum registrado']),
    '',
    '## Lições para o Harness',
    ...(harnessLessons.length ? harnessLessons.map((l) => `- ${l}`) : ['- Nenhuma registrada']),
    '',
  ];

  writeFileSync(notePath, lines.join('\n'), 'utf-8');

  if (!existsSync(projectPath)) {
    const projLines = [
      '---',
      'type: project-memory',
      `project: ${JSON.stringify(projectSlug)}`,
      `tags: ${formatYamlArray(['project-memory', `project/${projectSlug}`])}`,
      '---',
      '',
      `# Projeto: ${projectSlug}`,
      '',
      '## Sessões Relacionadas',
      `- [[sessions/${stem}]]`,
      '',
    ];
    writeFileSync(projectPath, projLines.join('\n'), 'utf-8');
  } else {
    const existingProj = readFileSync(projectPath, 'utf-8');
    const linkToken = `[[sessions/${stem}]]`;
    if (!existingProj.includes(linkToken)) {
      writeFileSync(projectPath, `${existingProj.trimEnd()}\n- ${linkToken}\n`, 'utf-8');
    }
  }

  return {
    ok: true,
    vaultDir,
    filename,
    notePath,
    projectPath,
  };
}

function listDirMarkdown(dir) {
  try {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
      .map((f) => {
        const full = join(dir, f);
        let mtimeMs = 0;
        try {
          mtimeMs = statSync(full).mtimeMs;
        } catch {
          mtimeMs = 0;
        }
        return { name: f, path: full, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  } catch {
    return [];
  }
}

export function listMemoryNotes(options = {}) {
  const vaultDir = resolveMemoryVaultDir(options);
  return {
    vaultDir,
    exists: existsSync(vaultDir),
    sessions: listDirMarkdown(join(vaultDir, 'sessions')),
    projects: listDirMarkdown(join(vaultDir, 'projects')),
    lessons: listDirMarkdown(join(vaultDir, 'lessons')),
    reports: listDirMarkdown(join(vaultDir, 'reports')),
  };
}

export function searchMemoryNotes(query, options = {}) {
  const vaultDir = resolveMemoryVaultDir(options);
  const needle = String(query || '').trim().toLowerCase();
  if (!needle || !existsSync(vaultDir)) return [];

  const matches = [];
  for (const folder of ['sessions', 'projects', 'lessons', 'reports']) {
    for (const item of listDirMarkdown(join(vaultDir, folder))) {
      let content = '';
      try {
        content = readFileSync(item.path, 'utf-8');
      } catch {
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          matches.push({
            file: relative(vaultDir, item.path).replace(/\\/g, '/'),
            line: i + 1,
            snippet: lines[i].trim().slice(0, 140),
          });
          if (matches.length >= 30) return matches;
        }
      }
    }
  }
  return matches;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeRemoteUrl(url) {
  return String(url || '')
    .trim()
    .split(/[?#]/)[0]
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
}

function redactText(text) {
  return String(text || '')
    .replace(/https?:\/\/[^@\s]+@/gi, 'https://[REDACTED]@')
    .trim();
}

function isValidBranchName(branch) {
  if (!branch || branch.startsWith('-') || branch.endsWith('/') || branch.endsWith('.lock')) return false;
  if (branch.includes('..') || branch.includes('@{')) return false;
  return !/[\s~^:?*[\\\x00-\x1f\x7f]/.test(branch);
}

function buildVaultSecretPatterns(skipOsUser = false) {
  const patterns = [
    { re: new RegExp('\\b' + 'gho' + '_[A-Za-z0-9_]{10,}\\b'), label: 'GitHub OAuth token' },
    { re: new RegExp('\\b' + 'ghp' + '_[A-Za-z0-9_]{10,}\\b'), label: 'GitHub PAT' },
    { re: new RegExp('\\b' + 'github_pat' + '_[A-Za-z0-9_]{10,}\\b'), label: 'GitHub fine-grained PAT' },
    { re: new RegExp('\\b' + 'sk' + '-[A-Za-z0-9_-]{16,}\\b'), label: 'API secret key' },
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
          re: new RegExp(`(?<![A-Za-z0-9])${escapeRegex(osUser)}(?![A-Za-z0-9])`, 'i'),
          label: 'OS username',
        });
      }
    } catch {
      // Ignore if OS username cannot be resolved
    }
  }
  return patterns;
}

function runGit(vaultDir, args, options = {}) {
  const netPrefix = options.network && process.platform === 'win32'
    ? ['-c', 'http.sslBackend=openssl']
    : [];
  return execFileSync('git', ['-C', vaultDir, ...netPrefix, ...args], {
    encoding: 'utf-8',
    maxBuffer: 20 * 1024 * 1024,
    timeout: options.network ? 60_000 : 30_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

function findConflictMarkers(vaultDir) {
  const hits = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === '.trash') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf('.');
        const ext = dot >= 0 ? entry.name.slice(dot).toLowerCase() : '';
        if (!CONFLICT_SCAN_EXTS.has(ext)) continue;
        try {
          const text = readFileSync(full, 'utf-8');
          if (CONFLICT_MARKER_RE.test(text)) {
            hits.push(relative(vaultDir, full).replace(/\\/g, '/'));
          }
        } catch {
          // Ignore unreadable files
        }
      }
    }
  };
  walk(vaultDir);
  return hits;
}

function auditDiffPayload(diffText, names, skipOsUser = false) {
  const patterns = buildVaultSecretPatterns(skipOsUser);
  const blockers = [];
  const warnings = [];
  const files = new Set(names);

  for (const name of names) {
    if (VAULT_FORBIDDEN_FILE_RE.test(name) || VAULT_FORBIDDEN_FILE_RE.test(basename(name))) {
      blockers.push({ file: name, rule: 'forbidden-file', detail: `Forbidden file in vault diff: ${name}` });
    }
  }

  let addedLinesCount = 0;
  let currentFile = '';
  for (const line of String(diffText || '').split(/\r?\n/)) {
    const fileMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (fileMatch) {
      currentFile = fileMatch[2];
      files.add(currentFile);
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
  }

  return { ok: blockers.length === 0, filesCount: files.size, addedLinesCount, blockers, warnings };
}

export function auditVaultStagedDiff(vaultDir, options = {}) {
  const absVault = resolve(vaultDir);
  const namesRaw = runGit(absVault, ['-c', 'core.quotepath=false', 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--name-only', '-z']);
  const names = namesRaw.split('\0').filter(Boolean);
  const diffText = runGit(absVault, ['-c', 'core.quotepath=false', 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--unified=0']);
  return auditDiffPayload(diffText, names, Boolean(options.skipOsUser));
}

function auditVaultRangeDiff(vaultDir, rangeSpec, options = {}) {
  const absVault = resolve(vaultDir);
  const namesRaw = runGit(absVault, ['-c', 'core.quotepath=false', 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', rangeSpec]);
  const names = namesRaw.split('\0').filter(Boolean);
  const diffText = runGit(absVault, ['-c', 'core.quotepath=false', 'diff', '--no-ext-diff', '--no-textconv', '--unified=0', rangeSpec]);
  return auditDiffPayload(diffText, names, Boolean(options.skipOsUser));
}

function canonicalizeForContainment(targetPath) {
  const abs = resolve(targetPath);
  if (existsSync(abs)) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }
  const parent = dirname(abs);
  if (parent === abs) return abs;
  return join(canonicalizeForContainment(parent), basename(abs));
}

function isPathInside(parentDir, targetPath) {
  const canonParent = canonicalizeForContainment(parentDir);
  const canonTarget = canonicalizeForContainment(targetPath);
  const rel = relative(canonParent, canonTarget);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function appendSyncLog(logFile, vaultDir, entry) {
  if (!logFile) return;
  try {
    const absLog = resolve(logFile);
    if (isPathInside(vaultDir, absLog)) return;
    if (existsSync(absLog) && lstatSync(absLog).isSymbolicLink()) return;
    mkdirSync(dirname(absLog), { recursive: true });
    const absVault = resolve(vaultDir);
    const safeEntry = {
      at: new Date().toISOString(),
      ok: Boolean(entry.ok),
      dryRun: Boolean(entry.dryRun),
      stage: String(entry.stage || 'complete'),
      committed: Boolean(entry.committed),
      commitHash: String(entry.commitHash || ''),
      pulled: Boolean(entry.pulled),
      pushed: Boolean(entry.pushed),
      stagedCount: Array.isArray(entry.stagedFiles) ? entry.stagedFiles.length : 0,
      blockers: Array.isArray(entry.blockers)
        ? entry.blockers.slice(0, 10).map((b) => {
            const rawFile = String(b.file || '');
            const safeFile = rawFile === absVault ? '(vault)' : redactText(rawFile).slice(0, 120);
            return { rule: String(b.rule || 'unknown'), file: safeFile };
          })
        : [],
    };
    appendFileSync(absLog, `${JSON.stringify(safeEntry)}\n`, 'utf-8');
  } catch {
    // Never fail sync due to log write errors
  }
}

function acquireSyncLock(vaultDir) {
  const lockPath = join(vaultDir, '.git', 'harness-sync.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf-8');
      closeSync(fd);
      return { acquired: true, lockPath };
    } catch (err) {
      if (err?.code !== 'EEXIST') return { acquired: false, lockPath, reason: 'lock_error' };
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > SYNC_LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      return { acquired: false, lockPath, reason: 'locked' };
    }
  }
  return { acquired: false, lockPath, reason: 'locked' };
}

function releaseSyncLock(lock) {
  if (!lock?.acquired || !lock.lockPath) return;
  try {
    unlinkSync(lock.lockPath);
  } catch {
    // Ignore cleanup errors
  }
}

function getVaultCounts(vaultDir) {
  const listed = listMemoryNotes({ memoryDir: vaultDir });
  return {
    sessions: listed.sessions.length,
    projects: listed.projects.length,
    lessons: listed.lessons.length,
    reports: listed.reports.length,
  };
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const text = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, text, 'utf-8');
    renameSync(tmp, filePath);
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // Ignore temp cleanup errors
    }
    throw new Error('atomic_write_failed');
  }
}

function countLocalAhead(vaultDir, remote, branch) {
  try {
    const out = runGit(vaultDir, ['rev-list', '--count', `${remote}/${branch}..HEAD`]).trim();
    const n = Number(out);
    return Number.isFinite(n) && n >= 0 ? n : 1;
  } catch {
    return 1;
  }
}

export function triggerBackgroundMemorySync(options = {}) {
  if (
    process.env.HARNESS_DISABLE_AUTO_MEMORY === '1'
    || process.env.HARNESS_DISABLE_AUTO_MEMORY_SYNC === '1'
  ) {
    return { triggered: false, reason: 'disabled' };
  }

  const vaultDir = resolveMemoryVaultDir(options);
  if (!existsSync(join(vaultDir, '.git'))) {
    return { triggered: false, reason: 'not_git_repo', vaultDir };
  }

  const stateDir = options.stateDir
    ? resolve(options.stateDir)
    : (process.env.HARNESS_TELEMETRY_DIR
      ? resolve(process.env.HARNESS_TELEMETRY_DIR)
      : join(homedir(), '.gemini', 'antigravity', 'scratch', 'telemetry_state'));
  const stateFile = join(stateDir, 'memory-sync-state.json');
  const logFile = options.logFile ? resolve(options.logFile) : join(stateDir, 'memory-sync.log');

  const rawCooldown = String(process.env.HARNESS_MEMORY_SYNC_COOLDOWN_MS ?? '').trim();
  const envCooldown = rawCooldown !== '' ? Number(rawCooldown) : NaN;
  const baseCooldown = Number.isFinite(options.cooldownMs) && options.cooldownMs >= 0
    ? options.cooldownMs
    : (Number.isFinite(envCooldown) && envCooldown >= 0 ? envCooldown : 15 * 60 * 1000);
  const effectiveCooldown = options.forceShortCooldown
    ? Math.min(baseCooldown, 60 * 1000)
    : baseCooldown;

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  let lastTriggeredAt = 0;
  try {
    if (existsSync(stateFile)) {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf-8'));
      lastTriggeredAt = Number(parsed?.lastTriggeredAt) || 0;
    }
  } catch {
    lastTriggeredAt = 0;
  }

  if (lastTriggeredAt > 0 && nowMs - lastTriggeredAt < effectiveCooldown) {
    return {
      triggered: false,
      reason: 'cooldown',
      vaultDir,
      stateFile,
      nextEligibleInMs: effectiveCooldown - (nowMs - lastTriggeredAt),
    };
  }

  try {
    writeJsonAtomic(stateFile, { lastTriggeredAt: nowMs, vaultDir });
  } catch {
    return { triggered: false, reason: 'state_write_failed', vaultDir, stateFile };
  }

  const scriptPath = fileURLToPath(import.meta.url);
  const dryRun = Boolean(options.dryRun || process.env.HARNESS_MEMORY_SYNC_DRY_RUN === '1');
  const skipOsUser = Boolean(options.skipOsUser || process.env.HARNESS_MEMORY_SYNC_SKIP_OS_USER === '1');
  const args = [scriptPath, 'sync', '--vault', vaultDir, '--log-file', logFile];
  if (dryRun) args.push('--dry-run');
  if (skipOsUser) args.push('--skip-os-user');

  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();

  return { triggered: true, vaultDir, logFile, stateFile };
}

export function syncMemoryVault(options = {}) {
  const vaultDir = resolveMemoryVaultDir(options);
  const remote = String(options.remote || 'origin').trim() || 'origin';
  const dryRun = Boolean(options.dryRun);
  const noPush = Boolean(options.noPush);
  const pullOnly = Boolean(options.pullOnly);
  const skipOsUser = Boolean(options.skipOsUser);
  const logFile = options.logFile ? String(options.logFile).trim() : '';
  let lock = null;
  const finalize = (res) => {
    releaseSyncLock(lock);
    lock = null;
    if (logFile) appendSyncLog(logFile, vaultDir, res);
    return res;
  };

  // Gate 1: Git repository, safe remote/branch names & private push-URL guard
  if (!existsSync(join(vaultDir, '.git'))) {
    return finalize({
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: vaultDir, rule: 'not-git-repo', detail: 'Vault is not a Git repository' }],
      warnings: [],
    });
  }

  if (!VALID_REMOTE_RE.test(remote)) {
    return finalize({
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: '(remote)', rule: 'invalid-remote', detail: 'Invalid Git remote name' }],
      warnings: [],
    });
  }

  lock = acquireSyncLock(vaultDir);
  if (!lock.acquired) {
    return finalize({
      ok: false,
      stage: 'lock',
      vaultDir,
      remote,
      blockers: [{ file: '(lock)', rule: lock.reason || 'locked', detail: 'Another vault sync is currently running' }],
      warnings: [],
    });
  }

  if (existsSync(join(vaultDir, '.git', 'rebase-merge')) || existsSync(join(vaultDir, '.git', 'rebase-apply'))) {
    return finalize({
      ok: false,
      stage: 'rebase-in-progress',
      vaultDir,
      remote,
      blockers: [{ file: '(rebase)', rule: 'rebase-in-progress', detail: 'A Git rebase is already in progress; resolve or abort it first' }],
      warnings: [],
    });
  }

  let candidateUrls = [];
  try {
    const fetchUrl = runGit(vaultDir, ['remote', 'get-url', '--', remote]).trim();
    const pushUrlsRaw = runGit(vaultDir, ['remote', 'get-url', '--push', '--all', '--', remote]).trim();
    candidateUrls = [fetchUrl, ...pushUrlsRaw.split(/\r?\n/)].map((u) => u.trim()).filter(Boolean);
  } catch {
    return finalize({
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: remote, rule: 'missing-remote', detail: `Git remote "${remote}" is not configured` }],
      warnings: [],
    });
  }

  for (const url of candidateUrls) {
    if (PUBLIC_HARNESS_REMOTE_RE.test(normalizeRemoteUrl(url))) {
      return finalize({
        ok: false,
        stage: 'precheck',
        vaultDir,
        remote,
        blockers: [{ file: remote, rule: 'public-harness-guard', detail: `Refusing to sync private memory vault to public big-harness remote: ${redactText(url)}` }],
        warnings: [],
      });
    }
  }

  let branch = String(options.branch || '').trim();
  if (!branch) {
    try {
      const detected = runGit(vaultDir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
      branch = detected && detected !== 'HEAD' ? detected : 'main';
    } catch {
      branch = 'main';
    }
  }
  if (!isValidBranchName(branch)) {
    return finalize({
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: '(branch)', rule: 'invalid-branch', detail: 'Invalid Git branch name' }],
      warnings: [],
    });
  }

  // Gate 2: Hygiene files & workspace untrack
  const warnings = [];
  if (!dryRun) {
    writeIfMissing(join(vaultDir, '.gitignore'), VAULT_GITIGNORE);
    writeIfMissing(join(vaultDir, '.gitattributes'), VAULT_GITATTRIBUTES);
    if (!pullOnly) {
      try {
        runGit(vaultDir, ['rm', '--cached', '--ignore-unmatch', '--quiet', '.obsidian/workspace.json', '.obsidian/workspace-mobile.json']);
      } catch {
        // Ignore if index is empty or files are not tracked
      }
    }
  }

  // Gate 3: Unresolved merge conflict markers
  const conflictFiles = findConflictMarkers(vaultDir);
  if (conflictFiles.length > 0) {
    return finalize({
      ok: false,
      stage: 'conflict-check',
      vaultDir,
      remote,
      branch,
      blockers: conflictFiles.map((file) => ({
        file,
        rule: 'conflict-marker',
        detail: `Unresolved Git conflict markers found in ${file}`,
      })),
      warnings,
    });
  }

  // Gate 4: Stage + anti-secret/PII audit + auto-unstage on blocker
  let stagedFiles = [];
  if (pullOnly) {
    const dirty = runGit(vaultDir, ['status', '--porcelain']).trim();
    if (dirty) {
      return finalize({
        ok: false,
        stage: 'pull-only-dirty',
        vaultDir,
        remote,
        branch,
        blockers: [{ file: '(working-tree)', rule: 'dirty-working-tree', detail: 'Working tree has uncommitted changes; run sync without --pull-only or commit/stash first' }],
        warnings,
      });
    }
  } else {
    runGit(vaultDir, ['add', '-A']);
    const stagedRaw = runGit(vaultDir, ['diff', '--cached', '--name-only']).trim();
    stagedFiles = stagedRaw ? stagedRaw.split(/\r?\n/).filter(Boolean) : [];

    const audit = auditVaultStagedDiff(vaultDir, { skipOsUser });
    warnings.push(...audit.warnings);
    if (!audit.ok) {
      try {
        runGit(vaultDir, ['reset', '--quiet']);
      } catch {
        // Best-effort unstage
      }
      return finalize({
        ok: false,
        stage: 'audit',
        vaultDir,
        remote,
        branch,
        stagedFiles,
        blockers: audit.blockers,
        warnings,
      });
    }

    if (dryRun) {
      try {
        runGit(vaultDir, ['reset', '--quiet']);
      } catch {
        // Best-effort unstage
      }
      return finalize({
        ok: true,
        dryRun: true,
        vaultDir,
        remote,
        branch,
        stagedFiles,
        committed: false,
        commitHash: '',
        pulled: false,
        pushed: false,
        blockers: [],
        warnings,
        counts: getVaultCounts(vaultDir),
      });
    }
  }

  // Gate 5: Commit -> Pull --rebase -> Push (only when ahead or new branch)
  let committed = false;
  let commitHash = '';
  if (!pullOnly && stagedFiles.length > 0) {
    const commitMsg = String(options.message || '').trim()
      || `chore(memory): sync session notes (${formatDateYmd()})`;
    runGit(vaultDir, ['commit', '-m', commitMsg]);
    committed = true;
    try {
      commitHash = runGit(vaultDir, ['rev-parse', '--short', 'HEAD']).trim();
    } catch {
      commitHash = '';
    }
  }

  let remoteHasBranch = false;
  try {
    const lsOut = runGit(vaultDir, ['ls-remote', '--heads', '--', remote, branch], { network: true }).trim();
    remoteHasBranch = lsOut.length > 0;
  } catch (err) {
    return finalize({
      ok: false,
      stage: 'remote-check',
      vaultDir,
      remote,
      branch,
      committed,
      commitHash,
      stagedFiles,
      pulled: false,
      pushed: false,
      blockers: [{ file: remote, rule: 'remote-unreachable', detail: redactText(err.stderr || err.message || err) }],
      warnings,
    });
  }

  let pulled = false;
  if (remoteHasBranch) {
    try {
      runGit(vaultDir, ['pull', '--rebase', '--', remote, branch], { network: true });
      pulled = true;
    } catch (err) {
      return finalize({
        ok: false,
        stage: 'pull-rebase',
        vaultDir,
        remote,
        branch,
        committed,
        commitHash,
        stagedFiles,
        pulled: false,
        pushed: false,
        blockers: [{ file: '(rebase)', rule: 'merge-conflict', detail: redactText(err.stderr || err.message || err) }],
        warnings,
      });
    }
  }

  let pushed = false;
  const aheadCount = remoteHasBranch ? countLocalAhead(vaultDir, remote, branch) : 1;
  if (!noPush && !pullOnly && (committed || !remoteHasBranch || aheadCount > 0)) {
    if (remoteHasBranch && aheadCount > 0) {
      const rangeAudit = auditVaultRangeDiff(vaultDir, `${remote}/${branch}..HEAD`, { skipOsUser });
      warnings.push(...rangeAudit.warnings);
      if (!rangeAudit.ok) {
        return finalize({
          ok: false,
          stage: 'audit-unpushed',
          vaultDir,
          remote,
          branch,
          committed,
          commitHash,
          stagedFiles,
          pulled,
          pushed: false,
          blockers: rangeAudit.blockers,
          warnings,
        });
      }
    }
    try {
      const pushArgs = remoteHasBranch
        ? ['push', '--', remote, branch]
        : ['push', '-u', '--', remote, branch];
      runGit(vaultDir, pushArgs, { network: true });
      pushed = true;
    } catch (err) {
      return finalize({
        ok: false,
        stage: 'push',
        vaultDir,
        remote,
        branch,
        committed,
        commitHash,
        stagedFiles,
        pulled,
        pushed: false,
        blockers: [{ file: remote, rule: 'push-failed', detail: redactText(err.stderr || err.message || err) }],
        warnings,
      });
    }
  }

  return finalize({
    ok: true,
    dryRun: false,
    vaultDir,
    remote,
    branch,
    committed,
    commitHash,
    stagedFiles,
    pulled,
    pushed,
    blockers: [],
    warnings,
    counts: getVaultCounts(vaultDir),
  });
}

function parseFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
    return argv[idx + 1];
  }
  return '';
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || 'list';
  const memoryDir = parseFlagValue(argv, '--vault') || undefined;
  const opts = memoryDir ? { memoryDir } : {};

  if (cmd === 'init') {
    const res = initMemoryVault(opts);
    console.log(`[OK] Obsidian memory vault ready at: ${res.vaultDir} (${res.createdCount} new file(s))`);
  } else if (cmd === 'save-session') {
    const res = saveSessionNote(
      {
        sessionId: parseFlagValue(argv, '--session'),
        project: parseFlagValue(argv, '--project') || 'geral',
        taskType: parseFlagValue(argv, '--type') || 'code',
        outcome: parseFlagValue(argv, '--outcome') || 'completed',
        intentionalPatterns: parseFlagValue(argv, '--intentional'),
        realFrictions: parseFlagValue(argv, '--frictions'),
        harnessLessons: parseFlagValue(argv, '--lessons'),
        skillsUsed: parseFlagValue(argv, '--skills'),
        decisions: parseFlagValue(argv, '--decisions'),
        summary: parseFlagValue(argv, '--summary'),
      },
      opts
    );
    console.log(`[OK] Session note saved: ${res.notePath}`);
  } else if (cmd === 'search') {
    const q = argv.slice(1).filter((a) => !a.startsWith('--') && a !== memoryDir).join(' ');
    const results = searchMemoryNotes(q, opts);
    if (results.length === 0) {
      console.log('No matches found.');
    } else {
      for (const m of results) {
        console.log(`${m.file}:${m.line}: ${m.snippet}`);
      }
    }
  } else if (cmd === 'list') {
    const listed = listMemoryNotes(opts);
    console.log(`Vault: ${listed.vaultDir} (exists: ${listed.exists})`);
    console.log(`- sessions: ${listed.sessions.length}`);
    console.log(`- projects: ${listed.projects.length}`);
    console.log(`- lessons : ${listed.lessons.length}`);
    console.log(`- reports : ${listed.reports.length}`);
  } else if (cmd === 'sync') {
    const msg = parseFlagValue(argv, '--message') || parseFlagValue(argv, '-m') || undefined;
    const remote = parseFlagValue(argv, '--remote') || undefined;
    const branch = parseFlagValue(argv, '--branch') || undefined;
    const logFile = parseFlagValue(argv, '--log-file') || undefined;
    const json = argv.includes('--json');
    const res = syncMemoryVault({
      ...opts,
      remote,
      branch,
      message: msg,
      logFile,
      dryRun: argv.includes('--dry-run'),
      noPush: argv.includes('--no-push'),
      pullOnly: argv.includes('--pull-only'),
      skipOsUser: argv.includes('--skip-os-user'),
    });
    if (json) {
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.ok ? 0 : 1);
    }
    if (!res.ok) {
      console.error(`[BLOCKED] Vault sync stopped at stage="${res.stage}" (${res.blockers.length} blocker(s))`);
      for (const b of res.blockers) console.error(`  - [${b.rule}] ${b.file}: ${b.detail}`);
      process.exit(1);
    }
    const mode = res.dryRun ? 'dry-run' : 'synced';
    console.log(`[OK] Obsidian memory vault ${mode} (${res.remote}/${res.branch})`);
    console.log(`  - Staged    : ${res.stagedFiles.length} file(s)`);
    console.log(`  - Committed : ${res.committed ? res.commitHash || 'yes' : 'no'}`);
    console.log(`  - Pulled    : ${res.pulled ? 'yes' : 'no'}`);
    console.log(`  - Pushed    : ${res.pushed ? 'yes' : 'no'}`);
    if (res.counts) {
      console.log(`  - Totals    : ${res.counts.sessions} sessions, ${res.counts.projects} projects, ${res.counts.lessons} lessons, ${res.counts.reports} reports`);
    }
  } else {
    console.error(`Unknown command: ${cmd}. Use: init | save-session | list | search | sync`);
    process.exit(1);
  }
}
