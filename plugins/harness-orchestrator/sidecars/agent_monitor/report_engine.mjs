import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  analyzeTranscript,
  buildTelemetrySnapshot,
  findAppDataDir,
  readConfiguredRoster,
  readInstalledSkills,
  resolveCompactTranscriptPath,
} from './telemetry_core.mjs';

function resolveMemoryDir(options = {}) {
  if (options.memoryDir) return options.memoryDir;
  if (options.appDataDir !== undefined) {
    return join(options.appDataDir || join(homedir(), '.gemini', 'antigravity'), 'scratch', 'harness_memory');
  }
  if (process.env.HARNESS_MEMORY_DIR) return process.env.HARNESS_MEMORY_DIR;
  const baseAppData = findAppDataDir() || join(homedir(), '.gemini', 'antigravity');
  return join(baseAppData, 'scratch', 'harness_memory');
}

function unquoteYamlScalar(raw) {
  const s = String(raw || '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    try {
      if (s.startsWith('"')) return String(JSON.parse(s));
    } catch {
      // fall through
    }
    return s.slice(1, -1);
  }
  return s;
}

function parseSimpleFrontmatter(content) {
  const text = String(content || '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return null;
  const endIdx = text.indexOf('\n---', 4);
  if (endIdx < 0) return null;

  const block = text.slice(4, endIdx).split('\n');
  const data = {};
  let currentListKey = '';

  for (const line of block) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (currentListKey && /^\s*-\s+/.test(line)) {
      const val = unquoteYamlScalar(line.replace(/^\s*-\s+/, ''));
      if (val) data[currentListKey].push(val);
      continue;
    }

    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) {
      currentListKey = '';
      continue;
    }
    const key = kv[1];
    const rest = kv[2].trim();
    currentListKey = '';

    if (rest === '') {
      data[key] = [];
      currentListKey = key;
    } else if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      data[key] = inner
        ? inner.split(',').map((part) => unquoteYamlScalar(part)).filter(Boolean)
        : [];
    } else {
      data[key] = unquoteYamlScalar(rest);
    }
  }
  return data;
}

function readSessionMemories(memoryDir) {
  const byId = new Map();
  const sessionsDir = join(memoryDir, 'sessions');
  const vaultAvailable = Boolean(memoryDir && existsSync(memoryDir));
  if (!vaultAvailable || !existsSync(sessionsDir)) {
    return { vaultAvailable, byId };
  }

  let files = [];
  try {
    files = readdirSync(sessionsDir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md');
  } catch {
    return { vaultAvailable, byId };
  }

  for (const file of files) {
    try {
      const fm = parseSimpleFrontmatter(readFileSync(join(sessionsDir, file), 'utf-8'));
      if (!fm) continue;
      const sessionId = String(fm.session_id || '').trim();
      const shortId = String(fm.short_id || (sessionId ? sessionId.slice(0, 8) : '')).trim();
      if (!sessionId && !shortId) continue;

      const toArr = (v) => (Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : []);
      const entry = {
        filename: file,
        stem: file.replace(/\.md$/i, ''),
        sessionId,
        shortId,
        project: String(fm.project || '').trim(),
        taskType: String(fm.task_type || '').trim(),
        outcome: String(fm.outcome || '').trim(),
        intentionalPatterns: toArr(fm.intentional_patterns),
        realFrictions: toArr(fm.real_frictions),
        harnessLessons: toArr(fm.harness_lessons),
      };
      if (sessionId) byId.set(sessionId, entry);
      if (shortId) byId.set(shortId, entry);
    } catch {
      // ignore unreadable note
    }
  }

  return { vaultAvailable, byId };
}

const CREATIVE_SKILL_RE = /video|editorial|sakuga|hyperframes|storyboard|presentation-deck|frontend-design/i;
const BIG_HARNESS_FILE_RE = /(?:telemetry_core\.mjs|report_engine\.mjs|validate\.mjs|memory-vault\.mjs|rules\/AGENTS\.md)/i;

function inferTaskType(detail) {
  const skills = Object.keys(detail.diagnostics?.skillsRead || {});
  const hasImageGen = Array.isArray(detail.agents)
    && detail.agents.some((a) => a.id === 'image-generator' && (a.turns > 0 || a.delegatedCalls > 0));
  if (hasImageGen || skills.some((s) => CREATIVE_SKILL_RE.test(s))) {
    return 'creative-media';
  }
  const toolCounts = detail.diagnostics?.toolCounts || {};
  const writeOps = (Number(toolCounts.edit_file) || 0) + (Number(toolCounts.write_file) || 0);
  const verifiableEdits = Number(detail.diagnostics?.editCycles?.totalEdits || 0);
  if (verifiableEdits === 0 && writeOps > 0) {
    return 'docs';
  }
  const readOps = (Number(toolCounts.read_file) || 0) + (Number(toolCounts.search_web) || 0);
  if (writeOps === 0 && readOps >= 3) {
    return 'research';
  }
  return 'code';
}

function inferProjectSlug(detail) {
  const inferred = String(detail.diagnostics?.inferredProject || '').trim();
  if (inferred) return inferred;
  const editedFiles = Object.keys(detail.diagnostics?.editsByFile || {});
  if (editedFiles.some((f) => BIG_HARNESS_FILE_RE.test(f))) {
    return 'big-harness';
  }
  return 'geral';
}

function writeScaffoldedNote(detail, memoryDir, options = {}) {
  const sessionsDir = join(memoryDir, 'sessions');
  const projectsDir = join(memoryDir, 'projects');
  mkdirSync(sessionsDir, { recursive: true });
  mkdirSync(projectsDir, { recursive: true });

  const shortId = detail.conversationId.slice(0, 8);
  const { byId } = readSessionMemories(memoryDir);
  const existing = byId.get(detail.conversationId) || byId.get(shortId);
  if (existing) {
    return {
      ok: true,
      alreadyExists: true,
      filename: existing.filename,
      notePath: join(sessionsDir, existing.filename),
      memoryDir,
    };
  }

  const ts = options.dateMs ?? detail.mtimeMs ?? options.nowMs ?? Date.now();
  const d = new Date(ts);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`;
  const t = detail.totals || {};
  const skillsList = Object.keys(detail.diagnostics?.skillsRead || {});
  const taskType = inferTaskType(detail);
  const project = inferProjectSlug(detail);
  const stem = `${dateStr}-${project}-${shortId}`;
  const filename = `${stem}.md`;
  const notePath = join(sessionsDir, filename);

  const lines = [
    '---',
    'type: session-memory',
    `session_id: ${JSON.stringify(detail.conversationId)}`,
    `short_id: ${JSON.stringify(shortId)}`,
    `aliases: [${JSON.stringify(`${project} (${shortId})`)}]`,
    `date: ${dateStr}`,
    `project: ${JSON.stringify(project)}`,
    `task_type: ${taskType}`,
    'outcome: completed',
    'intentional_patterns: []',
    'real_frictions: []',
    'harness_lessons: []',
    'tags: [session-memory, auto-scaffold]',
    '---',
    '',
    `# Sessão ${project} (\`${shortId}\`)`,
    '',
    `- **Projeto:** [[projects/${project}]]`,
    `- **Modelo:** ${detail.selectedModel} | **Subagentes:** ${detail.subagentCount || 0} | **Tokens:** ${fmtNum(t.totalTokens)}`,
    `- **Cache:** ${t.cacheHitRatePct || 0}% | **Verificação:** ${detail.diagnostics?.editCycles?.verificationRatePct ?? 100}%`,
    skillsList.length ? `- **Skills detectadas:** ${skillsList.map((s) => `\`${s}\``).join(', ')}` : '- **Skills detectadas:** —',
    '',
    '## Contexto e Intenção',
    '<!-- Opcional: adicione no frontmatter em intentional_patterns: docs-only-no-build, skip-verification-intentional, iterative-refinement, broad-research-reads, long-session-no-compact -->',
    '- ',
    '',
    '## Atritos Reais (para melhorar o harness)',
    '- ',
    '',
    '## Lições Aprendidas',
    '- ',
    '',
  ];

  writeFileSync(notePath, lines.join('\n'), 'utf-8');

  const projectPath = join(projectsDir, `${project}.md`);
  const sessionLink = `[[sessions/${stem}]]`;
  if (!existsSync(projectPath)) {
    const projLines = [
      '---',
      'type: project-memory',
      `project: ${JSON.stringify(project)}`,
      `tags: [project-memory, ${JSON.stringify(`project/${project}`)}]`,
      '---',
      '',
      `# Projeto: ${project}`,
      '',
      '## Sessões',
      `- ${sessionLink}`,
      '',
      '## Links',
      '- [[00-Home]]',
      '',
    ];
    writeFileSync(projectPath, projLines.join('\n'), 'utf-8');
  } else {
    const existingProj = readFileSync(projectPath, 'utf-8');
    if (!existingProj.includes(sessionLink)) {
      writeFileSync(projectPath, `${existingProj.trimEnd()}\n- ${sessionLink}\n`, 'utf-8');
    }
  }

  return {
    ok: true,
    alreadyExists: false,
    filename,
    notePath,
    projectPath,
    memoryDir,
    taskType,
    project,
  };
}

export function scaffoldSessionMemoryNote(conversationId = '', options = {}) {
  const memoryDir = resolveMemoryDir(options);
  const snapshotOpts = {
    ...(options.appDataDir !== undefined ? { appDataDir: options.appDataDir } : {}),
    ...(options.configDir !== undefined ? { configDir: options.configDir } : {}),
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
  };
  const snap = buildTelemetrySnapshot(conversationId || '', snapshotOpts);
  const detail = snap.primary;
  if (!detail) {
    return { ok: false, error: 'Nenhuma sessão encontrada para criar nota.' };
  }
  return writeScaffoldedNote(detail, memoryDir, options);
}

export function autoScaffoldSessionFromHook(conversationId, hookState, options = {}) {
  const memoryDir = resolveMemoryDir(options);
  if (!existsSync(memoryDir)) {
    return { ok: false, skipped: true, reason: 'vault_missing' };
  }
  const convId = String(conversationId || '').trim();
  if (!convId) return { ok: false, skipped: true, reason: 'empty_id' };

  const shortId = convId.slice(0, 8);
  const { byId } = readSessionMemories(memoryDir);
  const existing = byId.get(convId) || byId.get(shortId);
  if (existing) {
    return {
      ok: true,
      alreadyExists: true,
      filename: existing.filename,
      notePath: join(memoryDir, 'sessions', existing.filename),
      memoryDir,
    };
  }

  const rawTp = hookState?.compactTranscriptPath || hookState?.transcriptPath || '';
  const tp = resolveCompactTranscriptPath(rawTp);
  if (!tp || !existsSync(tp)) {
    return { ok: false, skipped: true, reason: 'transcript_missing' };
  }

  const analysis = analyzeTranscript(tp, hookState, [], {
    skipStandby: true,
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
  });
  if (!analysis.found || !analysis.hasUserInput) {
    return { ok: false, skipped: true, reason: 'not_root_session' };
  }

  const detail = {
    conversationId: convId,
    selectedModel: analysis.selectedModel,
    subagentCount: analysis.childLinks?.length || 0,
    mtimeMs: analysis.mtimeMs,
    totals: analysis.totals,
    diagnostics: analysis.diagnostics,
    agents: analysis.agents,
  };
  return writeScaffoldedNote(detail, memoryDir, options);
}

export function backfillSessionMemoryNotes(options = {}) {
  const memoryDir = resolveMemoryDir(options);
  mkdirSync(join(memoryDir, 'sessions'), { recursive: true });
  const minTurns = Math.max(1, Number(options.minTurns ?? 2));
  const snapshotOpts = {
    ...(options.appDataDir !== undefined ? { appDataDir: options.appDataDir } : {}),
    ...(options.configDir !== undefined ? { configDir: options.configDir } : {}),
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
  };

  const overview = buildTelemetrySnapshot('', snapshotOpts);
  const allConvs = overview.conversations || [];
  const created = [];
  const skipped = [];

  for (const conv of allConvs) {
    if ((conv.totals?.turns || 0) < minTurns) {
      skipped.push({ shortId: conv.conversationId.slice(0, 8), reason: 'below_min_turns' });
      continue;
    }
    const detail = buildTelemetrySnapshot(conv.conversationId, snapshotOpts).primary;
    if (!detail) continue;

    const res = writeScaffoldedNote(detail, memoryDir, {
      ...options,
      dateMs: detail.mtimeMs || options.nowMs,
    });
    if (res.alreadyExists) {
      skipped.push({ shortId: detail.conversationId.slice(0, 8), filename: res.filename, reason: 'already_exists' });
    } else if (res.ok) {
      created.push({
        shortId: detail.conversationId.slice(0, 8),
        filename: res.filename,
        notePath: res.notePath,
        taskType: res.taskType,
        project: res.project,
      });
    }
  }

  return {
    ok: true,
    memoryDir,
    totalRootConversations: allConvs.length,
    created,
    skipped,
  };
}

function pct(num, den) {
  if (!den || den <= 0) return 0;
  return Number(((num / den) * 100).toFixed(1));
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('pt-BR');
}

function formatTimestampTag(isoOrMs) {
  const d = isoOrMs ? new Date(isoOrMs) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n) => String(n).padStart(2, '0');
  const y = valid.getFullYear();
  const m = pad(valid.getMonth() + 1);
  const day = pad(valid.getDate());
  const hh = pad(valid.getHours());
  const mm = pad(valid.getMinutes());
  const ss = pad(valid.getSeconds());
  return `${y}-${m}-${day}-${hh}${mm}${ss}`;
}

export function generateHarnessReport(options = {}) {
  const scope = options.scope === 'current' ? 'current' : 'recent';
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 10));
  const configDir = options.configDir || join(homedir(), '.gemini', 'config');
  const snapshotOpts = {
    ...(options.appDataDir !== undefined ? { appDataDir: options.appDataDir } : {}),
    ...(options.configDir !== undefined ? { configDir: options.configDir } : {}),
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
  };

  const targetConvId = scope === 'current' ? String(options.conversationId || '') : '';
  const overview = buildTelemetrySnapshot(targetConvId, snapshotOpts);
  const allRootConvs = overview.conversations || [];

  const memoryDir = resolveMemoryDir(options);
  const { vaultAvailable, byId: memoryById } = readSessionMemories(memoryDir);
  const suppressedByMemory = [];
  const realFrictions = [];
  const harnessLessons = [];
  let documentedSessions = 0;

  const details = [];
  if (scope === 'current') {
    if (overview.primary) details.push(overview.primary);
  } else {
    const targets = allRootConvs.slice(0, limit);
    for (const conv of targets) {
      if (overview.primary && overview.primary.conversationId === conv.conversationId) {
        details.push(overview.primary);
      } else {
        const detail = buildTelemetrySnapshot(conv.conversationId, snapshotOpts).primary;
        if (detail) details.push(detail);
      }
    }
  }

  const sessions = [];
  const agentAgg = new Map();
  const skillsAgg = new Map();
  const toolsAgg = new Map();
  const coordinationTaxFlags = [];

  let grandTotalTokens = 0;
  let grandNetTokens = 0;
  let grandInputTokens = 0;
  let grandCacheReadTokens = 0;
  let grandMeasuredOutTokens = 0;
  let grandMeasuredSec = 0;
  let plannerTokens = 0;
  let executorTokens = 0;
  let subagentTokens = 0;
  let totalCompactions = 0;
  let peakContextWindow = 0;
  let totalEdits = 0;
  let verifiedEdits = 0;
  let totalToolCalls = 0;
  let totalToolErrors = 0;

  let contextPollutionSessions = [];
  let cacheThrashingSessions = [];
  let unverifiedEditSessions = [];
  let contextBloatSessions = [];
  let hasSevereBloat = false;
  let retryHotspotList = [];

  for (const detail of details) {
    const t = detail.totals || {};
    const ch = detail.contextHealth || {};
    const diag = detail.diagnostics || {};
    const ec = diag.editCycles || { totalEdits: 0, verifiedEdits: 0, unverifiedEdits: 0, verificationRatePct: 100 };

    const sessionTotal = t.totalTokens || 0;
    const netTokens = (t.inputTokens || 0) + (t.outputTokens || 0);
    const sessionToolCalls = Object.values(diag.toolCounts || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    const sessionToolErrors = Number(diag.toolErrors || 0);

    grandTotalTokens += sessionTotal;
    grandNetTokens += netTokens;
    grandInputTokens += t.inputTokens || 0;
    grandCacheReadTokens += t.cacheReadTokens || 0;
    totalCompactions += Number(ch.compactCount || 0);
    peakContextWindow = Math.max(peakContextWindow, Number(ch.peakContextWindow || ch.currentContextWindow || 0));
    totalEdits += Number(ec.totalEdits || 0);
    verifiedEdits += Number(ec.verifiedEdits || 0);
    totalToolCalls += sessionToolCalls;
    totalToolErrors += sessionToolErrors;

    for (const [sk, cnt] of Object.entries(diag.skillsRead || {})) {
      skillsAgg.set(sk, (skillsAgg.get(sk) || 0) + (Number(cnt) || 0));
    }
    for (const [tn, cnt] of Object.entries(diag.toolCounts || {})) {
      toolsAgg.set(tn, (toolsAgg.get(tn) || 0) + (Number(cnt) || 0));
    }
    const shortId = detail.conversationId.slice(0, 8);
    const mem = memoryById.get(detail.conversationId) || memoryById.get(shortId) || null;
    const intentionalSet = new Set(mem?.intentionalPatterns || []);
    if (mem) {
      documentedSessions += 1;
      for (const f of mem.realFrictions) {
        realFrictions.push({ shortId, project: mem.project || 'geral', text: f });
      }
      for (const l of mem.harnessLessons) {
        harnessLessons.push({ shortId, project: mem.project || 'geral', text: l });
      }
    }

    const suppressUnverified = Boolean(
      mem && (
        ['docs', 'creative-media', 'research'].includes(mem.taskType)
        || intentionalSet.has('docs-only-no-build')
        || intentionalSet.has('skip-verification-intentional')
      )
    );
    const suppressRetry = Boolean(
      mem && (
        mem.taskType === 'creative-media'
        || intentionalSet.has('iterative-refinement')
      )
    );
    const suppressPollution = Boolean(
      mem && (
        mem.taskType === 'research'
        || intentionalSet.has('broad-research-reads')
      )
    );
    const suppressBloat = Boolean(mem && intentionalSet.has('long-session-no-compact'));

    for (const hs of diag.retryHotspots || []) {
      if (suppressRetry) {
        suppressedByMemory.push({
          shortId,
          code: 'RETRY_HOTSPOTS',
          reason: `Memória (${mem.taskType || 'intentional'}: ${hs.file})`,
        });
      } else {
        retryHotspotList.push({
          shortId,
          file: hs.file,
          edits: hs.edits,
        });
      }
    }

    sessions.push({
      conversationId: detail.conversationId,
      shortId,
      selectedModel: detail.selectedModel,
      currentPhase: detail.currentPhase,
      totalTokens: sessionTotal,
      netTokens,
      currentContextWindow: Number(ch.currentContextWindow || 0),
      peakContextWindow: Number(ch.peakContextWindow || 0),
      cacheHitRatePct: t.cacheHitRatePct || 0,
      avgOutputTokSec: t.avgOutputTokSec || 0,
      subagentCount: detail.subagentCount || 0,
      compactCount: Number(ch.compactCount || 0),
      toolCalls: sessionToolCalls,
      toolErrors: sessionToolErrors,
      directReadFiles: Number(diag.directReadFiles || 0),
      maxDirectReadsInEpoch: Number(diag.maxDirectReadsInEpoch ?? diag.directReadFiles ?? 0),
      verificationRatePct: ec.verificationRatePct ?? 100,
      alerts: detail.alerts || [],
      memory: mem
        ? {
            documented: true,
            filename: mem.filename,
            stem: mem.stem,
            project: mem.project,
            taskType: mem.taskType,
            outcome: mem.outcome,
            intentionalPatterns: mem.intentionalPatterns,
          }
        : { documented: false },
      mtimeMs: detail.mtimeMs || 0,
    });

    if (t.turns >= 5 && (t.inputTokens + t.cacheReadTokens) >= 20000 && t.cacheHitRatePct < 70) {
      cacheThrashingSessions.push(`${shortId} (${t.cacheHitRatePct}%)`);
    }

    const pendingHookUnverified = Number(detail.hookState?.editsSinceVerify || 0);
    if ((ec.totalEdits > 0 && ec.verificationRatePct < 80) || pendingHookUnverified > 0) {
      if (suppressUnverified) {
        suppressedByMemory.push({
          shortId,
          code: 'UNVERIFIED_EDITS',
          reason: `Memória (${mem.taskType || 'intentional'})`,
        });
      } else {
        unverifiedEditSessions.push(
          `${shortId} (${ec.verificationRatePct}%, pendentes=${Math.max(ec.unverifiedEdits || 0, pendingHookUnverified)})`
        );
      }
    }

    const peakWin = Number(ch.peakContextWindow || 0);
    if (peakWin >= 150000 && Number(ch.compactCount || 0) === 0) {
      if (suppressBloat) {
        suppressedByMemory.push({
          shortId,
          code: 'CONTEXT_BLOAT_NO_COMPACT',
          reason: 'Memória (long-session-no-compact)',
        });
      } else {
        contextBloatSessions.push(`${shortId} (pico ${fmtNum(peakWin)} tok, 0 compacts)`);
        if (peakWin >= 200000) hasSevereBloat = true;
      }
    }

    let usedContextMapper = false;
    for (const a of detail.agents || []) {
      const engaged = a.turns > 0 || a.delegatedCalls > 0 || (Array.isArray(a.instances) && a.instances.length > 0);
      if (!engaged) continue;

      if (a.id === 'context-mapper') usedContextMapper = true;

      if (a.id === 'orchestrator-planner' || a.id === 'main-agent') {
        plannerTokens += a.totalTokens || 0;
      } else if (a.id === 'orchestrator-executor') {
        executorTokens += a.totalTokens || 0;
      } else {
        subagentTokens += a.totalTokens || 0;
      }

      grandMeasuredOutTokens += a.measuredOutputTokens || 0;
      grandMeasuredSec += a.measuredDurationSec || 0;

      const prev = agentAgg.get(a.id) || {
        id: a.id,
        label: a.label,
        turns: 0,
        delegatedCalls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      };
      prev.turns += a.turns || 0;
      prev.delegatedCalls += a.delegatedCalls || 0;
      prev.inputTokens += a.inputTokens || 0;
      prev.cacheReadTokens += a.cacheReadTokens || 0;
      prev.outputTokens += a.outputTokens || 0;
      prev.totalTokens += a.totalTokens || 0;
      agentAgg.set(a.id, prev);

      if (a.delegatedCalls > 0 && a.turns === 0) {
        coordinationTaxFlags.push({
          conversationId: detail.conversationId,
          agentId: a.id,
          kind: 'zero_turns',
          reason: 'Delegated subagent has 0 observed turns (unlinked or failed handoff)',
        });
      }

      for (const inst of a.instances || []) {
        if (inst.turns <= 1 && inst.totalTokens > 0) {
          coordinationTaxFlags.push({
            conversationId: detail.conversationId,
            agentId: a.id,
            childConversationId: inst.conversationId,
            role: inst.role,
            kind: 'single_turn',
            reason: `Single-turn delegation (${inst.totalTokens} tokens) — consider Agentless fast-path if scope <= 3 files`,
          });
        }
      }
    }

    const epochReads = Number(diag.maxDirectReadsInEpoch ?? diag.directReadFiles ?? 0);
    if (epochReads >= 25 || (epochReads >= 12 && !usedContextMapper)) {
      if (suppressPollution) {
        suppressedByMemory.push({
          shortId,
          code: 'CONTEXT_POLLUTION',
          reason: `Memória (${mem.taskType || 'broad-research-reads'})`,
        });
      } else if (epochReads >= 25) {
        contextPollutionSessions.push(`${shortId} (${epochReads} leituras diretas/ciclo no Orquestrador)`);
      } else {
        contextPollutionSessions.push(`${shortId} (${epochReads} leituras diretas/ciclo sem context-mapper)`);
      }
    }
  }

  const topAgents = [...agentAgg.values()]
    .map((a) => ({
      ...a,
      sharePct: pct(a.totalTokens, grandTotalTokens),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const roster = readConfiguredRoster(configDir);
  const unusedAgents = roster
    .filter((r) => r.kind === 'plugin' && !agentAgg.has(r.name))
    .map((r) => r.name);

  const installedSkills = readInstalledSkills(configDir);
  const installedSkillSet = new Set(installedSkills.map((s) => s.name));
  const allUsedSkills = [...skillsAgg.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const usedSkills = allUsedSkills.filter((s) => installedSkillSet.has(s.name));
  const usedBuiltinSkills = allUsedSkills.filter((s) => !installedSkillSet.has(s.name));
  const usedInstalledSet = new Set(usedSkills.map((s) => s.name));
  const unusedSkills = installedSkills
    .map((s) => s.name)
    .filter((name) => !usedInstalledSet.has(name));

  const topTools = [...toolsAgg.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 10);

  const avgCacheHitRatePct = pct(grandCacheReadTokens, grandInputTokens + grandCacheReadTokens);
  let avgOutputTokSec = grandMeasuredSec > 0 ? Number((grandMeasuredOutTokens / grandMeasuredSec).toFixed(1)) : 0;
  if (avgOutputTokSec === 0 && sessions.length > 0) {
    const nonZero = sessions.filter((s) => s.avgOutputTokSec > 0);
    if (nonZero.length > 0) {
      avgOutputTokSec = Number((nonZero.reduce((s, x) => s + x.avgOutputTokSec, 0) / nonZero.length).toFixed(1));
    }
  }

  const verificationRatePct = totalEdits > 0 ? pct(verifiedEdits, totalEdits) : 100;
  const toolErrorRatePct = totalToolCalls > 0 ? pct(totalToolErrors, totalToolCalls) : 0;

  const scorecard = {
    totalTokens: grandTotalTokens,
    netTokens: grandNetTokens,
    avgCacheHitRatePct,
    avgOutputTokSec,
    plannerSharePct: pct(plannerTokens, grandTotalTokens),
    executorSharePct: pct(executorTokens, grandTotalTokens),
    subagentSharePct: pct(subagentTokens, grandTotalTokens),
    verificationRatePct,
    totalCompactions,
    totalToolCalls,
    totalToolErrors,
    toolErrorRatePct,
    peakContextWindow,
  };

  const antiPatterns = [];
  const zeroTurnFlags = coordinationTaxFlags.filter((f) => f.kind === 'zero_turns');
  if (zeroTurnFlags.length > 0) {
    antiPatterns.push({
      code: 'COORDINATION_TAX_ZERO_TURNS',
      severity: 'high',
      title: 'Delegações sem turnos observados (0 turnos)',
      count: zeroTurnFlags.length,
      evidence: zeroTurnFlags.slice(0, 4).map((f) => `${f.conversationId.slice(0, 8)}:${f.agentId}`).join(', '),
      targetFile: 'plugins/harness-orchestrator/rules/AGENTS.md',
      recommendation: 'Verifique se o subagente falhou no startup ou recebeu escopo ambíguo; exija brief objetivo com arquivos e critério de saída.',
    });
  }

  const singleTurnFlags = coordinationTaxFlags.filter((f) => f.kind === 'single_turn');
  if (singleTurnFlags.length > 0) {
    antiPatterns.push({
      code: 'COORDINATION_TAX_SINGLE_TURN',
      severity: 'medium',
      title: 'Taxa de coordenação em subagentes de 1 turno',
      count: singleTurnFlags.length,
      evidence: singleTurnFlags.slice(0, 4).map((f) => `${f.conversationId.slice(0, 8)}:${f.agentId}`).join(', '),
      targetFile: 'plugins/harness-orchestrator/rules/AGENTS.md',
      recommendation: 'Reforce o Agentless Fast-Path (até 3 arquivos conhecidos) para evitar overhead de spawn em micro-tarefas.',
    });
  }

  if (contextPollutionSessions.length > 0) {
    antiPatterns.push({
      code: 'CONTEXT_POLLUTION',
      severity: 'medium',
      title: 'Poluição de contexto no Orquestrador (muitos read_file diretos)',
      count: contextPollutionSessions.length,
      evidence: contextPollutionSessions.slice(0, 4).join('; '),
      targetFile: 'plugins/harness-orchestrator/rules/AGENTS.md',
      recommendation: 'Quando a exploração passar de 3 arquivos desconhecidos, delegue primeiro para o context-mapper ou research.',
    });
  }

  if (cacheThrashingSessions.length > 0) {
    antiPatterns.push({
      code: 'CACHE_THRASHING',
      severity: 'high',
      title: 'Cache hit abaixo de 70%',
      count: cacheThrashingSessions.length,
      evidence: cacheThrashingSessions.slice(0, 4).join('; '),
      targetFile: 'plugins/harness-orchestrator/skills/orchestrator-playbook/SKILL.md',
      recommendation: 'Mantenha o prefixo estável, use edit_file cirúrgico com StartLine/EndLine e evite reordenar prompts/arquivos grandes no meio do turno.',
    });
  }

  if (unverifiedEditSessions.length > 0) {
    antiPatterns.push({
      code: 'UNVERIFIED_EDITS',
      severity: 'high',
      title: 'Edições sem validação subsequente (build/teste)',
      count: unverifiedEditSessions.length,
      evidence: unverifiedEditSessions.slice(0, 4).join('; '),
      targetFile: 'skills/verification-before-completion/SKILL.md',
      recommendation: 'Exija execução empírica de teste/build após blocos de edição antes de responder ou delegar revisão.',
    });
  }

  if (contextBloatSessions.length > 0) {
    antiPatterns.push({
      code: 'CONTEXT_BLOAT_NO_COMPACT',
      severity: hasSevereBloat ? 'high' : 'medium',
      title: 'Sessões com janela de contexto alta sem /compact',
      count: contextBloatSessions.length,
      evidence: contextBloatSessions.slice(0, 4).join('; '),
      targetFile: 'plugins/harness-orchestrator/rules/AGENTS.md',
      recommendation: 'Aplique /compact (ou crie .agents/HANDOFF.md) ao concluir marcos ou ultrapassar 150k tokens de janela para preservar throughput e evitar context rot.',
    });
  }

  if (totalToolCalls >= 10 && toolErrorRatePct >= 15) {
    antiPatterns.push({
      code: 'HIGH_TOOL_ERROR_RATE',
      severity: 'medium',
      title: `Taxa elevada de erros de ferramenta (${toolErrorRatePct}%)`,
      count: totalToolErrors,
      evidence: `${totalToolErrors} erro(s) em ${totalToolCalls} chamadas`,
      targetFile: 'skills/systematic-debugging/SKILL.md',
      recommendation: 'Adicione guardrails pré-execução (PowerShell vs bash, paths verificados, alvo exato antes de edit_file).',
    });
  }

  if (retryHotspotList.length > 0) {
    antiPatterns.push({
      code: 'RETRY_HOTSPOTS',
      severity: 'medium',
      title: 'Arquivos com múltiplas reedições seguidas (>= 4x na sessão)',
      count: retryHotspotList.length,
      evidence: retryHotspotList.slice(0, 5).map((h) => `${h.shortId}:${h.file} (${h.edits}x)`).join(', '),
      targetFile: 'skills/systematic-debugging/SKILL.md',
      recommendation: 'Aplique pausa de reflexão/diagnóstico após 2 falhas no mesmo arquivo em vez de iterar às cegas.',
    });
  }

  if (details.length >= 3 && (unusedSkills.length > 0 || unusedAgents.length > 0)) {
    const parts = [];
    if (unusedSkills.length > 0) parts.push(`${unusedSkills.length} skill(s) sem acionamento`);
    if (unusedAgents.length > 0) parts.push(`${unusedAgents.length} subagente(s) ocioso(s)`);
    antiPatterns.push({
      code: 'UNUSED_CAPABILITIES',
      severity: 'low',
      title: 'Skills ou subagentes ociosos nas sessões analisadas',
      count: unusedSkills.length + unusedAgents.length,
      evidence: parts.join(' · '),
      targetFile: 'skills/skill-creator/SKILL.md',
      recommendation: 'Revise a descrição de gatilho (`description`) das skills ociosas ou aposente/mescle capacidades redundantes.',
    });
  }

  const prioMap = { high: 'P0', medium: 'P1', low: 'P2' };
  const recDedup = new Map();
  for (const ap of antiPatterns) {
    const key = `${ap.targetFile}|${ap.code}`;
    if (!recDedup.has(key)) {
      recDedup.set(key, {
        priority: prioMap[ap.severity] || 'P2',
        targetFile: ap.targetFile,
        title: ap.title,
        action: ap.recommendation,
        evidence: ap.evidence,
      });
    }
  }
  const recommendations = [...recDedup.values()].sort((a, b) => a.priority.localeCompare(b.priority));

  return {
    generatedAt: overview.generatedAt,
    scope,
    analyzedSessions: sessions.length,
    totalRootConversations: allRootConvs.length,
    grandTotalTokens,
    scorecard,
    sessions,
    topAgents,
    unusedAgents,
    skills: {
      installedCount: installedSkills.length,
      used: usedSkills,
      usedBuiltin: usedBuiltinSkills,
      unused: unusedSkills,
    },
    topTools,
    memory: {
      vaultDir: memoryDir,
      vaultAvailable,
      documentedSessions,
      totalAnalyzed: sessions.length,
      suppressedCount: suppressedByMemory.length,
      suppressedByMemory,
      realFrictions,
      harnessLessons,
    },
    coordinationTaxFlags,
    antiPatterns,
    recommendations,
  };
}

export function renderHarnessReportMarkdown(report) {
  const sc = report.scorecard || {};
  const lines = [];

  lines.push('# Relatório de Evolução do Big-Harness');
  lines.push('');
  lines.push(
    `- **Gerado em:** ${report.generatedAt} | **Escopo:** ${report.scope === 'current' ? 'Sessão atual' : `Últimas ${report.analyzedSessions} sessões`} (de ${report.totalRootConversations} raiz)`
  );
  lines.push(`- **Tokens totais:** ${fmtNum(sc.totalTokens)} (Líquido In+Out: ${fmtNum(sc.netTokens)})`);
  lines.push('');

  lines.push('## 1. Scorecard do Harness');
  lines.push('| Métrica | Valor |');
  lines.push('| :--- | :--- |');
  lines.push(`| Eficiência de Cache Média | ${sc.avgCacheHitRatePct ?? 0}% |`);
  lines.push(`| Velocidade Média (Output) | ${sc.avgOutputTokSec ?? 0} tok/s |`);
  lines.push(`| Distribuição Planner / Executor / Subagentes | ${sc.plannerSharePct ?? 0}% / ${sc.executorSharePct ?? 0}% / ${sc.subagentSharePct ?? 0}% |`);
  lines.push(`| Taxa de Verificação de Edições | ${sc.verificationRatePct ?? 100}% |`);
  lines.push(`| Compactações (\`/compact\`) | ${sc.totalCompactions ?? 0} |`);
  lines.push(`| Pico de Janela de Contexto | ${fmtNum(sc.peakContextWindow)} tok |`);
  lines.push(`| Erros de Ferramenta | ${sc.totalToolErrors ?? 0} / ${sc.totalToolCalls ?? 0} (${sc.toolErrorRatePct ?? 0}%) |`);
  lines.push('');

  if (report.sessions?.length > 0) {
    lines.push('## 2. Sessões Analisadas');
    lines.push('| Sessão | Modelo | Subagentes | Cache | Janela Atual | Verificação | Erros | Total Tokens |');
    lines.push('| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const s of report.sessions) {
      lines.push(
        `| \`${s.shortId}\` | ${s.selectedModel} | ${s.subagentCount} | ${s.cacheHitRatePct}% | ${fmtNum(s.currentContextWindow)} | ${s.verificationRatePct}% | ${s.toolErrors} | ${fmtNum(s.totalTokens)} |`
      );
    }
    lines.push('');
  }

  lines.push('## 3. Cobertura de Agentes & Skills');
  if (report.topAgents?.length > 0) {
    lines.push('- **Top agentes por participação:** ' + report.topAgents.slice(0, 6).map((a) => `\`${a.id}\` (${a.sharePct}%, ${a.turns}t)`).join(', '));
  }
  lines.push(
    `- **Subagentes ociosos (plugin):** ${report.unusedAgents?.length ? report.unusedAgents.map((n) => `\`${n}\``).join(', ') : 'Nenhum'}`
  );
  lines.push(
    `- **Skills do harness acionadas (${report.skills?.used?.length || 0}/${report.skills?.installedCount || 0}):** ${report.skills?.used?.length ? report.skills.used.map((s) => `\`${s.name}\` (${s.count}x)`).join(', ') : 'Nenhuma registrada'}`
  );
  if (report.skills?.usedBuiltin?.length > 0) {
    lines.push(
      `- **Skills built-in acionadas (${report.skills.usedBuiltin.length}):** ${report.skills.usedBuiltin.map((s) => `\`${s.name}\` (${s.count}x)`).join(', ')}`
    );
  }
  lines.push(
    `- **Skills nunca acionadas:** ${report.skills?.unused?.length ? report.skills.unused.map((s) => `\`${s}\``).join(', ') : 'Nenhuma'}`
  );
  if (report.topTools?.length > 0) {
    lines.push('- **Ferramentas mais usadas:** ' + report.topTools.slice(0, 6).map((t) => `\`${t.name}\` (${t.count}x)`).join(', '));
  }
  lines.push('');

  lines.push('## 4. Memória de Sessões (Vault Obsidian)');
  const mem = report.memory || {};
  lines.push(`- **Sessões documentadas:** ${mem.documentedSessions || 0}/${mem.totalAnalyzed ?? report.analyzedSessions ?? 0} | **Falsos positivos suprimidos por contexto:** ${mem.suppressedCount || 0}`);
  if (mem.suppressedByMemory?.length > 0) {
    lines.push('- **Suprimidos:** ' + mem.suppressedByMemory.slice(0, 8).map((s) => `\`${s.shortId}\` (\`${s.code}\`: ${s.reason})`).join('; '));
  }
  if (mem.realFrictions?.length > 0) {
    lines.push('- **Atritos reais anotados:** ' + mem.realFrictions.slice(0, 6).map((f) => `\`${f.shortId}\`: ${f.text}`).join('; '));
  }
  if (mem.harnessLessons?.length > 0) {
    lines.push('- **Lições anotadas:** ' + mem.harnessLessons.slice(0, 6).map((l) => `\`${l.shortId}\`: ${l.text}`).join('; '));
  }
  lines.push('');

  lines.push('## 5. Anti-Padrões Detectados');
  if (!report.antiPatterns?.length) {
    lines.push('- Nenhum anti-padrão relevante detectado nas sessões analisadas.');
  } else {
    for (const ap of report.antiPatterns) {
      lines.push(`- **[${String(ap.severity).toUpperCase()}] ${ap.title}** (\`${ap.code}\`): ${ap.evidence}`);
    }
  }
  lines.push('');

  lines.push('## 6. Ações Recomendadas para Evoluir o `big-harness`');
  if (!report.recommendations?.length) {
    lines.push('- Sem ajustes urgentes necessários no momento.');
  } else {
    for (const rec of report.recommendations) {
      lines.push(`- **${rec.priority} — \`${rec.targetFile}\`**: ${rec.action} *(Evidência: ${rec.evidence})*`);
    }
  }
  lines.push('');

  return lines.join('\n');
}

export function exportHarnessReport(report, options = {}) {
  const baseAppData = options.appDataDir || findAppDataDir() || join(homedir(), '.gemini', 'antigravity');
  const outputDir = options.outputDir || join(baseAppData, 'scratch', 'harness_reports');
  mkdirSync(outputDir, { recursive: true });

  const tag = formatTimestampTag(options.nowMs ?? report?.generatedAt);
  const mdName = `harness-report-${tag}.md`;
  const jsonName = `harness-report-${tag}.json`;
  const markdownPath = join(outputDir, mdName);
  const jsonPath = join(outputDir, jsonName);

  const markdown = options.markdown || renderHarnessReportMarkdown(report);
  writeFileSync(markdownPath, markdown, 'utf-8');
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf-8');

  let vaultReportPath = '';
  const memoryDir = resolveMemoryDir(options);
  if (options.mirrorToVault !== false && existsSync(memoryDir)) {
    const vaultReportsDir = join(memoryDir, 'reports');
    mkdirSync(vaultReportsDir, { recursive: true });
    vaultReportPath = join(vaultReportsDir, mdName);
    const sc = report?.scorecard || {};
    const linkedSessions = (report?.sessions || [])
      .filter((s) => s.memory?.documented && s.memory?.stem)
      .map((s) => `- [[sessions/${s.memory.stem}]]`);
    const vaultNote = [
      '---',
      'type: harness-report',
      `date: ${String(report?.generatedAt || new Date().toISOString()).slice(0, 10)}`,
      `sessions_analyzed: ${Number(report?.analyzedSessions || 0)}`,
      `cache_hit_pct: ${Number(sc.avgCacheHitRatePct || 0)}`,
      `verification_rate_pct: ${Number(sc.verificationRatePct ?? 100)}`,
      'tags: [harness-report]',
      '---',
      '',
      ...(linkedSessions.length ? ['## Sessões Documentadas Relacionadas', ...linkedSessions, ''] : []),
      markdown,
    ].join('\n');
    writeFileSync(vaultReportPath, vaultNote, 'utf-8');
  }

  return {
    ok: true,
    outputDir,
    filename: mdName,
    markdownPath,
    jsonPath,
    vaultReportPath,
    generatedAt: report?.generatedAt || new Date().toISOString(),
  };
}
