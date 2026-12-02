import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const ACTIVE_THRESHOLD_MS = 15000;
const MAX_MEASURED_GAP_SEC = 300;
const MIN_STEP_SEC = 0.5;

const BUILTIN_SUBAGENTS = [
  { name: 'browser', kind: 'builtin', defaultModel: 'flash', tools: 'Webview UI Automation' },
  { name: 'research', kind: 'builtin', defaultModel: 'inherit', tools: 'Read-only Discovery' },
  { name: 'image-generator', kind: 'builtin', defaultModel: 'inherit', tools: 'Image Generation' },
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

export function readTelemetryState(appDataDir) {
  const candidates = [
    appDataDir ? join(appDataDir, 'scratch', 'telemetry_state.json') : '',
    join(homedir(), '.gemini', 'antigravity', 'scratch', 'telemetry_state.json'),
  ].filter(Boolean);

  for (const p of candidates) {
    try {
      if (existsSync(p)) {
        const parsed = JSON.parse(readFileSync(p, 'utf-8'));
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore transient lock
    }
  }
  return { version: 1, updatedAt: 0, conversations: {} };
}

export function readConfiguredRoster() {
  const agentsDir = join(homedir(), '.gemini', 'config', 'plugins', 'harness-orchestrator', 'agents');
  const roster = [];
  try {
    for (const file of readdirSync(agentsDir)) {
      if (!file.endsWith('.md')) continue;
      const raw = readFileSync(join(agentsDir, file), 'utf-8');
      const nameMatch = raw.match(/^name:\s*(.+)$/m);
      const toolsMatch = raw.match(/^tools:\s*\[(.+)\]$/m);
      const name = nameMatch ? nameMatch[1].trim() : file.replace(/\.md$/, '');
      roster.push({
        name,
        kind: 'plugin',
        defaultModel: 'inherit',
        tools: toolsMatch ? toolsMatch[1].trim() : 'default',
      });
    }
  } catch {
    // fallback if agents dir is inaccessible
  }
  return [...roster, ...BUILTIN_SUBAGENTS];
}

function emptyBucket(id, label, role, model) {
  return {
    id,
    label,
    role,
    model,
    status: 'STANDBY',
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

function parseModelSelection(text, currentModel) {
  const m = String(text || '').match(/`Model Selection` from .*? to ([^.\n<]+)/i);
  return m ? m[1].trim() : currentModel;
}

function parseTimestampMs(iso) {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function resolveStepDurationSec(steps, index, fileMtimeMs, hookDurationByStep) {
  const step = steps[index];
  const stepIdx = step.step_index;
  if (hookDurationByStep.has(stepIdx)) {
    return { sec: Math.max(MIN_STEP_SEC, hookDurationByStep.get(stepIdx) / 1000), source: 'hook' };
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

  // Last step in transcript: use mtime only if written shortly after step creation
  if (fileMtimeMs > startMs) {
    const delta = (fileMtimeMs - startMs) / 1000;
    if (delta <= 60) {
      return { sec: Math.max(MIN_STEP_SEC, delta), source: 'mtime' };
    }
  }
  return { sec: 0, source: 'unmeasured' };
}

export function analyzeTranscript(transcriptPath, hookConvState = null, roster = []) {
  let raw;
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(transcriptPath).mtimeMs;
    raw = readFileSync(transcriptPath, 'utf-8');
  } catch (err) {
    return { error: err?.message || 'Unable to read transcript', found: false };
  }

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
  let currentPhase = 'Planner';
  const buckets = new Map();
  const delegations = [];
  const recentTurns = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.type === 'USER_INPUT') {
      selectedModel = parseModelSelection(step.content, selectedModel);
      currentPhase = 'Planner';
      continue;
    }

    if (step.type === 'SYSTEM_MESSAGE') {
      const txt = String(step.content || '');
      if (txt.includes('Plan mode is off')) {
        currentPhase = 'Executor';
      } else if (txt.includes('Plan mode is on') || txt.includes('enter_plan_mode')) {
        currentPhase = 'Planner';
      }
      continue;
    }

    if (step.type !== 'PLANNER_RESPONSE') continue;

    const isOrchestrator = /orchestrator/i.test(selectedModel);
    const agentId = isOrchestrator ? `orchestrator-${currentPhase.toLowerCase()}` : 'main-agent';
    const agentLabel = isOrchestrator ? `Orquestrador (${currentPhase})` : 'Agente Principal';
    const roleDesc = currentPhase === 'Planner' ? 'Arquitetura, Plano & Orquestração' : 'Execução & Validação';
    const modelLabel = isOrchestrator
      ? `${selectedModel} · ${currentPhase}`
      : (hookConvState?.modelName && hookConvState.modelName !== 'auto' ? hookConvState.modelName : selectedModel);

    if (!buckets.has(agentId)) {
      buckets.set(agentId, emptyBucket(agentId, agentLabel, roleDesc, modelLabel));
    }
    const bucket = buckets.get(agentId);
    bucket.model = modelLabel;

    const inTok = Number(step.input_tokens) || 0;
    const cacheTok = Number(step.cache_read_tokens) || 0;
    const outTok = Number(step.output_tokens) || 0;
    const stepTotalTok = inTok + cacheTok + outTok;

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
      if (tc?.name === 'invoke_subagent') {
        const args = tc.args || {};
        const subType = unquote(args.TypeName || 'self');
        const subRole = unquote(args.Role || '');
        const subModel = unquote(args.Model || 'inherit') || 'inherit';
        delegations.push({
          stepIndex: step.step_index,
          at: step.created_at || '',
          typeName: subType,
          role: subRole,
          model: subModel,
          workspace: unquote(args.Workspace || 'inherit') || 'inherit',
        });
        if (!buckets.has(subType)) {
          buckets.set(subType, emptyBucket(subType, subType, subRole || 'Subagente Delegado', subModel));
        }
        const subB = buckets.get(subType);
        subB.delegatedCalls += 1;
        subB.model = subModel === 'inherit' ? `${selectedModel} (inherit)` : subModel;
        subB.lastActivity = `Delegado no Step #${step.step_index} (${subRole || subType})`;
        subB.lastStepAt = parseTimestampMs(step.created_at);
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
      model: modelLabel,
      inputTokens: inTok,
      cacheReadTokens: cacheTok,
      outputTokens: outTok,
      totalTokens: stepTotalTok,
      durationSec: Number(durSec.toFixed(2)),
      durationSource: durSource,
      outputTokSec: Number(outTokSec.toFixed(1)),
      totalTokSec: Number(totalTokSec.toFixed(1)),
      tools: toolNames,
    });
  }

  // Determine live status of active vs idle agents
  const now = Date.now();
  const lastStep = steps[steps.length - 1];
  const hookUpdatedAgoMs = hookConvState?.updatedAt ? now - hookConvState.updatedAt : Infinity;
  const transcriptUpdatedAgoMs = mtimeMs ? now - mtimeMs : Infinity;
  const isConvLive =
    hookConvState?.status === 'ACTIVE' && hookUpdatedAgoMs < 120000
      ? true
      : (lastStep?.type === 'PLANNER_RESPONSE' && Array.isArray(lastStep?.tool_calls) && lastStep.tool_calls.length > 0 && transcriptUpdatedAgoMs < ACTIVE_THRESHOLD_MS)
        || (lastStep?.type === 'GENERIC' && transcriptUpdatedAgoMs < ACTIVE_THRESHOLD_MS);

  const lastTurn = recentTurns[recentTurns.length - 1];
  for (const [id, b] of buckets.entries()) {
    if (isConvLive && lastTurn && lastTurn.agentId === id) {
      b.status = 'ACTIVE';
    } else if (b.turns > 0 || b.delegatedCalls > 0) {
      b.status = 'IDLE';
    }
    finalizeBucket(b);
  }

  // Merge hook delegations if any newer than transcript
  if (Array.isArray(hookConvState?.delegations)) {
    for (const d of hookConvState.delegations) {
      if (!buckets.has(d.typeName)) {
        const b = emptyBucket(
          d.typeName,
          d.typeName,
          d.role || 'Subagente Delegado',
          d.model === 'inherit' ? `${selectedModel} (inherit)` : d.model
        );
        b.status = now - d.at < 30000 ? 'ACTIVE' : 'IDLE';
        buckets.set(d.typeName, finalizeBucket(b));
      }
    }
  }

  // Append configured subagents currently in STANDBY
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

  const agents = [...buckets.values()];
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
  totals.latestOutputTokSec = lastTurn?.outputTokSec || 0;
  totals.latestTotalTokSec = lastTurn?.totalTokSec || 0;
  totals.measuredDurationSec = Number(totals.measuredDurationSec.toFixed(2));

  return {
    found: true,
    transcriptPath,
    mtimeMs,
    selectedModel,
    currentPhase,
    isLive: Boolean(isConvLive),
    hookState: hookConvState || null,
    totals,
    agents,
    delegations,
    recentTurns: recentTurns.slice(-25).reverse(),
  };
}

export function buildTelemetrySnapshot(targetConvId = '') {
  const appDataDir = findAppDataDir();
  const hookState = readTelemetryState(appDataDir);
  const roster = readConfiguredRoster();

  const conversations = [];
  const seen = new Set();

  // 1. Check brain directories readable in current environment
  if (appDataDir) {
    const brainDir = join(appDataDir, 'brain');
    try {
      for (const id of readdirSync(brainDir)) {
        const tp = join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          if (existsSync(tp)) {
            const analysis = analyzeTranscript(tp, hookState.conversations?.[id], roster);
            if (analysis.found) {
              seen.add(id);
              conversations.push({ conversationId: id, ...analysis });
            }
          }
        } catch {
          // Ignore conversations blocked by OS/sandbox permissions
        }
      }
    } catch {
      // Ignore inaccessible brain dir
    }
  }

  // 2. Include any conversation tracked by telemetry hooks not yet listed
  for (const [id, hState] of Object.entries(hookState.conversations || {})) {
    if (seen.has(id) || !hState?.transcriptPath) continue;
    try {
      if (existsSync(hState.transcriptPath)) {
        const analysis = analyzeTranscript(hState.transcriptPath, hState, roster);
        if (analysis.found) {
          seen.add(id);
          conversations.push({ conversationId: id, ...analysis });
        }
      }
    } catch {
      // ignore
    }
  }

  conversations.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));

  const primary = (targetConvId && conversations.find((c) => c.conversationId === targetConvId))
    || conversations[0]
    || null;

  const globalTotals = conversations.reduce(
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
    generatedAt: new Date().toISOString(),
    hooksActive: Object.keys(hookState.conversations || {}).length > 0,
    primary,
    conversations: conversations.map((c) => ({
      conversationId: c.conversationId,
      selectedModel: c.selectedModel,
      currentPhase: c.currentPhase,
      isLive: c.isLive,
      mtimeMs: c.mtimeMs,
      totals: c.totals,
    })),
    globalTotals,
  };
}
