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
const VALIDATE_SCRIPT = join(REPO_ROOT, 'scripts', 'validate.mjs');

const { buildTelemetrySnapshot } = await import(pathToFileURL(CORE_PATH).href);
const { analyzeTraces } = await import(pathToFileURL(ANALYZER_PATH).href);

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

    // Edit tracking: increment on edit_file/write_file, reset on successful run_command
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

    let parentState = JSON.parse(readFileSync(join(stateDir, `${parentId}.json`), 'utf-8'));
    assert.equal(parentState.editsSinceVerify, 2);

    const verifyRes = await runHook({
      conversationId: parentId,
      hookEventName: 'PostToolUse',
      stepIdx: 16,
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

test('validate.mjs passes on the repository with 0 errors', () => {
  const out = execFileSync(process.execPath, [VALIDATE_SCRIPT], { encoding: 'utf-8' });
  assert.match(out, /\[OK\] big-harness validation passed/);
});
