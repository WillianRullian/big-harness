import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const TELEMETRY_HOOK = join(REPO_ROOT, 'plugins', 'harness-orchestrator', 'hooks', 'telemetry.mjs');
const CORE_PATH = join(REPO_ROOT, 'plugins', 'harness-orchestrator', 'sidecars', 'agent_monitor', 'telemetry_core.mjs');
const ANALYZER_PATH = join(REPO_ROOT, 'scripts', 'analyze-traces.mjs');
const REPORT_ENGINE_PATH = join(REPO_ROOT, 'plugins', 'harness-orchestrator', 'sidecars', 'agent_monitor', 'report_engine.mjs');
const MEMORY_VAULT_PATH = join(REPO_ROOT, 'skills', 'session-memory', 'scripts', 'memory-vault.mjs');
const VALIDATE_SCRIPT = join(REPO_ROOT, 'scripts', 'validate.mjs');

const { buildTelemetrySnapshot } = await import(pathToFileURL(CORE_PATH).href);
const { analyzeTraces } = await import(pathToFileURL(ANALYZER_PATH).href);
const {
  backfillSessionMemoryNotes,
  exportHarnessReport,
  generateHarnessReport,
  renderHarnessReportMarkdown,
  scaffoldSessionMemoryNote,
} = await import(pathToFileURL(REPORT_ENGINE_PATH).href);
const {
  initMemoryVault,
  listMemoryNotes,
  saveSessionNote,
  searchMemoryNotes,
  syncMemoryVault,
  triggerBackgroundMemorySync,
} = await import(pathToFileURL(MEMORY_VAULT_PATH).href);

function runHook(payload, envOverrides = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [TELEMETRY_HOOK], {
      env: { ...process.env, ...envOverrides },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      resolvePromise({ code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

function writeJsonl(filePath, rows) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf-8');
}

test('telemetry hook partitions state per conversation under parallel writes, captures multi-agent tools, and tracks unverified edits', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-hook-test-'));
  const stateDir = join(tempRoot, 'telemetry_state');

  try {
    const parentId = '11111111-1111-1111-1111-111111111111';
    const childIds = [
      '22222222-2222-2222-2222-222222222221',
      '22222222-2222-2222-2222-222222222222',
      '22222222-2222-2222-2222-222222222223',
    ];

    const parallelResults = await Promise.all([
      runHook({
        conversationId: parentId,
        hookEventName: 'PreToolUse',
        modelName: 'gemini-4-neon-xhigh',
        invocationNum: 5,
        stepIdx: 10,
        toolCall: {
          name: 'invoke_subagent',
          args: { TypeName: '"context-mapper"', Role: '"Mapper A"', Model: '"flash"' },
        },
      }, { HARNESS_TELEMETRY_DIR: stateDir }),
      ...childIds.map((cid, idx) =>
        runHook({
          conversationId: cid,
          hookEventName: 'PreToolUse',
          modelName: 'gemini-4-hydrogen-tiered-high',
          invocationNum: idx + 1,
          stepIdx: idx + 1,
          toolCall: { name: 'read_file', args: { Path: '"README.md"' } },
        }, { HARNESS_TELEMETRY_DIR: stateDir })
      ),
    ]);

    for (const res of parallelResults) {
      assert.equal(res.code, 0);
      assert.equal(res.stdout, '{"decision":"allow"}');
    }

    await runHook({
      conversationId: parentId,
      hookEventName: 'PreToolUse',
      invocationNum: 2,
      stepIdx: 11,
      toolCall: { name: 'swarm', args: { action: '"add"', name: '"worker"', n: 2, model: '"flash"' } },
    }, { HARNESS_TELEMETRY_DIR: stateDir });

    await runHook({
      conversationId: parentId,
      hookEventName: 'PreToolUse',
      stepIdx: 12,
      toolCall: { name: 'run_workflow', args: { Description: '"Audit modules"' } },
    }, { HARNESS_TELEMETRY_DIR: stateDir });

    await runHook({
      conversationId: parentId,
      hookEventName: 'PreToolUse',
      stepIdx: 13,
      toolCall: { name: 'send_message', args: { Recipient: `"${childIds[0]}"` } },
    }, { HARNESS_TELEMETRY_DIR: stateDir });

    // Edit and error tracking: increment on edit_file/write_file, record tool error, reset on successful run_command
    await runHook({
      conversationId: parentId,
      hookEventName: 'PreToolUse',
      stepIdx: 14,
      toolCall: { name: 'edit_file', args: {} },
    }, { HARNESS_TELEMETRY_DIR: stateDir });
    await runHook({
      conversationId: parentId,
      hookEventName: 'PreToolUse',
      stepIdx: 15,
      toolCall: { name: 'write_file', args: {} },
    }, { HARNESS_TELEMETRY_DIR: stateDir });
    await runHook({
      conversationId: parentId,
      hookEventName: 'PreToolUse',
      stepIdx: 16,
      toolCall: { name: 'run_command', args: {} },
    }, { HARNESS_TELEMETRY_DIR: stateDir });
    await runHook({
      conversationId: parentId,
      hookEventName: 'PostToolUse',
      stepIdx: 16,
      error: 'Command failed with exit code 1',
      toolCall: { name: 'run_command', args: {} },
    }, { HARNESS_TELEMETRY_DIR: stateDir });

    let parentState = JSON.parse(readFileSync(join(stateDir, `${parentId}.json`), 'utf-8'));
    assert.equal(parentState.editsSinceVerify, 2);
    assert.equal(parentState.editsCount, 2);
    assert.equal(parentState.toolErrorsCount, 1);
    assert.equal(parentState.recentToolErrors.length, 1);

    const verifyRes = await runHook({
      conversationId: parentId,
      hookEventName: 'PostToolUse',
      stepIdx: 17,
      toolCall: { name: 'run_command', args: {} },
    }, { HARNESS_TELEMETRY_DIR: stateDir });
    assert.equal(verifyRes.stdout, '{}');

    for (const id of [parentId, ...childIds]) {
      const f = join(stateDir, `${id}.json`);
      assert.equal(existsSync(f), true, `Expected isolated state file for ${id}`);
    }

    parentState = JSON.parse(readFileSync(join(stateDir, `${parentId}.json`), 'utf-8'));
    assert.equal(parentState.invocationNum, 5);
    assert.equal(parentState.editsSinceVerify, 0);
    assert.equal(parentState.verifyCount, 1);
    assert.ok(parentState.toolCallsCount >= 7);
    assert.equal(parentState.delegations.length, 3);
    assert.equal(parentState.delegations[0].typeName, 'context-mapper');
    assert.equal(parentState.delegations[1].toolName, 'swarm');
    assert.equal(parentState.delegations[1].count, 2);
    assert.equal(parentState.delegations[2].typeName, 'workflow');
    assert.equal(parentState.messages.length, 1);
    assert.equal(parentState.messages[0].recipient, childIds[0]);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('telemetry_core links parallel subagents, separates Planner/Executor models, computes alerts, and feeds analyzeTraces', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-core-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const stateDir = join(appDataDir, 'scratch', 'telemetry_state');

  const oldEnvDir = process.env.HARNESS_TELEMETRY_DIR;
  process.env.HARNESS_TELEMETRY_DIR = stateDir;

  try {
    const agentsDir = join(configDir, 'plugins', 'harness-orchestrator', 'agents');
    mkdirSync(agentsDir, { recursive: true });
    for (const name of ['context-mapper', 'design-architect', 'code-implementer', 'security-auditor']) {
      writeFileSync(
        join(agentsDir, `${name}.md`),
        `---\nname: ${name}\ndescription: test\nsubagent: true\nmainAgent: false\ntools: [read_file]\n---\n`,
        'utf-8'
      );
    }

    const parentId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const c1 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1';
    const c2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2';
    const c3 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3';
    const c4 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const c5 = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

    const childTranscript = (id) => join(appDataDir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
    const nowMs = Date.parse('2026-12-13T04:00:30.000Z');

    writeJsonl(childTranscript(parentId), [
      {
        step_index: 1,
        type: 'USER_INPUT',
        created_at: '2026-12-13T04:00:00.000Z',
        content: 'The user changed setting `Model Selection` from None to Gemini 4 Neon (XHigh).',
      },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T04:00:02.000Z',
        model: 'gemini-4-neon-xhigh',
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 300,
        tool_calls: [
          { name: 'invoke_subagent', args: { TypeName: '"context-mapper"', Role: '"Mapper 1"', Model: '"flash"' } },
          { name: 'invoke_subagent', args: { TypeName: '"context-mapper"', Role: '"Mapper 2"', Model: '"flash"' } },
          { name: 'invoke_subagent', args: { TypeName: '"context-mapper"', Role: '"Mapper 3"', Model: '"inherit"' } },
          { name: 'invoke_subagent', args: { TypeName: '"design-architect"', Role: '"UI Architect"', Model: '"inherit"' } },
        ],
      },
      {
        step_index: 3,
        type: 'GENERIC',
        created_at: '2026-12-13T04:00:04.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: c1, logAbsoluteUri: pathToFileURL(childTranscript(c1)).href })}`,
      },
      {
        step_index: 4,
        type: 'GENERIC',
        created_at: '2026-12-13T04:00:05.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: c2, logAbsoluteUri: pathToFileURL(childTranscript(c2)).href })}`,
      },
      {
        step_index: 5,
        type: 'GENERIC',
        created_at: '2026-12-13T04:00:06.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: c3, logAbsoluteUri: pathToFileURL(childTranscript(c3)).href })}`,
      },
      {
        step_index: 6,
        type: 'GENERIC',
        created_at: '2026-12-13T04:00:07.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: c4, logAbsoluteUri: pathToFileURL(childTranscript(c4)).href })}`,
      },
      {
        step_index: 7,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T04:00:10.000Z',
        model: 'gemini-4-neon-xhigh',
        input_tokens: 500,
        cache_read_tokens: 2500,
        output_tokens: 200,
        tool_calls: [{ name: 'exit_plan_mode', args: {} }],
      },
      {
        step_index: 8,
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-13T04:00:11.000Z',
        content: 'Plan mode is off: execute now.',
      },
      {
        step_index: 9,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T04:00:14.000Z',
        model: 'gemini-4-hydrogen-high',
        input_tokens: 800,
        cache_read_tokens: 3000,
        output_tokens: 400,
        tool_calls: [
          { name: 'invoke_subagent', args: { TypeName: '"code-implementer"', Role: '"Feature Implementer"', Model: '"inherit"' } },
        ],
      },
      {
        step_index: 10,
        type: 'GENERIC',
        created_at: '2026-12-13T04:00:15.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: c5, logAbsoluteUri: pathToFileURL(childTranscript(c5)).href })}`,
      },
    ]);

    for (const [cid, model, inTok, cacheTok, outTok] of [
      [c1, 'gemini-4-flash', 400, 1000, 150],
      [c2, 'gemini-4-flash', 500, 1200, 200],
      [c3, 'gemini-4-neon-xhigh', 600, 1400, 250],
      [c4, 'gemini-4-neon-xhigh', 700, 1600, 300],
      [c5, 'gemini-4-hydrogen-high', 900, 1800, 350],
    ]) {
      writeJsonl(childTranscript(cid), [
        {
          step_index: 1,
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-13T04:00:16.000Z',
          model,
          input_tokens: inTok,
          cache_read_tokens: cacheTok,
          output_tokens: outTok,
          tool_calls: [{ name: 'read_file', args: {} }],
        },
        {
          step_index: 2,
          type: 'GENERIC',
          created_at: '2026-12-13T04:00:19.000Z',
          content: 'done',
        },
      ]);
    }

    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      join(stateDir, `${parentId}.json`),
      JSON.stringify({
        conversationId: parentId,
        modelName: 'gemini-4-hydrogen-high',
        status: 'IDLE',
        editsSinceVerify: 2,
        updatedAt: nowMs - 5000,
      }),
      'utf-8'
    );
    writeFileSync(
      join(stateDir, `${c5}.json`),
      JSON.stringify({
        conversationId: c5,
        modelName: 'gemini-4-hydrogen-high',
        status: 'ACTIVE',
        currentTool: 'edit_file',
        updatedAt: nowMs - 2000,
      }),
      'utf-8'
    );

    const snapshot = buildTelemetrySnapshot('', { appDataDir, configDir, nowMs });

    assert.equal(snapshot.conversations.length, 1);
    assert.equal(snapshot.conversations[0].conversationId, parentId);
    assert.equal(snapshot.conversations[0].subagentCount, 5);

    const p = snapshot.primary;
    assert.equal(p.conversationId, parentId);
    assert.equal(p.isLive, true);

    const planner = p.agents.find((a) => a.id === 'orchestrator-planner');
    const executor = p.agents.find((a) => a.id === 'orchestrator-executor');
    assert.ok(planner);
    assert.ok(executor);
    assert.equal(planner.model, 'gemini-4-neon-xhigh');
    assert.equal(planner.turns, 2);
    assert.equal(executor.model, 'gemini-4-hydrogen-high');
    assert.equal(executor.turns, 1);

    const mapper = p.agents.find((a) => a.id === 'context-mapper');
    assert.ok(mapper);
    assert.equal(mapper.delegatedCalls, 3);
    assert.equal(mapper.turns, 3);
    assert.equal(mapper.instances.length, 3);
    assert.equal(mapper.inputTokens, 1500);
    assert.equal(mapper.cacheReadTokens, 3600);
    assert.equal(mapper.outputTokens, 600);
    assert.equal(mapper.totalTokens, 5700);
    assert.ok(mapper.avgOutputTokSec > 0);

    const implementer = p.agents.find((a) => a.id === 'code-implementer');
    assert.ok(implementer);
    assert.equal(implementer.status, 'ACTIVE');
    assert.equal(implementer.currentTool, 'edit_file');

    assert.equal(p.totals.turns, 8);
    assert.equal(p.totals.totalTokens, 22050);
    assert.equal(snapshot.globalTotals.conversations, 1);
    assert.equal(snapshot.globalTotals.totalTokens, 22050);

    assert.ok(p.alerts.some((a) => a.code === 'UNVERIFIED_EDITS'));

    const traceReport = analyzeTraces({ appDataDir, configDir, limit: 5, nowMs });
    assert.equal(traceReport.analyzedSessions, 1);
    assert.equal(traceReport.grandTotalTokens, 22050);
    assert.ok(traceReport.topAgents.length >= 4);
    assert.equal(traceReport.coordinationTaxFlags.length, 5);
  } finally {
    if (oldEnvDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
    else process.env.HARNESS_TELEMETRY_DIR = oldEnvDir;
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('telemetry_core emits CONTEXT_BUDGET_HIGH and CACHE_EFFICIENCY_LOW alerts when thresholds cross', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-alert-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const convId = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const tp = join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(configDir, { recursive: true });
    const steps = [];
    for (let i = 1; i <= 6; i++) {
      steps.push({
        step_index: i,
        type: 'PLANNER_RESPONSE',
        created_at: `2026-12-13T04:00:0${i}.000Z`,
        model: 'gemini-4-neon-high',
        input_tokens: 30000,
        cache_read_tokens: 5000,
        output_tokens: 1000,
        tool_calls: [{ name: 'read_file', args: {} }],
      });
    }
    writeJsonl(tp, steps);

    const snapshot = buildTelemetrySnapshot('', {
      appDataDir,
      configDir,
      nowMs: Date.parse('2026-12-13T04:01:00.000Z'),
    });
    const codes = new Set(snapshot.primary.alerts.map((a) => a.code));
    assert.equal(codes.has('CONTEXT_BUDGET_HIGH'), true);
    assert.equal(codes.has('CACHE_EFFICIENCY_LOW'), true);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('telemetry_core prevents parent-child cycle from send_message and SYSTEM_MESSAGE', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-cycle-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const parentId = '11111111-aaaa-bbbb-cccc-000000000001';
  const childId = '22222222-aaaa-bbbb-cccc-000000000002';
  const tp = (id) => join(appDataDir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(configDir, { recursive: true });
    writeJsonl(tp(parentId), [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T05:00:00.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 200,
        tool_calls: [{ name: 'invoke_subagent', args: { TypeName: '"context-mapper"', Role: '"Mapper"' } }],
      },
      {
        step_index: 2,
        type: 'GENERIC',
        created_at: '2026-12-13T05:00:01.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: childId, logAbsoluteUri: pathToFileURL(tp(childId)).href })}`,
      },
      {
        step_index: 3,
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-13T05:00:04.000Z',
        content: `[Message] sender=${childId} content=done`,
      },
    ]);

    writeJsonl(tp(childId), [
      {
        step_index: 1,
        type: 'SYSTEM_MESSAGE',
        created_at: '2026-12-13T05:00:02.000Z',
        content: `[Message] sender=${parentId} content=map codebase`,
      },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T05:00:03.000Z',
        model: 'gemini-4-flash',
        input_tokens: 500,
        cache_read_tokens: 500,
        output_tokens: 100,
        tool_calls: [{ name: 'send_message', args: { Recipient: `"${parentId}"`, Message: '"done"' } }],
      },
    ]);

    const snapshot = buildTelemetrySnapshot(parentId, {
      appDataDir,
      configDir,
      nowMs: Date.parse('2026-12-13T05:01:00.000Z'),
    });

    assert.equal(snapshot.conversations.length, 1);
    assert.equal(snapshot.conversations[0].conversationId, parentId);
    assert.equal(snapshot.globalTotals.conversations, 1);
    assert.equal(snapshot.primary.conversationId, parentId);
    assert.equal(snapshot.primary.subagentCount, 1);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('telemetry_core resets context pressure after CHECKPOINT compaction', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-compact-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const convId = '33333333-aaaa-bbbb-cccc-000000000003';
  const tp = join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(configDir, { recursive: true });
    writeJsonl(tp, [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T06:00:00.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 180000,
        cache_read_tokens: 20000,
        output_tokens: 5000,
        tool_calls: [],
      },
      {
        step_index: 2,
        type: 'CHECKPOINT',
        created_at: '2026-12-13T06:00:05.000Z',
        content: 'Compacted context',
      },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T06:00:08.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 4000,
        cache_read_tokens: 16000,
        output_tokens: 500,
        tool_calls: [],
      },
    ]);

    const snapshot = buildTelemetrySnapshot(convId, {
      appDataDir,
      configDir,
      nowMs: Date.parse('2026-12-13T06:01:00.000Z'),
    });

    assert.equal(snapshot.primary.contextHealth.compactCount, 1);
    assert.equal(snapshot.primary.contextHealth.turnsSinceCompact, 1);
    assert.equal(snapshot.primary.contextHealth.currentContextWindow, 20000);
    assert.equal(snapshot.primary.contextHealth.netTokensSinceCompact, 4500);
    const codes = new Set(snapshot.primary.alerts.map((a) => a.code));
    assert.equal(codes.has('CONTEXT_BUDGET_HIGH'), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('report_engine extracts skills, anti-patterns, renders sanitized Markdown, and exports files', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-report-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const convId = '44444444-aaaa-bbbb-cccc-000000000004';
  const tp = join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    for (const sk of ['systematic-debugging', 'test-driven-development']) {
      const skDir = join(configDir, 'skills', sk);
      mkdirSync(skDir, { recursive: true });
      writeFileSync(join(skDir, 'SKILL.md'), `---\nname: ${sk}\ndescription: test\n---\n`, 'utf-8');
    }

    const steps = [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T07:00:00.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 2000,
        cache_read_tokens: 10000,
        output_tokens: 400,
        tool_calls: [
          { name: 'read_file', args: { Path: join('skills', 'systematic-debugging', 'SKILL.md') } },
        ],
      },
    ];

    for (let i = 2; i <= 14; i++) {
      steps.push({
        step_index: i,
        type: 'PLANNER_RESPONSE',
        created_at: `2026-12-13T07:00:${String(i).padStart(2, '0')}.000Z`,
        model: 'gemini-4-neon-high',
        input_tokens: 500,
        cache_read_tokens: 12000,
        output_tokens: 200,
        tool_calls: [{ name: 'read_file', args: { Path: join('src', `mod${i}.ts`) } }],
      });
    }

    for (let j = 0; j < 4; j++) {
      const idx = 15 + j * 2;
      steps.push({
        step_index: idx,
        type: 'PLANNER_RESPONSE',
        created_at: `2026-12-13T07:00:${idx}.000Z`,
        model: 'gemini-4-hydrogen-high',
        input_tokens: 500,
        cache_read_tokens: 12000,
        output_tokens: 200,
        tool_calls: [{ name: 'edit_file', args: { Path: join('src', 'widget.ts') } }],
      });
      steps.push({
        step_index: idx + 1,
        type: 'GENERIC',
        created_at: `2026-12-13T07:00:${idx + 1}.000Z`,
        content: 'Command exited with code 1',
      });
    }

    writeJsonl(tp, steps);

    const nowMs = Date.parse('2026-12-13T07:05:00.000Z');
    const report = generateHarnessReport({ scope: 'recent', limit: 5, appDataDir, configDir, nowMs });

    assert.equal(report.analyzedSessions, 1);
    assert.deepEqual(report.skills.used, [{ name: 'systematic-debugging', count: 1 }]);
    assert.deepEqual(report.skills.unused, ['test-driven-development']);

    const codes = new Set(report.antiPatterns.map((a) => a.code));
    assert.equal(codes.has('CONTEXT_POLLUTION'), true);
    assert.equal(codes.has('RETRY_HOTSPOTS'), true);
    assert.equal(codes.has('UNVERIFIED_EDITS'), true);
    assert.equal(codes.has('HIGH_TOOL_ERROR_RATE'), true);

    const md = renderHarnessReportMarkdown(report);
    assert.match(md, /Relatório de Evolução do Big-Harness/);
    assert.match(md, /systematic-debugging/);
    assert.doesNotMatch(md, /Users|home/i);

    const saved = exportHarnessReport(report, { appDataDir, nowMs, markdown: md });
    assert.equal(existsSync(saved.markdownPath), true);
    assert.equal(existsSync(saved.jsonPath), true);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('report_engine separates builtin skills, disambiguates hotspot paths, catches high-volume reads and context bloat', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-cal-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const convId = '55555555-aaaa-bbbb-cccc-000000000005';
  const childId = '66666666-aaaa-bbbb-cccc-000000000006';
  const tp = (id) => join(appDataDir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    const installedDir = join(configDir, 'skills', 'systematic-debugging');
    mkdirSync(installedDir, { recursive: true });
    writeFileSync(join(installedDir, 'SKILL.md'), '---\nname: systematic-debugging\ndescription: test\n---\n', 'utf-8');

    const steps = [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T08:00:00.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 190000,
        cache_read_tokens: 30000,
        output_tokens: 500,
        tool_calls: [
          { name: 'read_file', args: { Path: join('skills', 'systematic-debugging', 'SKILL.md') } },
          { name: 'read_file', args: { Path: join('builtin', 'skills', 'agy-customizations', 'SKILL.md') } },
          { name: 'invoke_subagent', args: { TypeName: '"context-mapper"', Role: '"Explorer"' } },
          { name: 'edit_file', args: { Path: join('skills', 'alpha', 'SKILL.md') } },
          { name: 'edit_file', args: { Path: join('skills', 'alpha', 'SKILL.md') } },
          { name: 'edit_file', args: { Path: join('skills', 'beta', 'SKILL.md') } },
          { name: 'edit_file', args: { Path: join('skills', 'beta', 'SKILL.md') } },
        ],
      },
      {
        step_index: 2,
        type: 'GENERIC',
        created_at: '2026-12-13T08:00:01.000Z',
        content: `Created the following subagent:\n${JSON.stringify({ conversationId: childId, logAbsoluteUri: pathToFileURL(tp(childId)).href })}`,
      },
    ];

    for (let i = 3; i <= 27; i++) {
      steps.push({
        step_index: i,
        type: 'PLANNER_RESPONSE',
        created_at: `2026-12-13T08:00:${String(i).padStart(2, '0')}.000Z`,
        model: 'gemini-4-neon-high',
        input_tokens: 500,
        cache_read_tokens: 10000,
        output_tokens: 100,
        tool_calls: [{ name: 'read_file', args: { Path: join('src', `f${i}.ts`) } }],
      });
    }

    for (let j = 0; j < 4; j++) {
      const idx = 28 + j;
      steps.push({
        step_index: idx,
        type: 'PLANNER_RESPONSE',
        created_at: `2026-12-13T08:00:${idx}.000Z`,
        model: 'gemini-4-hydrogen-high',
        input_tokens: 500,
        cache_read_tokens: 10000,
        output_tokens: 100,
        tool_calls: [{ name: 'edit_file', args: { Path: join('src', 'widget.ts') } }],
      });
    }

    steps.push({
      step_index: 32,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-13T08:00:35.000Z',
      model: 'gemini-4-hydrogen-high',
      input_tokens: 500,
      cache_read_tokens: 10000,
      output_tokens: 100,
      tool_calls: [{ name: 'run_command', args: {} }],
    });

    writeJsonl(tp(convId), steps);
    writeJsonl(tp(childId), [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T08:00:02.000Z',
        model: 'gemini-4-flash',
        input_tokens: 500,
        cache_read_tokens: 1000,
        output_tokens: 100,
        tool_calls: [{ name: 'read_file', args: {} }],
      },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-13T08:00:03.000Z',
        model: 'gemini-4-flash',
        input_tokens: 500,
        cache_read_tokens: 1000,
        output_tokens: 100,
        tool_calls: [],
      },
    ]);

    const nowMs = Date.parse('2026-12-13T08:02:00.000Z');
    const report = generateHarnessReport({ scope: 'recent', limit: 5, appDataDir, configDir, nowMs });

    assert.equal(report.skills.installedCount, 1);
    assert.deepEqual(report.skills.used, [{ name: 'systematic-debugging', count: 1 }]);
    assert.deepEqual(report.skills.usedBuiltin, [{ name: 'agy-customizations', count: 1 }]);

    const retryAp = report.antiPatterns.find((a) => a.code === 'RETRY_HOTSPOTS');
    assert.ok(retryAp);
    assert.match(retryAp.evidence, /src\/widget\.ts \(4x\)/);
    assert.doesNotMatch(retryAp.evidence, /SKILL\.md/);

    const pollutionAp = report.antiPatterns.find((a) => a.code === 'CONTEXT_POLLUTION');
    assert.ok(pollutionAp);

    const bloatAp = report.antiPatterns.find((a) => a.code === 'CONTEXT_BLOAT_NO_COMPACT');
    assert.ok(bloatAp);
    assert.equal(bloatAp.severity, 'high');

    const md = renderHarnessReportMarkdown(report);
    assert.match(md, /Skills do harness acionadas \(1\/1\)/);
    assert.match(md, /Skills built-in acionadas \(1\)/);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('report_engine heuristics ignore docs-only edits, multi-turn refinement, media reads, and epoch resets', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-heuristics-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const convId = '77777777-aaaa-bbbb-cccc-000000000007';
  const tp = join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(configDir, { recursive: true });
    const steps = [];
    let idx = 1;

    // 5 distinct user turns refining the same .py file + editing .md docs without run_command
    for (let t = 1; t <= 5; t++) {
      steps.push({
        step_index: idx++,
        type: 'USER_INPUT',
        created_at: `2026-12-20T10:0${t}:00.000Z`,
        content: `Refinement pass ${t}`,
      });
      steps.push({
        step_index: idx++,
        type: 'PLANNER_RESPONSE',
        created_at: `2026-12-20T10:0${t}:05.000Z`,
        model: 'gemini-4-neon-high',
        input_tokens: 1000,
        cache_read_tokens: 5000,
        output_tokens: 150,
        tool_calls: [
          { name: 'edit_file', args: { Path: join('pipeline', 'audio.py') } },
          { name: 'edit_file', args: { Path: join('docs', 'notes.md') } },
          { name: 'run_command', args: {} },
        ],
      });
    }

    // Extra docs-only unverified edit (should NOT trigger UNVERIFIED_EDITS)
    steps.push({
      step_index: idx++,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-20T10:10:00.000Z',
      model: 'gemini-4-neon-high',
      input_tokens: 1000,
      cache_read_tokens: 5000,
      output_tokens: 100,
      tool_calls: [{ name: 'write_file', args: { Path: join('docs', 'script.md') } }],
    });

    // 15 media reads + 10 code reads before CHECKPOINT
    const mediaCalls = Array.from({ length: 15 }, (_, k) => ({
      name: 'read_file',
      args: { Path: join('frames', `shot${k}.png`) },
    }));
    const codeCallsA = Array.from({ length: 10 }, (_, k) => ({
      name: 'read_file',
      args: { Path: join('src', `a${k}.ts`) },
    }));
    steps.push({
      step_index: idx++,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-20T10:11:00.000Z',
      model: 'gemini-4-neon-high',
      input_tokens: 1000,
      cache_read_tokens: 5000,
      output_tokens: 100,
      tool_calls: [...mediaCalls, ...codeCallsA],
    });
    steps.push({
      step_index: idx++,
      type: 'CHECKPOINT',
      created_at: '2026-12-20T10:12:00.000Z',
      content: 'Compacted',
    });
    const codeCallsB = Array.from({ length: 10 }, (_, k) => ({
      name: 'read_file',
      args: { Path: join('src', `b${k}.ts`) },
    }));
    steps.push({
      step_index: idx++,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-20T10:13:00.000Z',
      model: 'gemini-4-neon-high',
      input_tokens: 1000,
      cache_read_tokens: 5000,
      output_tokens: 100,
      tool_calls: codeCallsB,
    });

    writeJsonl(tp, steps);

    const report = generateHarnessReport({
      scope: 'recent',
      limit: 5,
      appDataDir,
      configDir,
      nowMs: Date.parse('2026-12-20T10:15:00.000Z'),
    });

    const codes = new Set(report.antiPatterns.map((a) => a.code));
    assert.equal(codes.has('UNVERIFIED_EDITS'), false);
    assert.equal(codes.has('RETRY_HOTSPOTS'), false);
    assert.equal(codes.has('CONTEXT_POLLUTION'), false);
    assert.equal(report.sessions[0].verificationRatePct, 100);
    assert.equal(report.sessions[0].maxDirectReadsInEpoch, 10);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('memory-vault initializes free-plan Obsidian config and report_engine suppresses intentional alerts', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-obsidian-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const memoryDir = join(appDataDir, 'scratch', 'harness_memory');
  const convId = '88888888-aaaa-bbbb-cccc-000000000008';
  const tp = join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(configDir, { recursive: true });
    const initRes = initMemoryVault({ memoryDir });
    assert.equal(initRes.ok, true);
    const corePlugins = JSON.parse(readFileSync(join(memoryDir, '.obsidian', 'core-plugins.json'), 'utf-8'));
    assert.equal(corePlugins.sync, false);
    assert.equal(corePlugins.publish, false);
    assert.equal(corePlugins.graph, true);
    assert.equal(existsSync(join(memoryDir, '00-Home.md')), true);

    const steps = [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-21T09:00:00.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 180000,
        cache_read_tokens: 40000,
        output_tokens: 500,
        tool_calls: [
          { name: 'edit_file', args: { Path: join('src', 'app.ts') } },
          { name: 'edit_file', args: { Path: join('src', 'app.ts') } },
          { name: 'edit_file', args: { Path: join('src', 'app.ts') } },
          { name: 'edit_file', args: { Path: join('src', 'app.ts') } },
        ],
      },
    ];
    writeJsonl(tp, steps);

    const savedNote = saveSessionNote(
      {
        sessionId: convId,
        project: 'demo-app',
        taskType: 'code',
        outcome: 'completed',
        intentionalPatterns: ['skip-verification-intentional', 'iterative-refinement', 'long-session-no-compact'],
        realFrictions: ['PowerShell quoting issue'],
        harnessLessons: ['Use explicit semicolon checks on Windows'],
        summary: 'Intentional rapid prototype session',
        date: '2026-12-21',
      },
      { memoryDir }
    );
    assert.equal(existsSync(savedNote.notePath), true);
    assert.equal(existsSync(savedNote.projectPath), true);

    const listed = listMemoryNotes({ memoryDir });
    assert.equal(listed.sessions.length, 1);
    assert.ok(searchMemoryNotes('PowerShell', { memoryDir }).length >= 1);

    const nowMs = Date.parse('2026-12-21T09:05:00.000Z');
    const report = generateHarnessReport({ scope: 'recent', limit: 5, appDataDir, configDir, memoryDir, nowMs });

    assert.equal(report.memory.vaultAvailable, true);
    assert.equal(report.memory.documentedSessions, 1);
    assert.equal(report.memory.suppressedCount >= 3, true);
    assert.equal(report.memory.realFrictions.length, 1);
    assert.equal(report.memory.harnessLessons.length, 1);

    const codes = new Set(report.antiPatterns.map((a) => a.code));
    assert.equal(codes.has('UNVERIFIED_EDITS'), false);
    assert.equal(codes.has('RETRY_HOTSPOTS'), false);
    assert.equal(codes.has('CONTEXT_BLOAT_NO_COMPACT'), false);

    const md = renderHarnessReportMarkdown(report);
    assert.match(md, /Memória de Sessões \(Vault Obsidian\)/);
    assert.match(md, /PowerShell quoting issue/);

    const exported = exportHarnessReport(report, { appDataDir, memoryDir, nowMs, markdown: md });
    assert.equal(existsSync(exported.vaultReportPath), true);
    const vaultReportContent = readFileSync(exported.vaultReportPath, 'utf-8');
    assert.match(vaultReportContent, /\[\[sessions\/2026-12-21-demo-app-88888888\]\]/);

    const existingScaffold = scaffoldSessionMemoryNote(convId, { appDataDir, configDir, memoryDir, nowMs });
    assert.equal(existingScaffold.ok, true);
    assert.equal(existingScaffold.alreadyExists, true);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('backfillSessionMemoryNotes infers task types, preserves existing notes, and Stop hook auto-scaffolds root sessions only', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-backfill-test-'));
  const appDataDir = join(tempRoot, 'antigravity');
  const configDir = join(tempRoot, 'config');
  const memoryDir = join(appDataDir, 'scratch', 'harness_memory');
  const stateDir = join(appDataDir, 'scratch', 'telemetry_state');

  const docsConv = '91111111-aaaa-bbbb-cccc-000000000001';
  const creativeConv = '92222222-aaaa-bbbb-cccc-000000000002';
  const existingConv = '93333333-aaaa-bbbb-cccc-000000000003';
  const hookRootConv = '94444444-aaaa-bbbb-cccc-000000000004';
  const hookSubConv = '95555555-aaaa-bbbb-cccc-000000000005';
  const tp = (id) => join(appDataDir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(configDir, { recursive: true });
    initMemoryVault({ memoryDir });

    // Pre-existing user note that MUST NEVER be overwritten
    const preserved = saveSessionNote(
      {
        sessionId: existingConv,
        project: 'custom-proj',
        taskType: 'refactor',
        outcome: 'completed',
        summary: 'USER_CUSTOM_CONTENT_PRESERVED',
        date: '2026-12-22',
      },
      { memoryDir }
    );

    writeJsonl(tp(docsConv), [
      { step_index: 1, type: 'USER_INPUT', created_at: '2026-12-22T10:00:00.000Z', content: 'write docs' },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-22T10:00:02.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1000, output_tokens: 100, tool_calls: [{ name: 'write_file', args: { Path: join('projects', 'demo-alpha', 'docs', 'guide.md') } }] },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: '2026-12-22T10:00:05.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1200, output_tokens: 100, tool_calls: [] },
    ]);

    writeJsonl(tp(creativeConv), [
      { step_index: 1, type: 'USER_INPUT', created_at: '2026-12-23T10:00:00.000Z', content: 'make video' },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-23T10:00:02.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1000, output_tokens: 100, tool_calls: [{ name: 'read_file', args: { Path: join('skills', 'presentation-deck', 'SKILL.md') } }] },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: '2026-12-23T10:00:05.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1200, output_tokens: 100, tool_calls: [] },
    ]);

    writeJsonl(tp(existingConv), [
      { step_index: 1, type: 'USER_INPUT', created_at: '2026-12-22T11:00:00.000Z', content: 'refactor' },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-22T11:00:02.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1000, output_tokens: 100, tool_calls: [] },
      { step_index: 3, type: 'PLANNER_RESPONSE', created_at: '2026-12-22T11:00:05.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1200, output_tokens: 100, tool_calls: [] },
    ]);

    // Backfill should create docsConv and creativeConv, skip existingConv without overwriting
    const bf = backfillSessionMemoryNotes({ appDataDir, configDir, memoryDir, minTurns: 2 });
    assert.equal(bf.ok, true);
    assert.equal(bf.created.length, 2);
    assert.equal(bf.skipped.some((s) => s.shortId === existingConv.slice(0, 8) && s.reason === 'already_exists'), true);

    const docsCreated = bf.created.find((c) => c.shortId === docsConv.slice(0, 8));
    const creativeCreated = bf.created.find((c) => c.shortId === creativeConv.slice(0, 8));
    assert.equal(docsCreated.taskType, 'docs');
    assert.equal(docsCreated.project, 'demo-alpha');
    assert.match(docsCreated.filename, /demo-alpha/);
    assert.equal(existsSync(join(memoryDir, 'projects', 'demo-alpha.md')), true);
    assert.equal(creativeCreated.taskType, 'creative-media');
    assert.match(readFileSync(preserved.notePath, 'utf-8'), /USER_CUSTOM_CONTENT_PRESERVED/);

    // Hook Stop auto-scaffold: root session (>= 5 invocations, has USER_INPUT) -> creates note
    writeJsonl(tp(hookRootConv), [
      { step_index: 1, type: 'USER_INPUT', created_at: '2026-12-24T12:00:00.000Z', content: 'fix bug' },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-24T12:00:02.000Z', model: 'gemini-4-neon-high', input_tokens: 500, cache_read_tokens: 1000, output_tokens: 100, tool_calls: [{ name: 'edit_file', args: { Path: join('sidecars', 'agent_monitor', 'report_engine.mjs') } }] },
    ]);
    await runHook({
      conversationId: hookRootConv,
      hookEventName: 'Stop',
      invocationNum: 5,
      transcriptPath: tp(hookRootConv),
      terminationReason: 'end_turn',
    }, { HARNESS_TELEMETRY_DIR: stateDir, HARNESS_MEMORY_DIR: memoryDir });

    const rootHookState = JSON.parse(readFileSync(join(stateDir, `${hookRootConv}.json`), 'utf-8'));
    assert.equal(rootHookState.memoryNoteScaffolded, true);
    const notesAfterRoot = listMemoryNotes({ memoryDir });
    assert.equal(notesAfterRoot.sessions.some((s) => s.name.includes(hookRootConv.slice(0, 8))), true);

    // Hook Stop auto-scaffold: subagent transcript (no USER_INPUT) -> MUST NOT create note
    writeJsonl(tp(hookSubConv), [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-24T12:01:00.000Z', model: 'gemini-4-flash', input_tokens: 300, cache_read_tokens: 500, output_tokens: 50, tool_calls: [] },
    ]);
    await runHook({
      conversationId: hookSubConv,
      hookEventName: 'Stop',
      invocationNum: 6,
      transcriptPath: tp(hookSubConv),
      terminationReason: 'end_turn',
    }, { HARNESS_TELEMETRY_DIR: stateDir, HARNESS_MEMORY_DIR: memoryDir });

    const subHookState = JSON.parse(readFileSync(join(stateDir, `${hookSubConv}.json`), 'utf-8'));
    assert.equal(subHookState.memoryNoteScaffolded, true);
    const notesAfterSub = listMemoryNotes({ memoryDir });
    assert.equal(notesAfterSub.sessions.some((s) => s.name.includes(hookSubConv.slice(0, 8))), false);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('syncMemoryVault syncs two devices via bare remote and blocks leaks, conflicts, and public harness remote', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-sync-test-'));
  const bareRemote = join(tempRoot, 'memory-remote.git');
  const deviceA = join(tempRoot, 'device-a');
  const deviceB = join(tempRoot, 'device-b');
  const publicGuardVault = join(tempRoot, 'public-guard');

  const initVaultRepo = (dir, remoteUrl) => {
    initMemoryVault({ memoryDir: dir });
    execFileSync('git', ['-C', dir, 'init', '-b', 'main'], { stdio: 'pipe' });
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test User'], { stdio: 'pipe' });
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@users.noreply.github.com'], { stdio: 'pipe' });
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', remoteUrl], { stdio: 'pipe' });
  };

  try {
    mkdirSync(bareRemote, { recursive: true });
    execFileSync('git', ['init', '--bare', '-b', 'main', bareRemote], { stdio: 'pipe' });

    // 1. Device A saves note + local workspace.json -> sync commits & pushes, workspace excluded
    initVaultRepo(deviceA, bareRemote);
    saveSessionNote(
      { sessionId: 'aaaa1111-1111-1111-1111-111111111111', project: 'alpha', taskType: 'code', summary: 'Device A initial note' },
      { memoryDir: deviceA }
    );
    writeFileSync(join(deviceA, '.obsidian', 'workspace.json'), '{"local":true}', 'utf-8');

    const syncA1 = syncMemoryVault({ memoryDir: deviceA, skipOsUser: true, message: 'chore(memory): test device-a' });
    assert.equal(syncA1.ok, true);
    assert.equal(syncA1.committed, true);
    assert.equal(syncA1.pushed, true);
    const trackedA = execFileSync('git', ['-C', deviceA, 'ls-files'], { encoding: 'utf-8' });
    assert.equal(trackedA.includes('workspace.json'), false);

    // 2. Device B starts fresh, pulls A, saves B note, syncs -> A pulls B note via pullOnly
    initVaultRepo(deviceB, bareRemote);
    const syncBPull = syncMemoryVault({ memoryDir: deviceB, skipOsUser: true, noPush: true });
    assert.equal(syncBPull.ok, true);
    // Align cleanly by removing unrelated local starter files if needed: verify note from A arrived
    const notesB1 = listMemoryNotes({ memoryDir: deviceB });
    assert.equal(notesB1.sessions.some((s) => s.name.includes('aaaa1111')), true);

    saveSessionNote(
      { sessionId: 'bbbb2222-2222-2222-2222-222222222222', project: 'beta', taskType: 'docs', summary: 'Device B note' },
      { memoryDir: deviceB }
    );
    const syncB2 = syncMemoryVault({ memoryDir: deviceB, skipOsUser: true });
    assert.equal(syncB2.ok, true);
    assert.equal(syncB2.committed, true);
    assert.equal(syncB2.pushed, true);

    const syncAPull = syncMemoryVault({ memoryDir: deviceA, pullOnly: true, skipOsUser: true });
    assert.equal(syncAPull.ok, true);
    assert.equal(syncAPull.pulled, true);
    assert.equal(syncAPull.pushed, false);
    const notesA2 = listMemoryNotes({ memoryDir: deviceA });
    assert.equal(notesA2.sessions.some((s) => s.name.includes('bbbb2222')), true);

    // 3. Leak guard blocks fake token & personal email and auto-unstages everything
    const leakFile = join(deviceA, 'sessions', '2026-12-28-leak-test.md');
    const fakeTok = 'ghp' + '_1234567890abcdef1234567890';
    const fakeMail = 'alice' + '@gmail.com';
    writeFileSync(leakFile, `---\ntype: session-memory\n---\n${fakeTok}\n${fakeMail}\n`, 'utf-8');
    const syncLeak = syncMemoryVault({ memoryDir: deviceA, skipOsUser: true });
    assert.equal(syncLeak.ok, false);
    assert.equal(syncLeak.stage, 'audit');
    assert.equal(syncLeak.blockers.length >= 2, true);
    const stagedAfterLeak = execFileSync('git', ['-C', deviceA, 'diff', '--cached', '--name-only'], { encoding: 'utf-8' }).trim();
    assert.equal(stagedAfterLeak, '');
    rmSync(leakFile, { force: true });

    // 4. Conflict-marker guard aborts sync
    const conflictFile = join(deviceA, 'sessions', '2026-12-28-conflict-test.md');
    writeFileSync(conflictFile, '<<<<<<< HEAD\nfoo\n=======\nbar\n>>>>>>> origin/main\n', 'utf-8');
    const syncConflict = syncMemoryVault({ memoryDir: deviceA, skipOsUser: true });
    assert.equal(syncConflict.ok, false);
    assert.equal(syncConflict.stage, 'conflict-check');
    rmSync(conflictFile, { force: true });

    // 5. Public big-harness remote guard (including pushurl override & trailing slash)
    initVaultRepo(publicGuardVault, 'https://github.com/example/private-memory.git');
    execFileSync('git', ['-C', publicGuardVault, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/big-harness/'], { stdio: 'pipe' });
    const syncPub = syncMemoryVault({ memoryDir: publicGuardVault, skipOsUser: true });
    assert.equal(syncPub.ok, false);
    assert.equal(syncPub.blockers[0].rule, 'public-harness-guard');

    // 5b. Invalid remote/branch flag injection rejected
    const badRemote = syncMemoryVault({ memoryDir: deviceA, remote: '-u', skipOsUser: true });
    assert.equal(badRemote.ok, false);
    assert.equal(badRemote.blockers[0].rule, 'invalid-remote');

    const badBranch = syncMemoryVault({ memoryDir: deviceA, branch: '--all', skipOsUser: true });
    assert.equal(badBranch.ok, false);
    assert.equal(badBranch.blockers[0].rule, 'invalid-branch');

    // 5c. Non-ASCII forbidden filename caught despite core.quotepath even if force-staged
    const nonAsciiForbidden = join(deviceA, 'sessions', 'café.env');
    writeFileSync(nonAsciiForbidden, 'FOO=bar\n', 'utf-8');
    execFileSync('git', ['-C', deviceA, 'add', '-f', 'sessions/café.env'], { stdio: 'pipe' });
    const syncNonAscii = syncMemoryVault({ memoryDir: deviceA, skipOsUser: true });
    assert.equal(syncNonAscii.ok, false);
    assert.equal(syncNonAscii.stage, 'audit');
    assert.equal(syncNonAscii.blockers.some((b) => b.rule === 'forbidden-file'), true);
    rmSync(nonAsciiForbidden, { force: true });

    // 6. Dry-run leaves repo untouched & unstaged
    const dryFile = join(deviceA, 'sessions', '2026-12-28-dry-note.md');
    writeFileSync(dryFile, '---\ntype: session-memory\n---\nClean dry-run note\n', 'utf-8');
    const syncDry = syncMemoryVault({ memoryDir: deviceA, dryRun: true, skipOsUser: true });
    assert.equal(syncDry.ok, true);
    assert.equal(syncDry.dryRun, true);
    assert.equal(syncDry.committed, false);
    assert.equal(syncDry.pushed, false);
    assert.equal(syncDry.stagedFiles.some((f) => f.includes('2026-12-28-dry-note.md')), true);
    const stagedAfterDry = execFileSync('git', ['-C', deviceA, 'diff', '--cached', '--name-only'], { encoding: 'utf-8' }).trim();
    assert.equal(stagedAfterDry, '');
    rmSync(dryFile, { force: true });
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('triggerBackgroundMemorySync enforces cooldown, writes sanitized log, and fires from Stop hook', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bh-autosync-test-'));
  const vaultNoGit = join(tempRoot, 'vault-nogit');
  const vaultDir = join(tempRoot, 'vault-git');
  const stateDir = join(tempRoot, 'state');
  const appDataDir = join(tempRoot, 'antigravity');
  const hookConv = '99999999-8888-7777-6666-555555555555';
  const tp = join(appDataDir, 'brain', hookConv, '.system_generated', 'logs', 'transcript.jsonl');

  try {
    mkdirSync(stateDir, { recursive: true });
    initMemoryVault({ memoryDir: vaultNoGit });

    // 1. Non-git vault is skipped safely
    const noGitRes = triggerBackgroundMemorySync({ memoryDir: vaultNoGit, stateDir, dryRun: true });
    assert.equal(noGitRes.triggered, false);
    assert.equal(noGitRes.reason, 'not_git_repo');

    // 2. Disabled via env var
    initMemoryVault({ memoryDir: vaultDir });
    execFileSync('git', ['-C', vaultDir, 'init', '-b', 'main'], { stdio: 'pipe' });
    execFileSync('git', ['-C', vaultDir, 'remote', 'add', 'origin', 'https://github.com/example/private-memory.git'], { stdio: 'pipe' });
    const oldDisable = process.env.HARNESS_DISABLE_AUTO_MEMORY_SYNC;
    process.env.HARNESS_DISABLE_AUTO_MEMORY_SYNC = '1';
    try {
      const disRes = triggerBackgroundMemorySync({ memoryDir: vaultDir, stateDir, dryRun: true });
      assert.equal(disRes.triggered, false);
      assert.equal(disRes.reason, 'disabled');
    } finally {
      if (oldDisable === undefined) delete process.env.HARNESS_DISABLE_AUTO_MEMORY_SYNC;
      else process.env.HARNESS_DISABLE_AUTO_MEMORY_SYNC = oldDisable;
    }

    // 3. Triggers detached dry-run sync, enforces cooldown, and writes JSON log line
    const t0 = Date.parse('2026-12-28T05:00:00.000Z');
    const first = triggerBackgroundMemorySync({
      memoryDir: vaultDir,
      stateDir,
      dryRun: true,
      skipOsUser: true,
      cooldownMs: 60_000,
      nowMs: t0,
    });
    assert.equal(first.triggered, true);
    assert.equal(existsSync(first.stateFile), true);

    const second = triggerBackgroundMemorySync({
      memoryDir: vaultDir,
      stateDir,
      dryRun: true,
      skipOsUser: true,
      cooldownMs: 60_000,
      nowMs: t0 + 10_000,
    });
    assert.equal(second.triggered, false);
    assert.equal(second.reason, 'cooldown');

    // Poll briefly for detached child to append log entry
    let logLine = '';
    for (let i = 0; i < 40; i++) {
      if (existsSync(first.logFile)) {
        const raw = readFileSync(first.logFile, 'utf-8').trim();
        if (raw) {
          logLine = raw.split(/\r?\n/)[0];
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(logLine, 'expected background sync to append a log line');
    const parsed = JSON.parse(logLine);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.dryRun, true);

    // 4. Stop hook triggers background sync without blocking { decision: 'allow' }
    const hookStateDir = join(tempRoot, 'hook-state');
    mkdirSync(hookStateDir, { recursive: true });
    writeJsonl(tp, [
      { step_index: 1, type: 'USER_INPUT', created_at: '2026-12-28T05:00:00.000Z', content: 'test auto sync' },
      { step_index: 2, type: 'PLANNER_RESPONSE', created_at: '2026-12-28T05:00:02.000Z', model: 'gemini-4-neon-high', input_tokens: 100, cache_read_tokens: 200, output_tokens: 50, tool_calls: [] },
    ]);
    const hookRes = await runHook({
      conversationId: hookConv,
      hookEventName: 'Stop',
      invocationNum: 5,
      transcriptPath: tp,
      terminationReason: 'end_turn',
    }, {
      HARNESS_TELEMETRY_DIR: hookStateDir,
      HARNESS_MEMORY_DIR: vaultDir,
      HARNESS_MEMORY_SYNC_DRY_RUN: '1',
      HARNESS_MEMORY_SYNC_SKIP_OS_USER: '1',
      HARNESS_MEMORY_SYNC_COOLDOWN_MS: '60000',
    });
    assert.equal(hookRes.code, 0);
    assert.deepEqual(JSON.parse(hookRes.stdout), { decision: 'allow' });
    assert.equal(existsSync(join(hookStateDir, 'memory-sync-state.json')), true);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('validate.mjs passes on the repository with 0 errors', () => {
  const out = execFileSync(process.execPath, [VALIDATE_SCRIPT], { encoding: 'utf-8' });
  assert.match(out, /\[OK\] big-harness validation passed/);
});
