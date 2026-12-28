import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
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

const VAULT_FORBIDDEN_FILE_RE = /(^|[\\/])(\.env(\..+)?|telemetry_state(\.json|[\\/].*)?|transcript.*\.jsonl|id_rsa|workspace(-mobile)?\.json|.*\.(pem|key|p12|pfx|dump))$/i;
const PUBLIC_HARNESS_REMOTE_RE = /[/:]big-harness(\.git)?$/i;
const CONFLICT_MARKER_RE = /^(<{7}|={7}|>{7})( |$)/m;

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

function buildVaultSecretPatterns(skipOsUser = false) {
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

function runGit(vaultDir, args, options = {}) {
  const netPrefix = options.network && process.platform === 'win32'
    ? ['-c', 'http.sslBackend=openssl']
    : [];
  return execFileSync('git', ['-C', vaultDir, ...netPrefix, ...args], {
    encoding: 'utf-8',
    maxBuffer: 20 * 1024 * 1024,
    stdio: options.ignoreStderr ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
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
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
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

export function auditVaultStagedDiff(vaultDir, options = {}) {
  const absVault = resolve(vaultDir);
  const diffText = runGit(absVault, ['diff', '--cached', '--unified=0']);
  const patterns = buildVaultSecretPatterns(Boolean(options.skipOsUser));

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
      if (VAULT_FORBIDDEN_FILE_RE.test(currentFile) || VAULT_FORBIDDEN_FILE_RE.test(basename(currentFile))) {
        blockers.push({ file: currentFile, rule: 'forbidden-file', detail: `Forbidden file staged in vault: ${currentFile}` });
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
  }

  return {
    ok: blockers.length === 0,
    filesCount: files.size,
    addedLinesCount,
    blockers,
    warnings,
  };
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

export function syncMemoryVault(options = {}) {
  const vaultDir = resolveMemoryVaultDir(options);
  const remote = String(options.remote || 'origin').trim() || 'origin';
  const dryRun = Boolean(options.dryRun);
  const noPush = Boolean(options.noPush);
  const pullOnly = Boolean(options.pullOnly);
  const skipOsUser = Boolean(options.skipOsUser);

  // Gate 1: Git repository & private remote guard
  if (!existsSync(join(vaultDir, '.git'))) {
    return {
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: vaultDir, rule: 'not-git-repo', detail: `Vault is not a Git repository: ${vaultDir}` }],
      warnings: [],
    };
  }

  let remoteUrl = '';
  try {
    remoteUrl = runGit(vaultDir, ['remote', 'get-url', remote]).trim();
  } catch {
    return {
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: remote, rule: 'missing-remote', detail: `Git remote "${remote}" is not configured` }],
      warnings: [],
    };
  }

  if (PUBLIC_HARNESS_REMOTE_RE.test(remoteUrl)) {
    return {
      ok: false,
      stage: 'precheck',
      vaultDir,
      remote,
      blockers: [{ file: remote, rule: 'public-harness-guard', detail: `Refusing to sync private memory vault to public big-harness remote: ${remoteUrl}` }],
      warnings: [],
    };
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
    return {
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
    };
  }

  // Gate 4: Stage + anti-secret/PII audit + auto-unstage on blocker
  let stagedFiles = [];
  if (pullOnly) {
    const dirty = runGit(vaultDir, ['status', '--porcelain']).trim();
    if (dirty) {
      return {
        ok: false,
        stage: 'pull-only-dirty',
        vaultDir,
        remote,
        branch,
        blockers: [{ file: '(working-tree)', rule: 'dirty-working-tree', detail: 'Working tree has uncommitted changes; run sync without --pull-only or commit/stash first' }],
        warnings,
      };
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
      return {
        ok: false,
        stage: 'audit',
        vaultDir,
        remote,
        branch,
        stagedFiles,
        blockers: audit.blockers,
        warnings,
      };
    }

    if (dryRun) {
      try {
        runGit(vaultDir, ['reset', '--quiet']);
      } catch {
        // Best-effort unstage
      }
      return {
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
      };
    }
  }

  // Gate 5: Commit -> Pull --rebase -> Push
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
    const lsOut = runGit(vaultDir, ['ls-remote', '--heads', remote, branch], { network: true }).trim();
    remoteHasBranch = lsOut.length > 0;
  } catch (err) {
    return {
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
      blockers: [{ file: remote, rule: 'remote-unreachable', detail: String(err.stderr || err.message || err).trim() }],
      warnings,
    };
  }

  let pulled = false;
  if (remoteHasBranch) {
    try {
      runGit(vaultDir, ['pull', '--rebase', remote, branch], { network: true });
      pulled = true;
    } catch (err) {
      return {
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
        blockers: [{ file: '(rebase)', rule: 'merge-conflict', detail: String(err.stderr || err.message || err).trim() }],
        warnings,
      };
    }
  }

  let pushed = false;
  if (!noPush && !pullOnly) {
    try {
      const pushArgs = remoteHasBranch
        ? ['push', remote, branch]
        : ['push', '-u', remote, branch];
      runGit(vaultDir, pushArgs, { network: true });
      pushed = true;
    } catch (err) {
      return {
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
        blockers: [{ file: remote, rule: 'push-failed', detail: String(err.stderr || err.message || err).trim() }],
        warnings,
      };
    }
  }

  return {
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
  };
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
    const json = argv.includes('--json');
    const res = syncMemoryVault({
      ...opts,
      remote,
      branch,
      message: msg,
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
