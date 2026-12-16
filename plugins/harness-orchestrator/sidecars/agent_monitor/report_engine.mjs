import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  buildTelemetrySnapshot,
  findAppDataDir,
  readConfiguredRoster,
  readInstalledSkills,
} from './telemetry_core.mjs';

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
    for (const hs of diag.retryHotspots || []) {
      retryHotspotList.push({
        shortId: detail.conversationId.slice(0, 8),
        file: hs.file,
        edits: hs.edits,
      });
    }

    sessions.push({
      conversationId: detail.conversationId,
      shortId: detail.conversationId.slice(0, 8),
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
      verificationRatePct: ec.verificationRatePct ?? 100,
      alerts: detail.alerts || [],
      mtimeMs: detail.mtimeMs || 0,
    });

    if (t.turns >= 5 && (t.inputTokens + t.cacheReadTokens) >= 20000 && t.cacheHitRatePct < 70) {
      cacheThrashingSessions.push(`${detail.conversationId.slice(0, 8)} (${t.cacheHitRatePct}%)`);
    }

    const pendingHookUnverified = Number(detail.hookState?.editsSinceVerify || 0);
    if ((ec.totalEdits > 0 && ec.verificationRatePct < 80) || pendingHookUnverified > 0) {
      unverifiedEditSessions.push(
        `${detail.conversationId.slice(0, 8)} (${ec.verificationRatePct}%, pendentes=${Math.max(ec.unverifiedEdits || 0, pendingHookUnverified)})`
      );
    }

    const peakWin = Number(ch.peakContextWindow || 0);
    if (peakWin >= 150000 && Number(ch.compactCount || 0) === 0) {
      contextBloatSessions.push(`${detail.conversationId.slice(0, 8)} (pico ${fmtNum(peakWin)} tok, 0 compacts)`);
      if (peakWin >= 200000) hasSevereBloat = true;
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

    const directReads = Number(diag.directReadFiles || 0);
    if (directReads >= 25) {
      contextPollutionSessions.push(`${detail.conversationId.slice(0, 8)} (${directReads} leituras diretas no Orquestrador)`);
    } else if (directReads >= 12 && !usedContextMapper) {
      contextPollutionSessions.push(`${detail.conversationId.slice(0, 8)} (${directReads} leituras diretas sem context-mapper)`);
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

  lines.push('## 4. Anti-Padrões Detectados');
  if (!report.antiPatterns?.length) {
    lines.push('- Nenhum anti-padrão relevante detectado nas sessões analisadas.');
  } else {
    for (const ap of report.antiPatterns) {
      lines.push(`- **[${String(ap.severity).toUpperCase()}] ${ap.title}** (\`${ap.code}\`): ${ap.evidence}`);
    }
  }
  lines.push('');

  lines.push('## 5. Ações Recomendadas para Evoluir o `big-harness`');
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

  return {
    ok: true,
    outputDir,
    filename: mdName,
    markdownPath,
    jsonPath,
    generatedAt: report?.generatedAt || new Date().toISOString(),
  };
}
