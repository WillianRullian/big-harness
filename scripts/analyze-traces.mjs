import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORE_PATH = join(__dirname, '..', 'plugins', 'harness-orchestrator', 'sidecars', 'agent_monitor', 'telemetry_core.mjs');
const { buildTelemetrySnapshot } = await import(pathToFileURL(CORE_PATH).href);

export function analyzeTraces(options = {}) {
  const limit = Math.max(1, Number(options.limit) || 10);
  const snapshotOpts = {
    ...(options.appDataDir !== undefined ? { appDataDir: options.appDataDir } : {}),
    ...(options.configDir !== undefined ? { configDir: options.configDir } : {}),
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {}),
  };

  const overview = buildTelemetrySnapshot('', snapshotOpts);
  const targets = (overview.conversations || []).slice(0, limit);

  const sessions = [];
  const agentAgg = new Map();
  const coordinationTaxFlags = [];

  for (const conv of targets) {
    const detail = buildTelemetrySnapshot(conv.conversationId, snapshotOpts).primary;
    if (!detail) continue;

    const t = detail.totals || {};
    const netTokens = (t.inputTokens || 0) + (t.outputTokens || 0);
    sessions.push({
      conversationId: detail.conversationId,
      selectedModel: detail.selectedModel,
      currentPhase: detail.currentPhase,
      totalTokens: t.totalTokens || 0,
      netTokens,
      cacheHitRatePct: t.cacheHitRatePct || 0,
      avgOutputTokSec: t.avgOutputTokSec || 0,
      subagentCount: detail.subagentCount || 0,
      alerts: detail.alerts || [],
    });

    for (const a of detail.agents || []) {
      const engaged = a.turns > 0 || a.delegatedCalls > 0 || (Array.isArray(a.instances) && a.instances.length > 0);
      if (!engaged) continue;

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
            reason: `Single-turn delegation (${inst.totalTokens} tokens) — consider Agentless fast-path if scope <= 3 files`,
          });
        }
      }
    }
  }

  const grandTotalTokens = sessions.reduce((s, x) => s + x.totalTokens, 0);
  const topAgents = [...agentAgg.values()]
    .map((a) => ({
      ...a,
      sharePct: grandTotalTokens > 0 ? Number(((a.totalTokens / grandTotalTokens) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  return {
    generatedAt: overview.generatedAt,
    analyzedSessions: sessions.length,
    totalRootConversations: (overview.conversations || []).length,
    grandTotalTokens,
    sessions,
    topAgents,
    coordinationTaxFlags,
  };
}

function parseCliArgs(argv) {
  let limit = 10;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--limit' && argv[i + 1]) {
      limit = Math.max(1, Number(argv[++i]) || 10);
    }
  }
  return { limit, json };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const { limit, json } = parseCliArgs(process.argv.slice(2));
  const report = analyzeTraces({ limit });

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  const fmt = (n) => Number(n || 0).toLocaleString('en-US');
  console.log('========================================================================');
  console.log(` HARNESS TRACE ANALYZER (${report.analyzedSessions}/${report.totalRootConversations} root session(s))`);
  console.log(` Total Tokens: ${fmt(report.grandTotalTokens)}`);
  console.log('========================================================================');

  if (report.sessions.length === 0) {
    console.log('No readable root sessions found.');
    process.exit(0);
  }

  console.log('--- SESSIONS ---');
  console.table(
    report.sessions.map((s) => ({
      Session: s.conversationId.slice(0, 8),
      Model: s.selectedModel,
      Phase: s.currentPhase,
      Subagents: s.subagentCount,
      'Cache %': `${s.cacheHitRatePct}%`,
      'Out tok/s': s.avgOutputTokSec,
      Net: fmt(s.netTokens),
      Total: fmt(s.totalTokens),
      Alerts: s.alerts.length,
    }))
  );

  console.log('--- TOP AGENTS BY TOKEN SHARE ---');
  console.table(
    report.topAgents.map((a) => ({
      Agent: a.label,
      Turns: a.turns,
      Delegated: a.delegatedCalls,
      'Share %': `${a.sharePct}%`,
      Input: fmt(a.inputTokens),
      Cache: fmt(a.cacheReadTokens),
      Output: fmt(a.outputTokens),
      Total: fmt(a.totalTokens),
    }))
  );

  if (report.coordinationTaxFlags.length > 0) {
    console.log('--- COORDINATION TAX & EFFICIENCY FLAGS ---');
    for (const f of report.coordinationTaxFlags) {
      console.log(`  - [${f.conversationId.slice(0, 8)}] ${f.agentId}: ${f.reason}`);
    }
  }
}
