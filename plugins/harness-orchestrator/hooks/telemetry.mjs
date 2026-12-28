import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STATE_DIR = process.env.HARNESS_TELEMETRY_DIR
  || join(homedir(), '.gemini', 'antigravity', 'scratch', 'telemetry_state');

const NON_VERIFIABLE_EXTS = new Set([
  '.md', '.mdx', '.txt', '.rst', '.adoc', '.csv', '.tsv', '.svg',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.wav', '.mp4',
  '.pdf', '.docx', '.pptx', '.xlsx', '.log',
]);

function isNonVerifiableDocOrAsset(rawPath) {
  if (!rawPath) return false;
  const clean = String(rawPath).trim().split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return false;
  return NON_VERIFIABLE_EXTS.has(clean.slice(dot).toLowerCase());
}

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

function safeConversationFilename(convId) {
  return String(convId).replace(/[^a-zA-Z0-9._-]/g, '_');
}

function resolveCompactPath(transcriptPath) {
  if (!transcriptPath) return '';
  if (basename(transcriptPath) === 'transcript.jsonl') {
    return existsSync(transcriptPath) ? transcriptPath : '';
  }
  if (basename(transcriptPath) === 'transcript_full.jsonl') {
    const compact = join(dirname(transcriptPath), 'transcript.jsonl');
    if (existsSync(compact)) return compact;
  }
  return '';
}

function readConversationState(filePath, convId) {
  try {
    if (existsSync(filePath)) {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
      if (parsed && typeof parsed === 'object' && parsed.conversationId) return parsed;
    }
  } catch {
    // Ignore transient read/parse errors
  }
  return null;
}

function writeConversationState(filePath, state) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const data = JSON.stringify(state, null, 2);
  try {
    writeFileSync(tmp, data, 'utf-8');
    renameSync(tmp, filePath);
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    try {
      writeFileSync(filePath, data, 'utf-8');
    } catch {
      // ignore write error so hook never blocks agent loop
    }
  }
}

function appendDelegation(list, entry) {
  const arr = Array.isArray(list) ? [...list] : [];
  if (entry.stepIdx != null) {
    const dupIdx = arr.findIndex(
      (d) =>
        d &&
        d.stepIdx === entry.stepIdx &&
        d.toolName === entry.toolName &&
        d.typeName === entry.typeName &&
        d.role === entry.role
    );
    if (dupIdx >= 0) {
      arr[dupIdx] = { ...arr[dupIdx], ...entry };
      return arr.slice(-100);
    }
  }
  arr.push(entry);
  return arr.slice(-100);
}

async function updateTelemetry(payload) {
  if (!payload || typeof payload !== 'object') return;
  const convId = String(payload.conversationId || '').trim();
  if (!convId) return;

  const now = Date.now();
  const event = String(payload.hookEventName || '');
  const filePath = join(STATE_DIR, `${safeConversationFilename(convId)}.json`);
  const prev = readConversationState(filePath, convId) || {
    conversationId: convId,
    modelName: 'auto',
    transcriptPath: '',
    compactTranscriptPath: '',
    status: 'IDLE',
    lastEvent: '',
    currentTool: '',
    invocationNum: 0,
    lastInvocationStartMs: 0,
    lastInvocationDurationMs: 0,
    invocationDurationsMs: [],
    delegations: [],
    messages: [],
    definedSubagents: [],
    editsSinceVerify: 0,
    editsCount: 0,
    verifyCount: 0,
    toolCallsCount: 0,
    toolErrorsCount: 0,
    recentToolErrors: [],
    memoryNoteScaffolded: false,
    lastEditAt: 0,
    lastVerifyAt: 0,
    updatedAt: now,
  };

  if (payload.modelName) prev.modelName = String(payload.modelName);
  if (payload.transcriptPath) {
    prev.transcriptPath = String(payload.transcriptPath);
    const compact = resolveCompactPath(prev.transcriptPath);
    if (compact) prev.compactTranscriptPath = compact;
  }
  if (Number.isFinite(payload.invocationNum)) {
    prev.invocationNum = Math.max(Number(prev.invocationNum) || 0, payload.invocationNum);
  }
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
    const args = payload.toolCall?.args || {};
    const stepIdx = Number.isFinite(payload.stepIdx) ? payload.stepIdx : null;
    prev.currentTool = toolName;
    prev.toolCallsCount = (Number(prev.toolCallsCount) || 0) + 1;

    if (toolName === 'edit_file' || toolName === 'write_file') {
      const targetPath = unquote(args.Path || args.TargetFile || '');
      if (!isNonVerifiableDocOrAsset(targetPath)) {
        prev.editsSinceVerify = (Number(prev.editsSinceVerify) || 0) + 1;
        prev.editsCount = (Number(prev.editsCount) || 0) + 1;
        prev.lastEditAt = now;
      }
    }

    if (toolName === 'invoke_subagent') {
      prev.delegations = appendDelegation(prev.delegations, {
        at: now,
        stepIdx,
        toolName: 'invoke_subagent',
        typeName: unquote(args.TypeName || 'self') || 'self',
        role: unquote(args.Role || ''),
        model: unquote(args.Model || 'inherit') || 'inherit',
        workspace: unquote(args.Workspace || 'inherit') || 'inherit',
      });
    } else if (toolName === 'swarm' && unquote(args.action) === 'add') {
      const taskCount = Array.isArray(args.tasks) ? args.tasks.length : 1;
      prev.delegations = appendDelegation(prev.delegations, {
        at: now,
        stepIdx,
        toolName: 'swarm',
        typeName: unquote(args.name || 'swarm-worker') || 'swarm-worker',
        role: 'Swarm Worker',
        model: unquote(args.model || 'inherit') || 'inherit',
        workspace: unquote(args.workspace || 'inherit') || 'inherit',
        count: Number(args.n) || taskCount || 1,
      });
    } else if (toolName === 'run_workflow') {
      prev.delegations = appendDelegation(prev.delegations, {
        at: now,
        stepIdx,
        toolName: 'run_workflow',
        typeName: 'workflow',
        role: unquote(args.Description || 'Workflow') || 'Workflow',
        model: 'workflow',
        workspace: 'inherit',
      });
    } else if (toolName === 'send_message') {
      const recipient = unquote(args.Recipient || '');
      if (recipient) {
        prev.messages = [
          ...(Array.isArray(prev.messages) ? prev.messages : []),
          { at: now, stepIdx, recipient },
        ].slice(-100);
      }
    } else if (toolName === 'define_subagent') {
      const name = unquote(args.Name || '');
      if (name) {
        prev.definedSubagents = [
          ...(Array.isArray(prev.definedSubagents) ? prev.definedSubagents : []),
          { at: now, stepIdx, name, description: unquote(args.Description || '') },
        ].slice(-50);
      }
    }
  } else if (event === 'PostToolUse') {
    prev.status = 'ACTIVE';
    const postTool = String(payload.toolCall?.name || '');
    const stepIdx = Number.isFinite(payload.stepIdx) ? payload.stepIdx : null;
    if (payload.error) {
      prev.toolErrorsCount = (Number(prev.toolErrorsCount) || 0) + 1;
      const errMsg = typeof payload.error === 'string'
        ? payload.error
        : (payload.error?.message || 'error');
      prev.recentToolErrors = [
        ...(Array.isArray(prev.recentToolErrors) ? prev.recentToolErrors : []),
        {
          at: now,
          stepIdx,
          toolName: postTool,
          message: String(errMsg).slice(0, 120),
        },
      ].slice(-25);
    }
    if (postTool === 'run_command' && !payload.error) {
      prev.editsSinceVerify = 0;
      prev.verifyCount = (Number(prev.verifyCount) || 0) + 1;
      prev.lastVerifyAt = now;
    }
    prev.currentTool = '';
  } else if (event === 'Stop') {
    prev.status = 'IDLE';
    prev.currentTool = '';
    prev.terminationReason = String(payload.terminationReason || '');
    let justScaffolded = false;
    if (
      !prev.memoryNoteScaffolded
      && Number(prev.invocationNum || 0) >= 5
      && process.env.HARNESS_DISABLE_AUTO_MEMORY !== '1'
    ) {
      try {
        const { autoScaffoldSessionFromHook } = await import('../sidecars/agent_monitor/report_engine.mjs');
        const res = autoScaffoldSessionFromHook(convId, prev);
        if (res?.reason === 'not_root_session') {
          prev.memoryNoteScaffolded = true;
          prev.isRootSession = false;
        } else if (res?.ok) {
          prev.memoryNoteScaffolded = true;
          prev.isRootSession = true;
          justScaffolded = Boolean(res?.created);
        }
      } catch {
        // Never fail the Stop hook if memory vault scaffolding fails
      }
    }
    if (
      process.env.HARNESS_DISABLE_AUTO_MEMORY !== '1'
      && process.env.HARNESS_DISABLE_AUTO_MEMORY_SYNC !== '1'
      && !prev.parentConversationId
      && prev.isRootSession !== false
      && (justScaffolded || Number(prev.invocationNum || 0) >= 5)
    ) {
      try {
        const repoVaultScript = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'skills', 'session-memory', 'scripts', 'memory-vault.mjs');
        const globalVaultScript = join(homedir(), '.gemini', 'config', 'skills', 'session-memory', 'scripts', 'memory-vault.mjs');
        const vaultScript = existsSync(repoVaultScript) ? repoVaultScript : globalVaultScript;
        if (existsSync(vaultScript)) {
          const { triggerBackgroundMemorySync } = await import(pathToFileURL(vaultScript).href);
          triggerBackgroundMemorySync({ stateDir: STATE_DIR, forceShortCooldown: justScaffolded });
        }
      } catch {
        // Never fail the Stop hook if background vault sync fails
      }
    }
  }

  writeConversationState(filePath, prev);
}

let eventName = '';
try {
  const raw = readFileSync(0, 'utf-8').trim();
  if (raw) {
    const payload = JSON.parse(raw);
    eventName = String(payload?.hookEventName || '');
    await updateTelemetry(payload);
  }
} catch {
  // Never fail the hook due to malformed stdin or filesystem locks
} finally {
  const response = eventName === 'PreToolUse' || eventName === 'Stop'
    ? { decision: 'allow' }
    : {};
  process.stdout.write(JSON.stringify(response));
}
