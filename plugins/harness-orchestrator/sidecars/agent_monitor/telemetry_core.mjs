import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ACTIVE_THRESHOLD_MS = 15000;
const HOOK_LIVE_TTL_MS = 120000;
const MAX_MEASURED_GAP_SEC = 300;
const MIN_STEP_SEC = 0.5;

const NON_VERIFIABLE_EXTS = new Set([
  '.md', '.mdx', '.txt', '.rst', '.adoc', '.csv', '.tsv', '.svg',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.wav', '.mp4',
  '.pdf', '.docx', '.pptx', '.xlsx', '.log',
]);

const MEDIA_READ_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico',
  '.mp4', '.webm', '.mov', '.mp3', '.wav', '.m4a', '.ogg', '.flac', '.pdf',
]);

function getExtLower(rawPath) {
  if (!rawPath) return '';
  const clean = String(rawPath).trim().split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return '';
  const slash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (dot < slash) return '';
  return clean.slice(dot).toLowerCase();
}

function isVerifiableEditPath(rawPath) {
  if (!rawPath) return true;
  return !NON_VERIFIABLE_EXTS.has(getExtLower(rawPath));
}

function isMediaReadPath(rawPath) {
  return Boolean(rawPath && MEDIA_READ_EXTS.has(getExtLower(rawPath)));
}

const BUILTIN_SUBAGENTS = [
  { name: 'browser', kind: 'builtin', defaultModel: 'flash', tools: 'Webview UI Automation' },
  { name: 'research', kind: 'builtin', defaultModel: 'inherit', tools: 'Read-only Discovery' },
  { name: 'image-generator', kind: 'builtin', defaultModel: 'inherit', tools: 'Image Generation' },
  { name: 'self', kind: 'builtin', defaultModel: 'inherit', tools: 'Inherited Agent Context' },
];

export function unquote(v) {
  if (typeof v !== 'string') return v == null ? '' : String(v);
  const s = v.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return String(JSON.parse(s));
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

export function formatSanitizedShortPath(rawPath) {
  const parts = String(rawPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length === 0) return '';
  const file = parts[parts.length - 1];
  if (parts.length >= 2) {
    const parent = parts[parts.length - 2];
    const parentLower = parent.toLowerCase();
    let osUser = '';
    try {
      osUser = String(userInfo().username || '').trim().toLowerCase();
    } catch {
      osUser = '';
    }
    const blocked = new Set(['users', 'home', 'documents', 'desktop', 'downloads', 'tmp', 'temp']);
    if (osUser) blocked.add(osUser);
    if (!parent.includes(':') && !blocked.has(parentLower)) {
      return `${parent}/${file}`;
    }
  }
  return file;
}

const IGNORED_PROJECT_SLUGS = new Set([
  'users', 'home', 'program-files', 'windows', 'system32', 'appdata', 'temp', 'tmp',
  'node-modules', 'src', 'docs', 'scripts', 'skills', 'plugins', 'brain', 'scratch',
  'harness-memory', 'harness-reports', 'telemetry-state', 'agent-monitor-cli',
  'gemini', 'config', 'references', 'assets', 'templates', 'reports', 'sessions', 'projects',
]);

export function slugifyProjectName(raw) {
  const clean = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.git$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  if (!clean || clean.length < 2) return '';
  let osUser = '';
  try {
    osUser = String(userInfo().username || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  } catch {
    osUser = '';
  }
  if (IGNORED_PROJECT_SLUGS.has(clean) || (osUser && clean === osUser)) return '';
  return clean;
}

export function extractProjectCandidateFromText(text, options = {}) {
  const raw = String(text || '');
  if (!raw) return '';

  const ghMatch = raw.match(/github\.com\/[A-Za-z0-9_.-]+\/([A-Za-z0-9_.-]+)/i);
  if (ghMatch) {
    const slug = slugifyProjectName(ghMatch[1]);
    if (slug) return slug;
  }

  if (options.userPromptOnly) return '';

  const norm = raw.replace(/\\/g, '/');
  if (norm.includes('/.gemini/config/') || norm.includes('/brain/') || /\/SKILL\.md$/i.test(norm)) {
    return '';
  }
  if (/\.hyperframes-studio/i.test(norm)) {
    return 'hyperframes-studio';
  }

  const containerMatch = norm.match(
    /(?:^|\/)(?:projetos|pojetos(?:\s+pc)?|projects|repos|workspaces?|scratch|downloads)\/([^/"':\n?#]+)/i
  );
  if (containerMatch) {
    const candidate = containerMatch[1].trim();
    if (!candidate.startsWith('.') && !/\.[a-z0-9]{1,5}$/i.test(candidate)) {
      const slug = slugifyProjectName(candidate);
      if (slug) return slug;
    }
  }
  return '';
}

export function findAppDataDir() {
  const dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (dataDir) {
    for (let d = dataDir; d !== dirname(d); d = dirname(d)) {
      if (basename(d) === 'sidecar_data') {
        const candidate = dirname(d);
        if (existsSync(join(candidate, 'brain'))) return candidate;
      }
    }
  }
  const fallback = join(homedir(), '.gemini', 'antigravity');
  return existsSync(join(fallback, 'brain')) ? fallback : null;
}

export function resolveCompactTranscriptPath(transcriptPath) {
  if (!transcriptPath) return '';
  if (basename(transcriptPath) === 'transcript_full.jsonl') {
    const compact = join(dirname(transcriptPath), 'transcript.jsonl');
    if (existsSync(compact)) return compact;
  }
  return transcriptPath;
}

function mergeConversationHookState(existing, incoming) {
  if (!existing) return incoming;
  if (!incoming) return existing;
  const newer = (incoming.updatedAt || 0) >= (existing.updatedAt || 0) ? incoming : existing;
  const older = newer === incoming ? existing : incoming;

  const delegMap = new Map();
  for (const d of [...(older.delegations || []), ...(newer.delegations || [])]) {
    if (!d) continue;
    const key = `${d.stepIdx ?? ''}|${d.toolName || 'invoke_subagent'}|${d.typeName || ''}|${d.role || ''}`;
    delegMap.set(key, d);
  }

  const durMap = new Map();
  for (const item of [...(older.invocationDurationsMs || []), ...(newer.invocationDurationsMs || [])]) {
    if (!item) continue;
    const key = `${item.initialNumSteps ?? ''}|${item.invocationNum ?? ''}|${item.at ?? ''}`;
    durMap.set(key, item);
  }

  const definedMap = new Map();
  for (const ds of [...(older.definedSubagents || []), ...(newer.definedSubagents || [])]) {
    if (ds?.name) definedMap.set(ds.name, ds);
  }

  return {
    ...older,
    ...newer,
    invocationNum: Math.max(Number(older.invocationNum) || 0, Number(newer.invocationNum) || 0),
    delegations: [...delegMap.values()].slice(-100),
    invocationDurationsMs: [...durMap.values()].slice(-120),
    definedSubagents: [...definedMap.values()].slice(-50),
  };
}

export function readTelemetryState(appDataDir, useGlobalFallback = true) {
  const merged = { version: 2, updatedAt: 0, conversations: {} };

  const legacyCandidates = [
    appDataDir ? join(appDataDir, 'scratch', 'telemetry_state.json') : '',
    useGlobalFallback ? join(homedir(), '.gemini', 'antigravity', 'scratch', 'telemetry_state.json') : '',
  ].filter(Boolean);

  for (const p of [...new Set(legacyCandidates)]) {
    try {
      if (!existsSync(p)) continue;
      const parsed = JSON.parse(readFileSync(p, 'utf-8'));
      if (parsed && typeof parsed === 'object' && parsed.conversations) {
        for (const [id, conv] of Object.entries(parsed.conversations)) {
          merged.conversations[id] = mergeConversationHookState(merged.conversations[id], conv);
        }
        merged.updatedAt = Math.max(merged.updatedAt, Number(parsed.updatedAt) || 0);
      }
    } catch {
      // ignore transient lock
    }
  }

  const dirCandidates = [
    process.env.HARNESS_TELEMETRY_DIR || '',
    appDataDir ? join(appDataDir, 'scratch', 'telemetry_state') : '',
    useGlobalFallback ? join(homedir(), '.gemini', 'antigravity', 'scratch', 'telemetry_state') : '',
  ].filter(Boolean);

  for (const dir of [...new Set(dirCandidates)]) {
    try {
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(readFileSync(join(dir, file), 'utf-8'));
          const id = parsed?.conversationId || file.replace(/\.json$/, '');
          if (id && parsed && typeof parsed === 'object') {
            merged.conversations[id] = mergeConversationHookState(merged.conversations[id], parsed);
            merged.updatedAt = Math.max(merged.updatedAt, Number(parsed.updatedAt) || 0);
          }
        } catch {
          // ignore transient file lock
        }
      }
    } catch {
      // ignore inaccessible state dir
    }
  }

  return merged;
}

export function readConfiguredRoster(configDir = join(homedir(), '.gemini', 'config'), extraDefined = []) {
  const pluginsDir = join(configDir, 'plugins');
  const roster = [];
  const seen = new Set();

  try {
    if (existsSync(pluginsDir)) {
      for (const pluginName of readdirSync(pluginsDir)) {
        const agentsDir = join(pluginsDir, pluginName, 'agents');
        try {
          if (!existsSync(agentsDir)) continue;
          for (const file of readdirSync(agentsDir)) {
            if (!file.endsWith('.md')) continue;
            const raw = readFileSync(join(agentsDir, file), 'utf-8');
            const nameMatch = raw.match(/^name:\s*(.+)$/m);
            const toolsMatch = raw.match(/^tools:\s*\[(.+)\]$/m);
            const name = nameMatch ? nameMatch[1].trim() : file.replace(/\.md$/, '');
            if (seen.has(name)) continue;
            seen.add(name);
            roster.push({
              name,
              kind: 'plugin',
              plugin: pluginName,
              defaultModel: 'inherit',
              tools: toolsMatch ? toolsMatch[1].trim() : 'default',
            });
          }
        } catch {
          // ignore inaccessible plugin agents dir
        }
      }
    }
  } catch {
    // fallback if plugins dir is inaccessible
  }

  for (const b of BUILTIN_SUBAGENTS) {
    if (!seen.has(b.name)) {
      seen.add(b.name);
      roster.push(b);
    }
  }

  for (const d of extraDefined) {
    if (d?.name && !seen.has(d.name)) {
      seen.add(d.name);
      roster.push({
        name: d.name,
        kind: 'defined',
        defaultModel: 'inherit',
        tools: d.description || 'Dynamic subagent',
      });
    }
  }

  return roster;
}

export function readInstalledSkills(configDir = join(homedir(), '.gemini', 'config')) {
  const skillsMap = new Map();
  const scanSkillsDir = (dir, source) => {
    try {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir)) {
        const skillFile = join(dir, entry, 'SKILL.md');
        if (existsSync(skillFile) && !skillsMap.has(entry)) {
          skillsMap.set(entry, { name: entry, source });
        }
      }
    } catch {
      // ignore inaccessible skills dir
    }
  };

  scanSkillsDir(join(configDir, 'skills'), 'global');

  const pluginsDir = join(configDir, 'plugins');
  try {
    if (existsSync(pluginsDir)) {
      for (const pluginName of readdirSync(pluginsDir)) {
        scanSkillsDir(join(pluginsDir, pluginName, 'skills'), pluginName);
      }
    }
  } catch {
    // ignore inaccessible plugins dir
  }

  return [...skillsMap.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function emptyBucket(id, label, role, model) {
  return {
    id,
    label,
    role,
    model,
    status: 'STANDBY',
    currentTool: '',
    turns: 0,
    delegatedCalls: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    measuredOutputTokens: 0,
    measuredContextTokens: 0,
    measuredDurationSec: 0,
    lastDurationSec: 0,
    lastOutputTokSec: 0,
    lastTotalTokSec: 0,
    avgOutputTokSec: 0,
    avgTotalTokSec: 0,
    peakOutputTokSec: 0,
    lastActivity: '',
    lastTool: '',
    lastStepAt: 0,
    instances: [],
  };
}

function finalizeBucket(b) {
  b.totalTokens = b.inputTokens + b.cacheReadTokens + b.outputTokens;
  b.avgOutputTokSec = b.measuredDurationSec > 0
    ? Number((b.measuredOutputTokens / b.measuredDurationSec).toFixed(1))
    : 0;
  b.avgTotalTokSec = b.measuredDurationSec > 0
    ? Number((b.measuredContextTokens / b.measuredDurationSec).toFixed(1))
    : 0;
  b.measuredDurationSec = Number(b.measuredDurationSec.toFixed(2));
  b.lastDurationSec = Number(b.lastDurationSec.toFixed(2));
  b.lastOutputTokSec = Number(b.lastOutputTokSec.toFixed(1));
  b.lastTotalTokSec = Number(b.lastTotalTokSec.toFixed(1));
  b.peakOutputTokSec = Number(b.peakOutputTokSec.toFixed(1));
  return b;
}

function computeTotalsFromBuckets(agents) {
  const totals = agents.reduce(
    (acc, a) => {
      acc.turns += a.turns;
      acc.inputTokens += a.inputTokens;
      acc.cacheReadTokens += a.cacheReadTokens;
      acc.outputTokens += a.outputTokens;
      acc.totalTokens += a.totalTokens;
      acc.measuredOutputTokens += a.measuredOutputTokens;
      acc.measuredContextTokens += a.measuredContextTokens;
      acc.measuredDurationSec += a.measuredDurationSec;
      return acc;
    },
    {
      turns: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      measuredOutputTokens: 0,
      measuredContextTokens: 0,
      measuredDurationSec: 0,
    }
  );

  const totalRead = totals.inputTokens + totals.cacheReadTokens;
  totals.cacheHitRatePct = totalRead > 0 ? Number(((totals.cacheReadTokens / totalRead) * 100).toFixed(1)) : 0;
  totals.avgOutputTokSec = totals.measuredDurationSec > 0
    ? Number((totals.measuredOutputTokens / totals.measuredDurationSec).toFixed(1))
    : 0;
  totals.avgTotalTokSec = totals.measuredDurationSec > 0
    ? Number((totals.measuredContextTokens / totals.measuredDurationSec).toFixed(1))
    : 0;
  totals.measuredDurationSec = Number(totals.measuredDurationSec.toFixed(2));
  return totals;
}

function parseModelSelection(text, currentModel) {
  const m = String(text || '').match(/`Model Selection` from .*? to ([^.\n<]+)/i);
  return m ? m[1].trim() : currentModel;
}

function parseTimestampMs(iso) {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function uriToFsPath(uriOrPath) {
  const raw = String(uriOrPath || '').trim();
  if (!raw) return '';
  if (raw.startsWith('file://')) {
    try {
      return fileURLToPath(raw);
    } catch {
      return '';
    }
  }
  return raw;
}

function parseCreatedSubagentFromContent(content) {
  const txt = String(content || '');
  if (!txt.includes('Created the following subagent:') || !txt.includes('conversationId')) {
    return null;
  }

  const jsonStart = txt.indexOf('{');
  const jsonEnd = txt.lastIndexOf('}');
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const obj = JSON.parse(txt.slice(jsonStart, jsonEnd + 1));
      if (obj?.conversationId) {
        return {
          conversationId: String(obj.conversationId).trim(),
          logPath: uriToFsPath(obj.logAbsoluteUri || ''),
        };
      }
    } catch {
      // fallback to regex if truncated
    }
  }

  const convMatch = txt.match(/"conversationId"\s*:\s*"([^"]+)"/);
  if (!convMatch) return null;
  const uriMatch = txt.match(/"logAbsoluteUri"\s*:\s*"([^"]+)"/);
  return {
    conversationId: convMatch[1].trim(),
    logPath: uriMatch ? uriToFsPath(uriMatch[1]) : '',
  };
}

function resolveStepDurationSec(steps, index, fileMtimeMs, hookDurationByStep) {
  const step = steps[index];
  const stepIdx = step.step_index;
  const hookDur = hookDurationByStep.get(stepIdx) ?? hookDurationByStep.get(stepIdx - 1);
  if (hookDur != null) {
    return { sec: Math.max(MIN_STEP_SEC, hookDur / 1000), source: 'hook' };
  }

  const startMs = parseTimestampMs(step.created_at);
  if (!startMs) return { sec: 0, source: 'unmeasured' };

  const next = steps[index + 1];
  if (next) {
    const nextMs = parseTimestampMs(next.created_at);
    if (nextMs > startMs && next.type !== 'USER_INPUT') {
      const delta = (nextMs - startMs) / 1000;
      if (delta <= MAX_MEASURED_GAP_SEC) {
        return { sec: Math.max(MIN_STEP_SEC, delta), source: 'step_delta' };
      }
    }
    return { sec: 0, source: 'unmeasured' };
  }

  if (fileMtimeMs > startMs) {
    const delta = (fileMtimeMs - startMs) / 1000;
    if (delta <= 60) {
      return { sec: Math.max(MIN_STEP_SEC, delta), source: 'mtime' };
    }
  }
  return { sec: 0, source: 'unmeasured' };
}

function detectUsesPlanExecute(steps, initialSelectedModel) {
  if (/orchestrator/i.test(initialSelectedModel || '')) return true;
  let phase = 'Planner';
  const phaseModels = { Planner: new Set(), Executor: new Set() };

  for (const step of steps) {
    if (step.type === 'SYSTEM_MESSAGE') {
      const txt = String(step.content || '');
      if (txt.includes('Plan mode is off')) return true;
      if (txt.includes('Plan mode is on') || txt.includes('enter_plan_mode')) return true;
    } else if (step.type === 'PLANNER_RESPONSE') {
      if (step.model) phaseModels[phase].add(String(step.model).trim());
      const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      for (const tc of calls) {
        if (tc?.name === 'exit_plan_mode' || tc?.name === 'enter_plan_mode') {
          return true;
        }
      }
    } else if (step.type === 'USER_INPUT') {
      phase = 'Planner';
    }
  }

  return phaseModels.Planner.size > 0 && phaseModels.Executor.size > 0;
}

export function analyzeTranscript(transcriptPath, hookConvState = null, roster = [], options = {}) {
  const effectivePath = resolveCompactTranscriptPath(transcriptPath);
  let raw;
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(effectivePath).mtimeMs;
    raw = readFileSync(effectivePath, 'utf-8');
  } catch (err) {
    return { error: err?.message || 'Unable to read transcript', found: false };
  }

  const now = options.nowMs ?? Date.now();
  const steps = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') steps.push(parsed);
    } catch {
      // Ignore partial final line
    }
  }

  const hookDurationByStep = new Map();
  if (Array.isArray(hookConvState?.invocationDurationsMs)) {
    for (const item of hookConvState.invocationDurationsMs) {
      if (Number.isFinite(item?.initialNumSteps) && Number.isFinite(item?.durationMs)) {
        hookDurationByStep.set(item.initialNumSteps, item.durationMs);
      }
    }
  }

  let selectedModel = 'Default';
  for (const s of steps) {
    if (s.type === 'USER_INPUT') {
      selectedModel = parseModelSelection(s.content, selectedModel);
    }
  }

  const usesPlanExecute = detectUsesPlanExecute(steps, selectedModel);
  selectedModel = 'Default';
  let currentPhase = 'Planner';
  let latestObservedModel = '';

  const selfIdMatch = String(effectivePath).match(/brain[/\\]([a-f0-9-]{8,})[/\\]/i);
  const selfConvId = hookConvState?.conversationId || (selfIdMatch ? selfIdMatch[1] : '');
  const buckets = new Map();
  const delegations = [];
  const pendingSubagentCalls = [];
  const childLinks = [];
  const childLinkIds = new Set();
  const sentMessages = [];
  const definedSubagents = [];
  const recentTurns = [];

  let compactCount = 0;
  let turnsSinceCompact = 0;
  let netTokensSinceCompact = 0;
  let currentContextWindow = 0;
  let peakContextWindow = 0;
  let hasUserInput = false;

  const skillsRead = {};
  const toolCounts = {};
  const projectVotes = {};
  let currentTurnEdits = {};
  const maxEditsInSingleUserTurn = {};
  const errorTurnEdits = {};
  let turnHadError = false;
  let transcriptErrorCount = 0;
  let directReadFiles = 0;
  let directReadsInCurrentEpoch = 0;
  let maxDirectReadsInEpoch = 0;
  let totalEdits = 0;
  let verifiedEdits = 0;
  let unverifiedEdits = 0;
  let pendingEditsCount = 0;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.type === 'USER_INPUT') {
      hasUserInput = true;
      selectedModel = parseModelSelection(step.content, selectedModel);
      currentPhase = 'Planner';
      currentTurnEdits = {};
      turnHadError = false;
      const ghSlug = extractProjectCandidateFromText(step.content, { userPromptOnly: true });
      if (ghSlug) {
        projectVotes[ghSlug] = (projectVotes[ghSlug] || 0) + 5;
      }
      if (pendingEditsCount > 0) {
        unverifiedEdits += pendingEditsCount;
        pendingEditsCount = 0;
      }
      continue;
    }

    if (step.type === 'CHECKPOINT') {
      compactCount += 1;
      turnsSinceCompact = 0;
      netTokensSinceCompact = 0;
      directReadsInCurrentEpoch = 0;
      currentTurnEdits = {};
      turnHadError = false;
      continue;
    }

    if (step.type === 'SYSTEM_MESSAGE') {
      const txt = String(step.content || '');
      if (txt.includes('Plan mode is off')) {
        currentPhase = 'Executor';
      } else if (txt.includes('Plan mode is on') || txt.includes('enter_plan_mode')) {
        currentPhase = 'Planner';
      }

      const senderMatch = txt.match(/sender=([a-f0-9-]{8,})(?!\/task-)(?:\s|$)/i);
      if (senderMatch && senderMatch[1] !== 'system' && senderMatch[1] !== selfConvId) {
        const senderId = senderMatch[1];
        if (!childLinkIds.has(senderId)) {
          const unpairedIdx = pendingSubagentCalls.findIndex((c) => !c.childConversationId);
          if (unpairedIdx >= 0) {
            const [unpaired] = pendingSubagentCalls.splice(unpairedIdx, 1);
            unpaired.childConversationId = senderId;
            childLinkIds.add(senderId);
            childLinks.push({ ...unpaired, isCreationEdge: true });
          }
        }
      }
      continue;
    }

    if (step.type === 'GENERIC') {
      const created = parseCreatedSubagentFromContent(step.content);
      if (created?.conversationId && !childLinkIds.has(created.conversationId)) {
        const unpaired = pendingSubagentCalls.shift();
        const link = unpaired
          ? {
              ...unpaired,
              childConversationId: created.conversationId,
              childTranscriptPath: resolveCompactTranscriptPath(created.logPath),
              isCreationEdge: true,
            }
          : {
              stepIndex: step.step_index,
              at: step.created_at || '',
              toolName: 'invoke_subagent',
              typeName: 'subagent',
              role: 'Subagente Delegado',
              model: 'inherit',
              workspace: 'inherit',
              childConversationId: created.conversationId,
              childTranscriptPath: resolveCompactTranscriptPath(created.logPath),
              isCreationEdge: true,
            };
        childLinkIds.add(created.conversationId);
        childLinks.push(link);
      } else {
        const gTxt = String(step.content || '');
        const hasToolErr =
          /"status"\s*:\s*"error"/i.test(gTxt)
          || /Command exited with code [1-9]\d*/i.test(gTxt)
          || /\b(?:EPERM|ENOENT|Target not found|not found in file)\b|^(?:Error|TypeError|SyntaxError|ReferenceError):/m.test(gTxt);
        if (hasToolErr) {
          transcriptErrorCount += 1;
          turnHadError = true;
        }
      }
      continue;
    }

    if (step.type !== 'PLANNER_RESPONSE') continue;

    const stepModelRaw = step.model ? String(step.model).trim() : '';
    const hookModelRaw = hookConvState?.modelName && hookConvState.modelName !== 'auto'
      ? String(hookConvState.modelName).trim()
      : '';
    const effectiveModel = stepModelRaw || hookModelRaw || selectedModel;
    if (stepModelRaw) latestObservedModel = stepModelRaw;

    const agentId = usesPlanExecute ? `orchestrator-${currentPhase.toLowerCase()}` : 'main-agent';
    const agentLabel = usesPlanExecute ? `Orquestrador (${currentPhase})` : 'Agente Principal';
    const roleDesc = currentPhase === 'Planner' ? 'Arquitetura, Plano & Orquestração' : 'Execução & Validação';

    if (!buckets.has(agentId)) {
      buckets.set(agentId, emptyBucket(agentId, agentLabel, roleDesc, effectiveModel));
    }
    const bucket = buckets.get(agentId);
    bucket.model = effectiveModel;

    const inTok = Number(step.input_tokens) || 0;
    const cacheTok = Number(step.cache_read_tokens) || 0;
    const outTok = Number(step.output_tokens) || 0;
    const stepTotalTok = inTok + cacheTok + outTok;

    const stepContextWin = inTok + cacheTok;
    if (stepContextWin > 0) {
      currentContextWindow = stepContextWin;
      if (stepContextWin > peakContextWindow) peakContextWindow = stepContextWin;
    }
    turnsSinceCompact += 1;
    netTokensSinceCompact += inTok + outTok;

    const { sec: durSec, source: durSource } = resolveStepDurationSec(steps, i, mtimeMs, hookDurationByStep);
    const outTokSec = durSec > 0 ? outTok / durSec : 0;
    const totalTokSec = durSec > 0 ? stepTotalTok / durSec : 0;

    bucket.turns += 1;
    bucket.inputTokens += inTok;
    bucket.cacheReadTokens += cacheTok;
    bucket.outputTokens += outTok;
    bucket.lastStepAt = parseTimestampMs(step.created_at);

    if (durSec > 0) {
      bucket.measuredDurationSec += durSec;
      bucket.measuredOutputTokens += outTok;
      bucket.measuredContextTokens += stepTotalTok;
      bucket.lastDurationSec = durSec;
      bucket.lastOutputTokSec = outTokSec;
      bucket.lastTotalTokSec = totalTokSec;
      if (outTokSec > bucket.peakOutputTokSec) bucket.peakOutputTokSec = outTokSec;
    }

    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    const toolNames = calls.map((c) => c?.name).filter(Boolean);
    bucket.lastTool = toolNames.length ? toolNames.join(', ') : 'Resposta final';
    bucket.lastActivity = `Step #${step.step_index}: ${bucket.lastTool}`;

    for (const tc of calls) {
      const tcName = tc?.name ? String(tc.name) : '';
      if (tcName) {
        toolCounts[tcName] = (toolCounts[tcName] || 0) + 1;
      }
      const args = tc?.args || {};
      if (tcName === 'read_file') {
        const readPath = unquote(args.Path || '');
        const skillMatch = readPath.match(/(?:^|[\\/])skills[\\/]([^\\/]+)[\\/]SKILL\.md$/i);
        if (skillMatch) {
          const sk = skillMatch[1];
          skillsRead[sk] = (skillsRead[sk] || 0) + 1;
        } else if (readPath) {
          const pSlug = extractProjectCandidateFromText(readPath);
          if (pSlug) projectVotes[pSlug] = (projectVotes[pSlug] || 0) + 1;
          if (!isMediaReadPath(readPath)) {
            directReadFiles += 1;
            directReadsInCurrentEpoch += 1;
            if (directReadsInCurrentEpoch > maxDirectReadsInEpoch) {
              maxDirectReadsInEpoch = directReadsInCurrentEpoch;
            }
          }
        }
      } else if (tcName === 'edit_file' || tcName === 'write_file') {
        const rawTarget = unquote(args.Path || args.TargetFile || '');
        const pSlug = extractProjectCandidateFromText(rawTarget);
        if (pSlug) projectVotes[pSlug] = (projectVotes[pSlug] || 0) + 2;
        if (isVerifiableEditPath(rawTarget)) {
          totalEdits += 1;
          pendingEditsCount += 1;
        }
        const shortTarget = rawTarget ? formatSanitizedShortPath(rawTarget) : '';
        if (shortTarget) {
          currentTurnEdits[shortTarget] = (currentTurnEdits[shortTarget] || 0) + 1;
          maxEditsInSingleUserTurn[shortTarget] = Math.max(
            maxEditsInSingleUserTurn[shortTarget] || 0,
            currentTurnEdits[shortTarget]
          );
          if (turnHadError) {
            errorTurnEdits[shortTarget] = (errorTurnEdits[shortTarget] || 0) + 1;
          }
        }
      } else if (tcName === 'run_command') {
        if (pendingEditsCount > 0) {
          verifiedEdits += pendingEditsCount;
          pendingEditsCount = 0;
        }
      }
      if (tc?.name === 'invoke_subagent') {
        const subType = unquote(args.TypeName || 'self') || 'self';
        const subRole = unquote(args.Role || '');
        const subModel = unquote(args.Model || 'inherit') || 'inherit';
        const subWorkspace = unquote(args.Workspace || 'inherit') || 'inherit';
        const deleg = {
          stepIndex: step.step_index,
          at: step.created_at || '',
          toolName: 'invoke_subagent',
          typeName: subType,
          role: subRole,
          model: subModel,
          workspace: subWorkspace,
        };
        delegations.push(deleg);
        pendingSubagentCalls.push({ ...deleg, childConversationId: '', childTranscriptPath: '' });

        if (!buckets.has(subType)) {
          buckets.set(subType, emptyBucket(subType, subType, subRole || 'Subagente Delegado', subModel));
        }
        const subB = buckets.get(subType);
        subB.delegatedCalls += 1;
        subB.model = subModel === 'inherit' ? `${effectiveModel} (inherit)` : subModel;
        subB.lastActivity = `Delegado no Step #${step.step_index} (${subRole || subType})`;
        subB.lastStepAt = Math.max(subB.lastStepAt, parseTimestampMs(step.created_at));
      } else if (tc?.name === 'swarm' && unquote(args.action) === 'add') {
        const subType = unquote(args.name || 'swarm-worker') || 'swarm-worker';
        const subModel = unquote(args.model || 'inherit') || 'inherit';
        const subWorkspace = unquote(args.workspace || 'inherit') || 'inherit';
        const count = Number(args.n) || (Array.isArray(args.tasks) ? args.tasks.length : 1) || 1;
        const deleg = {
          stepIndex: step.step_index,
          at: step.created_at || '',
          toolName: 'swarm',
          typeName: subType,
          role: 'Swarm Worker',
          model: subModel,
          workspace: subWorkspace,
          count,
        };
        delegations.push(deleg);
        if (!buckets.has(subType)) {
          buckets.set(subType, emptyBucket(subType, subType, 'Swarm Worker', subModel));
        }
        const subB = buckets.get(subType);
        subB.delegatedCalls += count;
        subB.model = subModel === 'inherit' ? `${effectiveModel} (inherit)` : subModel;
        subB.lastActivity = `Swarm no Step #${step.step_index} (${count} worker${count > 1 ? 's' : ''})`;
        subB.lastStepAt = Math.max(subB.lastStepAt, parseTimestampMs(step.created_at));
      } else if (tc?.name === 'run_workflow') {
        const desc = unquote(args.Description || 'Workflow') || 'Workflow';
        delegations.push({
          stepIndex: step.step_index,
          at: step.created_at || '',
          toolName: 'run_workflow',
          typeName: 'workflow',
          role: desc,
          model: 'workflow',
          workspace: 'inherit',
        });
        if (!buckets.has('workflow')) {
          buckets.set('workflow', emptyBucket('workflow', 'workflow', desc, 'run_workflow'));
        }
        const wfB = buckets.get('workflow');
        wfB.delegatedCalls += 1;
        wfB.lastActivity = `Workflow no Step #${step.step_index}: ${desc}`;
        wfB.lastStepAt = Math.max(wfB.lastStepAt, parseTimestampMs(step.created_at));
      } else if (tc?.name === 'define_subagent') {
        const defName = unquote(args.Name || '');
        if (defName) {
          definedSubagents.push({
            name: defName,
            description: unquote(args.Description || ''),
          });
        }
      } else if (tc?.name === 'send_message') {
        const recipient = unquote(args.Recipient || '');
        if (recipient) {
          sentMessages.push({
            stepIndex: step.step_index,
            at: step.created_at || '',
            recipient,
          });
        }
      } else if (tc?.name === 'exit_plan_mode') {
        currentPhase = 'Executor';
      } else if (tc?.name === 'enter_plan_mode') {
        currentPhase = 'Planner';
      }
    }

    recentTurns.push({
      stepIndex: step.step_index,
      createdAt: step.created_at || '',
      agentId,
      agentLabel,
      model: effectiveModel,
      inputTokens: inTok,
      cacheReadTokens: cacheTok,
      outputTokens: outTok,
      totalTokens: stepTotalTok,
      durationSec: Number(durSec.toFixed(2)),
      durationSource: durSource,
      outputTokSec: Number(outTokSec.toFixed(1)),
      totalTokSec: Number(totalTokSec.toFixed(1)),
      tools: toolNames,
      isSubagent: false,
    });
  }

  const lastStep = steps[steps.length - 1];
  const hookUpdatedAgoMs = hookConvState?.updatedAt ? now - hookConvState.updatedAt : Infinity;
  const transcriptUpdatedAgoMs = mtimeMs ? now - mtimeMs : Infinity;
  const isConvLive =
    hookConvState?.status === 'ACTIVE' && hookUpdatedAgoMs < HOOK_LIVE_TTL_MS
      ? true
      : (lastStep?.type === 'PLANNER_RESPONSE' && Array.isArray(lastStep?.tool_calls) && lastStep.tool_calls.length > 0 && transcriptUpdatedAgoMs < ACTIVE_THRESHOLD_MS)
        || (lastStep?.type === 'GENERIC' && transcriptUpdatedAgoMs < ACTIVE_THRESHOLD_MS);

  const lastTurn = recentTurns[recentTurns.length - 1];
  for (const [id, b] of buckets.entries()) {
    if (isConvLive && lastTurn && lastTurn.agentId === id) {
      b.status = 'ACTIVE';
      b.currentTool = hookConvState?.currentTool || b.lastTool || '';
    } else if (b.turns > 0 || b.delegatedCalls > 0) {
      b.status = 'IDLE';
    }
    finalizeBucket(b);
  }

  if (Array.isArray(hookConvState?.delegations)) {
    for (const d of hookConvState.delegations) {
      if (!d?.typeName) continue;
      if (!buckets.has(d.typeName)) {
        const b = emptyBucket(
          d.typeName,
          d.typeName,
          d.role || 'Subagente Delegado',
          d.model === 'inherit' ? `${selectedModel} (inherit)` : d.model
        );
        b.delegatedCalls = d.count || 1;
        b.status = now - d.at < 30000 ? 'ACTIVE' : 'IDLE';
        b.lastActivity = `Delegado (${d.role || d.typeName})`;
        buckets.set(d.typeName, finalizeBucket(b));
      }
    }
  }

  const selfTotals = computeTotalsFromBuckets([...buckets.values()]);
  selfTotals.latestOutputTokSec = lastTurn?.outputTokSec || 0;
  selfTotals.latestTotalTokSec = lastTurn?.totalTokSec || 0;

  if (!options.skipStandby) {
    for (const r of roster) {
      if (!buckets.has(r.name)) {
        const b = emptyBucket(
          r.name,
          r.name,
          r.tools,
          r.defaultModel === 'inherit' ? `${selectedModel} (inherit)` : r.defaultModel
        );
        b.status = 'STANDBY';
        buckets.set(r.name, finalizeBucket(b));
      }
    }
  }

  if (pendingEditsCount > 0) {
    unverifiedEdits += pendingEditsCount;
    pendingEditsCount = 0;
  }

  const toolErrors = Math.max(transcriptErrorCount, Number(hookConvState?.toolErrorsCount || 0));
  const hookEditsUnverified = Number(hookConvState?.editsSinceVerify || 0);
  if (totalEdits === 0 && hookEditsUnverified > 0) {
    totalEdits = Math.max(hookEditsUnverified, Number(hookConvState?.editsCount || 0));
    unverifiedEdits = hookEditsUnverified;
    verifiedEdits = Math.max(0, totalEdits - unverifiedEdits);
  }
  const verificationRatePct = totalEdits > 0
    ? Number(((verifiedEdits / totalEdits) * 100).toFixed(1))
    : 100;
  const retryHotspots = Object.entries(maxEditsInSingleUserTurn)
    .filter(([file, edits]) => edits >= 4 || ((errorTurnEdits[file] || 0) >= 2 && edits >= 3))
    .map(([file, edits]) => ({ file, edits }))
    .sort((a, b) => b.edits - a.edits);

  const agents = [...buckets.values()];
  const totals = computeTotalsFromBuckets(agents);
  totals.latestOutputTokSec = lastTurn?.outputTokSec || 0;
  totals.latestTotalTokSec = lastTurn?.totalTokSec || 0;

  return {
    found: true,
    transcriptPath: effectivePath,
    mtimeMs,
    selectedModel: selectedModel !== 'Default' ? selectedModel : (latestObservedModel || 'Default'),
    latestObservedModel,
    currentPhase,
    usesPlanExecute,
    hasUserInput,
    isLive: Boolean(isConvLive),
    isSelfLive: Boolean(isConvLive),
    hookState: hookConvState || null,
    selfTotals,
    totals,
    contextHealth: {
      currentContextWindow,
      peakContextWindow,
      compactCount,
      turnsSinceCompact,
      netTokensSinceCompact,
    },
    diagnostics: {
      skillsRead,
      toolCounts,
      toolErrors,
      directReadFiles,
      maxDirectReadsInEpoch,
      inferredProject: (Object.entries(projectVotes).sort((a, b) => b[1] - a[1])[0] || [''])[0],
      editsByFile: maxEditsInSingleUserTurn,
      errorTurnEdits,
      editCycles: {
        totalEdits,
        verifiedEdits,
        unverifiedEdits,
        verificationRatePct,
      },
      retryHotspots,
    },
    bucketsMap: buckets,
    agents,
    delegations,
    childLinks,
    sentMessages,
    definedSubagents,
    selfRecentTurns: [...recentTurns],
    recentTurns: recentTurns.slice(-40).reverse(),
  };
}

function formatChildInstanceLabel(typeName, role) {
  return role && role !== typeName ? `${typeName} · ${role}` : typeName;
}

function resolveTranscriptPathForId(id, appDataDir, hookConvState) {
  if (appDataDir) {
    const tp = join(appDataDir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(tp)) return tp;
  }
  const hookTp = hookConvState?.compactTranscriptPath || hookConvState?.transcriptPath || '';
  if (hookTp) {
    const resolved = resolveCompactTranscriptPath(hookTp);
    if (existsSync(resolved)) return resolved;
  }
  return '';
}

function summarizeChildMetrics(childParsed, childHook, fallbackModel, link, nowMs) {
  const hookLive = Boolean(childHook?.status === 'ACTIVE' && (nowMs - (childHook.updatedAt || 0) < HOOK_LIVE_TTL_MS));
  const status = (hookLive || childParsed?.isSelfLive) ? 'ACTIVE' : 'IDLE';
  const hookModel = childHook?.modelName && childHook.modelName !== 'auto' ? String(childHook.modelName).trim() : '';

  if (childParsed?.found) {
    const st = childParsed.selfTotals;
    const realModel = childParsed.latestObservedModel || hookModel || (link.model === 'inherit' ? fallbackModel : link.model);
    const selfBuckets = [...childParsed.bucketsMap.values()].filter((b) => b.turns > 0);
    const lastBucket = selfBuckets.sort((a, b) => (b.lastStepAt || 0) - (a.lastStepAt || 0))[0];
    return {
      status,
      currentTool: childHook?.currentTool || (status === 'ACTIVE' ? lastBucket?.lastTool || '' : ''),
      model: realModel,
      turns: st.turns,
      inputTokens: st.inputTokens,
      cacheReadTokens: st.cacheReadTokens,
      outputTokens: st.outputTokens,
      totalTokens: st.totalTokens,
      measuredOutputTokens: st.measuredOutputTokens,
      measuredContextTokens: st.measuredContextTokens,
      measuredDurationSec: st.measuredDurationSec,
      avgOutputTokSec: st.avgOutputTokSec,
      avgTotalTokSec: st.avgTotalTokSec,
      peakOutputTokSec: selfBuckets.reduce((m, b) => Math.max(m, b.peakOutputTokSec || 0), 0),
      lastDurationSec: lastBucket?.lastDurationSec || 0,
      lastOutputTokSec: lastBucket?.lastOutputTokSec || 0,
      lastTotalTokSec: lastBucket?.lastTotalTokSec || 0,
      lastStepAt: lastBucket?.lastStepAt || childParsed.mtimeMs || childHook?.updatedAt || 0,
      lastTool: childHook?.currentTool || lastBucket?.lastTool || '',
      lastActivity: status === 'ACTIVE' && childHook?.currentTool
        ? `Executando: ${childHook.currentTool}`
        : (lastBucket?.lastActivity || `${st.turns} turnos`),
      mtimeMs: childParsed.mtimeMs || 0,
      recentTurns: childParsed.selfRecentTurns || [],
    };
  }

  const durations = Array.isArray(childHook?.invocationDurationsMs) ? childHook.invocationDurationsMs : [];
  const turns = Math.max(Number(childHook?.invocationNum) || 0, durations.length);
  const measuredDurationSec = Number((durations.reduce((s, d) => s + (Number(d?.durationMs) || 0), 0) / 1000).toFixed(2));
  const realModel = hookModel || (link.model === 'inherit' ? fallbackModel : link.model);
  return {
    status,
    currentTool: childHook?.currentTool || '',
    model: realModel,
    turns,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    measuredOutputTokens: 0,
    measuredContextTokens: 0,
    measuredDurationSec,
    avgOutputTokSec: 0,
    avgTotalTokSec: 0,
    peakOutputTokSec: 0,
    lastDurationSec: durations.length ? Number(((durations[durations.length - 1].durationMs || 0) / 1000).toFixed(2)) : 0,
    lastOutputTokSec: 0,
    lastTotalTokSec: 0,
    lastStepAt: childHook?.updatedAt || 0,
    lastTool: childHook?.currentTool || '',
    lastActivity: status === 'ACTIVE' && childHook?.currentTool
      ? `Executando: ${childHook.currentTool}`
      : (turns > 0 ? `${turns} invocações via hook` : 'Sem acesso ao transcript filho'),
    mtimeMs: childHook?.updatedAt || 0,
    recentTurns: [],
  };
}

function mergeCountMap(target, source) {
  if (!source || typeof source !== 'object') return;
  for (const [k, v] of Object.entries(source)) {
    target[k] = (target[k] || 0) + (Number(v) || 0);
  }
}

function mergeMaxMap(target, source) {
  if (!source || typeof source !== 'object') return;
  for (const [k, v] of Object.entries(source)) {
    target[k] = Math.max(target[k] || 0, Number(v) || 0);
  }
}

function buildRootConversation(rootId, parsedById, hookState, roster, appDataDir, nowMs) {
  const rootParsed = parsedById.get(rootId);
  if (!rootParsed || !rootParsed.found) return null;

  const buckets = new Map();
  for (const [id, b] of rootParsed.bucketsMap.entries()) {
    buckets.set(id, { ...b, instances: [...(b.instances || [])] });
  }

  const skillsRead = {};
  mergeCountMap(skillsRead, rootParsed.diagnostics?.skillsRead);
  const toolCounts = {};
  mergeCountMap(toolCounts, rootParsed.diagnostics?.toolCounts);
  const editsByFile = {};
  mergeMaxMap(editsByFile, rootParsed.diagnostics?.editsByFile);
  const errorTurnEdits = {};
  mergeMaxMap(errorTurnEdits, rootParsed.diagnostics?.errorTurnEdits);

  let toolErrors = Number(rootParsed.diagnostics?.toolErrors || 0);
  let totalEdits = Number(rootParsed.diagnostics?.editCycles?.totalEdits || 0);
  let verifiedEdits = Number(rootParsed.diagnostics?.editCycles?.verifiedEdits || 0);
  let unverifiedEdits = Number(rootParsed.diagnostics?.editCycles?.unverifiedEdits || 0);
  const directReadFiles = Number(rootParsed.diagnostics?.directReadFiles || 0);
  const maxDirectReadsInEpoch = Number(rootParsed.diagnostics?.maxDirectReadsInEpoch ?? directReadFiles);

  const allRecentTurns = [...rootParsed.selfRecentTurns];
  const visited = new Set([rootId]);
  const linkedChildren = [];
  let maxMtimeMs = Math.max(rootParsed.mtimeMs || 0, hookState.conversations?.[rootId]?.updatedAt || 0);

  function walkDescendants(convId) {
    const parsed = parsedById.get(convId);
    if (!parsed?.childLinks?.length) return;

    for (const link of parsed.childLinks) {
      if (link.isCreationEdge === false) continue;
      const childId = link.childConversationId;
      if (!childId || visited.has(childId)) continue;
      visited.add(childId);

      let childParsed = parsedById.get(childId);
      const childHook = hookState.conversations?.[childId] || null;
      if (!childParsed && link.childTranscriptPath && existsSync(link.childTranscriptPath)) {
        childParsed = analyzeTranscript(link.childTranscriptPath, childHook, [], { nowMs, skipStandby: true });
        if (childParsed.found) parsedById.set(childId, childParsed);
      }

      if (childParsed?.found && childParsed.diagnostics) {
        mergeCountMap(skillsRead, childParsed.diagnostics.skillsRead);
        mergeCountMap(toolCounts, childParsed.diagnostics.toolCounts);
        mergeMaxMap(editsByFile, childParsed.diagnostics.editsByFile);
        mergeMaxMap(errorTurnEdits, childParsed.diagnostics.errorTurnEdits);
        toolErrors += Number(childParsed.diagnostics.toolErrors || 0);
        totalEdits += Number(childParsed.diagnostics.editCycles?.totalEdits || 0);
        verifiedEdits += Number(childParsed.diagnostics.editCycles?.verifiedEdits || 0);
        unverifiedEdits += Number(childParsed.diagnostics.editCycles?.unverifiedEdits || 0);
      }

      const metrics = summarizeChildMetrics(childParsed, childHook, rootParsed.selectedModel, link, nowMs);
      maxMtimeMs = Math.max(maxMtimeMs, metrics.mtimeMs || 0);
      linkedChildren.push({ childId, link, metrics });

      const typeName = link.typeName || 'subagent';
      if (!buckets.has(typeName)) {
        buckets.set(typeName, emptyBucket(typeName, typeName, link.role || 'Subagente Delegado', metrics.model));
      }
      const bucket = buckets.get(typeName);
      if (bucket.delegatedCalls === 0) bucket.delegatedCalls = 1;

      bucket.turns += metrics.turns;
      bucket.inputTokens += metrics.inputTokens;
      bucket.cacheReadTokens += metrics.cacheReadTokens;
      bucket.outputTokens += metrics.outputTokens;
      bucket.measuredOutputTokens += metrics.measuredOutputTokens;
      bucket.measuredContextTokens += metrics.measuredContextTokens;
      bucket.measuredDurationSec += metrics.measuredDurationSec;
      bucket.peakOutputTokSec = Math.max(bucket.peakOutputTokSec, metrics.peakOutputTokSec);

      if (metrics.model) bucket.model = metrics.model;
      if (metrics.status === 'ACTIVE') {
        bucket.status = 'ACTIVE';
        bucket.currentTool = metrics.currentTool || bucket.currentTool;
      } else if (bucket.status !== 'ACTIVE' && (bucket.turns > 0 || bucket.delegatedCalls > 0)) {
        bucket.status = 'IDLE';
      }

      if (metrics.lastStepAt >= bucket.lastStepAt || metrics.status === 'ACTIVE') {
        bucket.lastStepAt = Math.max(bucket.lastStepAt, metrics.lastStepAt);
        bucket.lastDurationSec = metrics.lastDurationSec || bucket.lastDurationSec;
        bucket.lastOutputTokSec = metrics.lastOutputTokSec || bucket.lastOutputTokSec;
        bucket.lastTotalTokSec = metrics.lastTotalTokSec || bucket.lastTotalTokSec;
        bucket.lastTool = metrics.lastTool || bucket.lastTool;
        if (metrics.lastActivity) bucket.lastActivity = metrics.lastActivity;
      }

      bucket.instances.push({
        conversationId: childId,
        role: link.role || typeName,
        model: metrics.model,
        status: metrics.status,
        currentTool: metrics.currentTool,
        turns: metrics.turns,
        inputTokens: metrics.inputTokens,
        cacheReadTokens: metrics.cacheReadTokens,
        outputTokens: metrics.outputTokens,
        totalTokens: metrics.totalTokens,
        avgOutputTokSec: metrics.avgOutputTokSec,
        avgTotalTokSec: metrics.avgTotalTokSec,
        lastActivity: metrics.lastActivity,
      });

      for (const t of metrics.recentTurns) {
        allRecentTurns.push({
          ...t,
          agentId: typeName,
          agentLabel: formatChildInstanceLabel(typeName, link.role),
          isSubagent: true,
          childConversationId: childId,
        });
      }

      walkDescendants(childId);
    }
  }

  walkDescendants(rootId);

  const mergedRoster = [...roster];
  const rosterNames = new Set(mergedRoster.map((r) => r.name));
  for (const ds of [...(rootParsed.definedSubagents || []), ...(hookState.conversations?.[rootId]?.definedSubagents || [])]) {
    if (ds?.name && !rosterNames.has(ds.name)) {
      rosterNames.add(ds.name);
      mergedRoster.push({ name: ds.name, kind: 'defined', defaultModel: 'inherit', tools: ds.description || 'Dynamic subagent' });
    }
  }

  for (const b of buckets.values()) {
    finalizeBucket(b);
  }

  const engagedTotals = computeTotalsFromBuckets([...buckets.values()]);

  for (const r of mergedRoster) {
    if (!buckets.has(r.name)) {
      const b = emptyBucket(
        r.name,
        r.name,
        r.tools,
        r.defaultModel === 'inherit' ? `${rootParsed.selectedModel} (inherit)` : r.defaultModel
      );
      b.status = 'STANDBY';
      buckets.set(r.name, finalizeBucket(b));
    }
  }

  allRecentTurns.sort((a, b) => {
    const dt = parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    if (dt !== 0) return dt;
    return (b.stepIndex || 0) - (a.stepIndex || 0);
  });
  const recentTurns = allRecentTurns.slice(0, 40);
  const latestTurn = recentTurns[0];

  const totals = {
    ...engagedTotals,
    latestOutputTokSec: latestTurn?.outputTokSec || rootParsed.selfTotals.latestOutputTokSec || 0,
    latestTotalTokSec: latestTurn?.totalTokSec || rootParsed.selfTotals.latestTotalTokSec || 0,
  };

  const agents = [...buckets.values()];
  const isLive = Boolean(rootParsed.isSelfLive || agents.some((a) => a.status === 'ACTIVE'));

  const contextHealth = rootParsed.contextHealth || {
    currentContextWindow: 0,
    peakContextWindow: 0,
    compactCount: 0,
    turnsSinceCompact: 0,
    netTokensSinceCompact: 0,
  };

  const verificationRatePct = totalEdits > 0
    ? Number(((verifiedEdits / totalEdits) * 100).toFixed(1))
    : 100;
  const retryHotspots = Object.entries(editsByFile)
    .filter(([file, edits]) => edits >= 4 || ((errorTurnEdits[file] || 0) >= 2 && edits >= 3))
    .map(([file, edits]) => ({ file, edits }))
    .sort((a, b) => b.edits - a.edits);

  const diagnostics = {
    skillsRead,
    toolCounts,
    toolErrors,
    directReadFiles,
    maxDirectReadsInEpoch,
    inferredProject: String(rootParsed.diagnostics?.inferredProject || ''),
    editsByFile,
    errorTurnEdits,
    editCycles: {
      totalEdits,
      verifiedEdits,
      unverifiedEdits,
      verificationRatePct,
    },
    retryHotspots,
  };

  const alerts = [];
  const winTok = contextHealth.currentContextWindow || 0;
  const netPostCompact = contextHealth.netTokensSinceCompact || 0;
  const turnsPostCompact = contextHealth.turnsSinceCompact || 0;
  if (winTok >= 150000 || netPostCompact >= 150000 || turnsPostCompact >= 30) {
    alerts.push({
      code: 'CONTEXT_BUDGET_HIGH',
      severity: 'warn',
      message: `Pressão alta de contexto (janela: ${winTok.toLocaleString('pt-BR')} · líquido pós-compact: ${netPostCompact.toLocaleString('pt-BR')} tok). Considere usar /compact para evitar context rot.`,
    });
  }
  if (totals.turns >= 5 && (totals.inputTokens + totals.cacheReadTokens) >= 20000 && totals.cacheHitRatePct < 70) {
    alerts.push({
      code: 'CACHE_EFFICIENCY_LOW',
      severity: 'warn',
      message: `Eficiência de cache baixa (${totals.cacheHitRatePct}%). Evite reescrever arquivos inteiros ou variar o prefixo do contexto.`,
    });
  }
  const editsSinceVerify = Number(rootParsed.hookState?.editsSinceVerify || 0);
  if (editsSinceVerify > 0) {
    alerts.push({
      code: 'UNVERIFIED_EDITS',
      severity: 'info',
      message: `${editsSinceVerify} edição(ões) recente(s) sem execução subsequente de build/teste (run_command).`,
    });
  }

  return {
    conversationId: rootId,
    found: true,
    transcriptPath: rootParsed.transcriptPath,
    mtimeMs: maxMtimeMs,
    selectedModel: rootParsed.selectedModel,
    currentPhase: rootParsed.currentPhase,
    isLive,
    subagentCount: linkedChildren.length,
    alerts,
    contextHealth,
    diagnostics,
    hookState: rootParsed.hookState,
    totals,
    agents,
    delegations: rootParsed.delegations,
    recentTurns,
  };
}

function createsCycle(childToParent, parentId, childId) {
  let cursor = parentId;
  const seen = new Set();
  while (cursor) {
    if (cursor === childId) return true;
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = childToParent.get(cursor);
  }
  return false;
}

export function buildTelemetrySnapshot(targetConvId = '', options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const hasExplicitAppData = options.appDataDir !== undefined;
  const appDataDir = hasExplicitAppData ? options.appDataDir : findAppDataDir();
  const configDir = options.configDir || join(homedir(), '.gemini', 'config');
  const hookState = readTelemetryState(appDataDir, !hasExplicitAppData);
  const roster = readConfiguredRoster(configDir);

  const parsedById = new Map();

  if (appDataDir) {
    const brainDir = join(appDataDir, 'brain');
    try {
      for (const id of readdirSync(brainDir)) {
        const tp = join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          if (existsSync(tp)) {
            const analysis = analyzeTranscript(tp, hookState.conversations?.[id], roster, { nowMs, skipStandby: true });
            if (analysis.found) parsedById.set(id, analysis);
          }
        } catch {
          // Ignore conversations blocked by OS/sandbox permissions
        }
      }
    } catch {
      // Ignore inaccessible brain dir
    }
  }

  for (const [id, hState] of Object.entries(hookState.conversations || {})) {
    if (parsedById.has(id)) continue;
    const tp = resolveTranscriptPathForId(id, appDataDir, hState);
    if (!tp) continue;
    try {
      const analysis = analyzeTranscript(tp, hState, roster, { nowMs, skipStandby: true });
      if (analysis.found) parsedById.set(id, analysis);
    } catch {
      // ignore inaccessible transcript
    }
  }

  const childToParent = new Map();
  for (const [parentId, parsed] of parsedById.entries()) {
    for (const link of parsed.childLinks || []) {
      if (link.isCreationEdge !== true) continue;
      const cid = link.childConversationId;
      if (cid && cid !== parentId && !childToParent.has(cid) && !createsCycle(childToParent, parentId, cid)) {
        childToParent.set(cid, parentId);
      }
    }
  }

  const rootIds = [...parsedById.keys()].filter((id) => !childToParent.has(id));
  const rootConversations = [];
  for (const rootId of rootIds) {
    const built = buildRootConversation(rootId, parsedById, hookState, roster, appDataDir, nowMs);
    if (built) rootConversations.push(built);
  }
  rootConversations.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

  let primary = (targetConvId && rootConversations.find((c) => c.conversationId === targetConvId)) || null;
  if (!primary && targetConvId && parsedById.has(targetConvId)) {
    primary = buildRootConversation(targetConvId, parsedById, hookState, roster, appDataDir, nowMs);
  }
  if (!primary) {
    primary = rootConversations[0] || null;
  }

  const listedConversations = [...rootConversations];
  if (primary && !listedConversations.some((c) => c.conversationId === primary.conversationId)) {
    listedConversations.unshift(primary);
  }

  const globalTotals = rootConversations.reduce(
    (acc, c) => {
      acc.conversations += 1;
      acc.turns += c.totals.turns;
      acc.inputTokens += c.totals.inputTokens;
      acc.cacheReadTokens += c.totals.cacheReadTokens;
      acc.outputTokens += c.totals.outputTokens;
      acc.totalTokens += c.totals.totalTokens;
      return acc;
    },
    { conversations: 0, turns: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0 }
  );

  return {
    generatedAt: new Date(nowMs).toISOString(),
    hooksActive: Object.keys(hookState.conversations || {}).length > 0,
    primary,
    conversations: listedConversations.map((c) => ({
      conversationId: c.conversationId,
      selectedModel: c.selectedModel,
      currentPhase: c.currentPhase,
      isLive: c.isLive,
      subagentCount: c.subagentCount,
      currentContextWindow: c.contextHealth?.currentContextWindow || 0,
      compactCount: c.contextHealth?.compactCount || 0,
      mtimeMs: c.mtimeMs,
      totals: c.totals,
    })),
    globalTotals,
  };
}
