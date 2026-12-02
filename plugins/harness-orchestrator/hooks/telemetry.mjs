import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const STATE_PATH = join(homedir(), '.gemini', 'antigravity', 'scratch', 'telemetry_state.json');

function unquote(v) {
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

function readState() {
  try {
    if (!existsSync(STATE_PATH)) return { version: 1, updatedAt: 0, conversations: {} };
    const parsed = JSON.parse(readFileSync(STATE_PATH, 'utf-8'));
    if (parsed && typeof parsed === 'object' && parsed.conversations) return parsed;
  } catch {
    // Ignore transient parse/read errors
  }
  return { version: 1, updatedAt: 0, conversations: {} };
}

function writeState(state) {
  const dir = dirname(STATE_PATH);
  mkdirSync(dir, { recursive: true });
  const tmp = `${STATE_PATH}.${process.pid}.tmp`;
  const data = JSON.stringify(state, null, 2);
  try {
    writeFileSync(tmp, data, 'utf-8');
    renameSync(tmp, STATE_PATH);
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    try {
      writeFileSync(STATE_PATH, data, 'utf-8');
    } catch {
      // ignore write error so hook never blocks agent loop
    }
  }
}

function updateTelemetry(payload) {
  if (!payload || typeof payload !== 'object') return;
  const convId = String(payload.conversationId || '').trim();
  if (!convId) return;

  const now = Date.now();
  const event = String(payload.hookEventName || '');
  const state = readState();
  const prev = state.conversations[convId] || {
    conversationId: convId,
    modelName: 'auto',
    transcriptPath: '',
    status: 'IDLE',
    lastEvent: '',
    currentTool: '',
    invocationNum: 0,
    lastInvocationStartMs: 0,
    lastInvocationDurationMs: 0,
    invocationDurationsMs: [],
    delegations: [],
    updatedAt: now,
  };

  if (payload.modelName) prev.modelName = String(payload.modelName);
  if (payload.transcriptPath) prev.transcriptPath = String(payload.transcriptPath);
  if (Number.isFinite(payload.invocationNum)) prev.invocationNum = payload.invocationNum;
  prev.lastEvent = event;
  prev.updatedAt = now;

  if (event === 'PreInvocation') {
    prev.status = 'ACTIVE';
    prev.currentTool = 'thinking/planning';
    prev.lastInvocationStartMs = now;
  } else if (event === 'PostInvocation') {
    prev.status = 'ACTIVE';
    prev.currentTool = '';
    if (prev.lastInvocationStartMs > 0) {
      const durationMs = Math.max(1, now - prev.lastInvocationStartMs);
      prev.lastInvocationDurationMs = durationMs;
      prev.invocationDurationsMs = [
        ...(Array.isArray(prev.invocationDurationsMs) ? prev.invocationDurationsMs : []),
        {
          at: now,
          invocationNum: prev.invocationNum || 0,
          initialNumSteps: Number.isFinite(payload.initialNumSteps) ? payload.initialNumSteps : null,
          durationMs,
          modelName: prev.modelName,
        },
      ].slice(-120);
    }
  } else if (event === 'PreToolUse') {
    prev.status = 'ACTIVE';
    const toolName = String(payload.toolCall?.name || '');
    prev.currentTool = toolName;
    if (toolName === 'invoke_subagent') {
      const args = payload.toolCall?.args || {};
      prev.delegations = [
        ...(Array.isArray(prev.delegations) ? prev.delegations : []),
        {
          at: now,
          stepIdx: Number.isFinite(payload.stepIdx) ? payload.stepIdx : null,
          typeName: unquote(args.TypeName || 'self'),
          role: unquote(args.Role || ''),
          model: unquote(args.Model || 'inherit') || 'inherit',
          workspace: unquote(args.Workspace || 'inherit') || 'inherit',
        },
      ].slice(-100);
    }
  } else if (event === 'PostToolUse') {
    prev.status = 'ACTIVE';
    prev.currentTool = '';
  } else if (event === 'Stop') {
    prev.status = 'IDLE';
    prev.currentTool = '';
    prev.terminationReason = String(payload.terminationReason || '');
  }

  state.updatedAt = now;
  state.conversations[convId] = prev;
  writeState(state);
}

let eventName = '';
try {
  const raw = readFileSync(0, 'utf-8').trim();
  if (raw) {
    const payload = JSON.parse(raw);
    eventName = String(payload?.hookEventName || '');
    updateTelemetry(payload);
  }
} catch {
  // Never fail the hook due to malformed stdin or filesystem locks
} finally {
  const response = eventName === 'PreToolUse' || eventName === 'Stop'
    ? { decision: 'allow' }
    : {};
  process.stdout.write(JSON.stringify(response));
}
