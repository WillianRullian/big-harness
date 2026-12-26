import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPORT_ENGINE_PATH = join(
  __dirname,
  '..',
  'plugins',
  'harness-orchestrator',
  'sidecars',
  'agent_monitor',
  'report_engine.mjs'
);
const {
  backfillSessionMemoryNotes,
  generateHarnessReport,
  renderHarnessReportMarkdown,
  exportHarnessReport,
} = await import(pathToFileURL(REPORT_ENGINE_PATH).href);

export function analyzeTraces(options = {}) {
  return generateHarnessReport({ ...options, scope: options.scope || 'recent' });
}

function parseCliArgs(argv) {
  let limit = 10;
  let minTurns = 2;
  let json = false;
  let markdown = false;
  let exportFiles = false;
  let backfillMemory = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--markdown' || arg === '--md') {
      markdown = true;
    } else if (arg === '--export') {
      exportFiles = true;
    } else if (arg === '--backfill-memory') {
      backfillMemory = true;
    } else if (arg === '--min-turns' && argv[i + 1]) {
      minTurns = Math.max(1, Number(argv[++i]) || 2);
    } else if (arg === '--limit' && argv[i + 1]) {
      limit = Math.max(1, Number(argv[++i]) || 10);
    }
  }
  return { limit, minTurns, json, markdown, exportFiles, backfillMemory };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const { limit, minTurns, json, markdown, exportFiles, backfillMemory } = parseCliArgs(process.argv.slice(2));
  if (backfillMemory) {
    const res = backfillSessionMemoryNotes({ minTurns });
    if (json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`[OK] Obsidian memory backfill complete (${res.totalRootConversations} root session(s))`);
      console.log(`  - Vault   : ${res.memoryDir}`);
      console.log(`  - Created : ${res.created.length}`);
      for (const c of res.created) {
        console.log(`    + ${c.filename} (${c.taskType}, ${c.project})`);
      }
      console.log(`  - Skipped : ${res.skipped.length}`);
    }
    process.exit(0);
  }

  const report = analyzeTraces({ limit });

  if (exportFiles) {
    const saved = exportHarnessReport(report);
    if (json) {
      console.log(JSON.stringify({ saved, report }, null, 2));
    } else {
      console.log(`[OK] Relatório salvo em:\n  - Markdown: ${saved.markdownPath}\n  - JSON:     ${saved.jsonPath}`);
    }
    if (!markdown) process.exit(0);
  }

  if (markdown) {
    console.log(renderHarnessReportMarkdown(report));
    process.exit(0);
  }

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
