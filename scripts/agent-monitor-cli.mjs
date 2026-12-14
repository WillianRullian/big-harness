import { pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';

const sidecarDir = join(
  homedir(),
  '.gemini',
  'config',
  'plugins',
  'harness-orchestrator',
  'sidecars',
  'agent_monitor'
);

const { buildTelemetrySnapshot } = await import(pathToFileURL(join(sidecarDir, 'telemetry_core.mjs')).href);
const { generateHarnessReport, renderHarnessReportMarkdown } = await import(pathToFileURL(join(sidecarDir, 'report_engine.mjs')).href);

const args = process.argv.slice(2);
const wantsReport = args.includes('--report');
const targetConvId = args.find((a) => !a.startsWith('--')) || '';

if (wantsReport) {
  const report = generateHarnessReport({
    scope: targetConvId ? 'current' : 'recent',
    conversationId: targetConvId,
    limit: 10,
  });
  console.log(renderHarnessReportMarkdown(report));
  process.exit(0);
}

const snapshot = buildTelemetrySnapshot(targetConvId);

const fmt = (n) => Number(n || 0).toLocaleString('en-US');

console.log('========================================================================');
console.log(' HARNESS AGENT & TOKEN TELEMETRY MONITOR');
console.log(` Generated At: ${snapshot.generatedAt} | Hooks Active: ${snapshot.hooksActive ? 'YES' : 'NO (transcript mode)'}`);
console.log('========================================================================');

if (!snapshot.primary) {
  console.log('No readable conversation transcripts found.');
  process.exit(0);
}

const p = snapshot.primary;
const t = p.totals;
const netTotal = t.inputTokens + t.outputTokens;

console.log(`Session ID      : ${p.conversationId} | Subagents Linked: ${p.subagentCount || 0}`);
console.log(`Selected Model  : ${p.selectedModel} | Current Phase: ${p.currentPhase} | Live: ${p.isLive ? 'ACTIVE' : 'IDLE'}`);
console.log(`Context Window  : ${fmt(p.contextHealth?.currentContextWindow || 0)} tokens | Compacts: ${p.contextHealth?.compactCount || 0}`);
console.log(`Total Used      : ${fmt(t.totalTokens)} tokens (Net In+Out: ${fmt(netTotal)})`);
console.log(`  - Input New   : ${fmt(t.inputTokens)}`);
console.log(`  - Cache Read  : ${fmt(t.cacheReadTokens)} (${t.cacheHitRatePct}% cache efficiency)`);
console.log(`  - Output Gen  : ${fmt(t.outputTokens)}`);
console.log(`Throughput      : Output Avg ${t.avgOutputTokSec} tok/s (Latest: ${t.latestOutputTokSec} tok/s) | Ctx Avg ${t.avgTotalTokSec} tok/s`);
if (Array.isArray(p.alerts) && p.alerts.length > 0) {
  console.log('');
  console.log('--- ALERTS ---');
  for (const al of p.alerts) {
    console.log(`  [${String(al.severity || 'info').toUpperCase()}] ${al.code}: ${al.message}`);
  }
}
console.log('');
console.log('--- AGENTS & SUBAGENTS ---');
console.table(
  p.agents.map((a) => ({
    Agent: a.label,
    Status: a.status,
    Model: a.model,
    Turns: a.turns,
    Delegated: a.delegatedCalls,
    'Out tok/s': a.avgOutputTokSec,
    'Ctx tok/s': a.avgTotalTokSec,
    Input: fmt(a.inputTokens),
    Cache: fmt(a.cacheReadTokens),
    Output: fmt(a.outputTokens),
    Total: fmt(a.totalTokens),
  }))
);

console.log('--- RECENT TURNS (LAST 12) ---');
console.table(
  p.recentTurns.slice(0, 12).map((r) => ({
    Step: `#${r.stepIndex}`,
    Agent: r.agentLabel,
    Model: r.model,
    'Dur(s)': r.durationSec > 0 ? r.durationSec : '-',
    Src: r.durationSource,
    'Out tok/s': r.outputTokSec,
    'Ctx tok/s': r.totalTokSec,
    In: fmt(r.inputTokens),
    Cache: fmt(r.cacheReadTokens),
    Out: fmt(r.outputTokens),
  }))
);

console.log(`Global Accessible Summary (${snapshot.globalTotals.conversations} session(s)): ${fmt(snapshot.globalTotals.totalTokens)} total tokens.`);
