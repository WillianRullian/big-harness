(() => {
  const POLL_MS = 1500;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const TAB_ORDER = ['agents', 'turns', 'reports'];
  let selectedConvId = '';
  let activeTab = 'agents';
  let lastSignature = '';
  let lastReportPayload = null;
  let reportLoadedForKey = '';
  let reportFeedbackTimer = null;

  function currentConv() {
    return selectedConvId || window.sidecar?.conversationId || params.get('conversationId') || '';
  }

  async function getJson(path) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    const res = await f(path, { method: 'GET' });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return res.json();
  }

  const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');
  const fmtRate = (n) => (Number(n) > 0 ? `${Number(n).toFixed(1)} tok/s` : '—');
  const fmtPct = (n) => `${Number(n || 0).toFixed(1)}%`;

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const fmtCompactDate = (ms) => {
    if (!ms || Number(ms) <= 0) return '';
    try {
      const d = new Date(ms);
      return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
        + ' '
        + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  function setTab(nextTab) {
    activeTab = TAB_ORDER.includes(nextTab) ? nextTab : 'agents';

    for (const tab of TAB_ORDER) {
      const isSelected = activeTab === tab;
      const btn = $(`tabbtn-${tab}`);
      const panel = $(`tab-${tab}`);
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
      panel.hidden = !isSelected;
      panel.classList.toggle('active', isSelected);
    }

    if (activeTab === 'reports') {
      const key = `${$('report-scope').value}|${currentConv()}`;
      if (!lastReportPayload || reportLoadedForKey !== key) {
        loadReport();
      }
    }
  }

  for (const tab of TAB_ORDER) {
    const btn = $(`tabbtn-${tab}`);
    btn.addEventListener('click', () => setTab(tab));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const idx = TAB_ORDER.indexOf(activeTab);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const next = TAB_ORDER[(idx + delta + TAB_ORDER.length) % TAB_ORDER.length];
        setTab(next);
        $(`tabbtn-${next}`).focus();
      }
    });
  }

  function renderConversations(list, activeId) {
    const sel = $('conv-select');
    const badge = $('conv-single-badge');
    const target = selectedConvId || activeId || '';
    const seen = new Set();
    const nextOptions = [];

    for (const c of list || []) {
      if (!c?.conversationId || seen.has(c.conversationId)) continue;
      seen.add(c.conversationId);
      const subSuffix = c.subagentCount > 0 ? ` · ${c.subagentCount} sub` : '';
      const dateStr = fmtCompactDate(c.mtimeMs);
      const dateSuffix = dateStr ? ` · ${dateStr}` : '';
      nextOptions.push({
        value: c.conversationId,
        subagentCount: c.subagentCount || 0,
        label: `${c.conversationId.slice(0, 8)} · ${c.selectedModel || 'Auto'}${subSuffix} (${fmt(c.totals?.totalTokens)} tok)${dateSuffix}`,
      });
    }

    const sig = JSON.stringify(nextOptions) + '|' + target;
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;

    sel.innerHTML = '';
    if (nextOptions.length <= 1) {
      sel.classList.add('hidden');
      if (nextOptions.length === 1) {
        const only = nextOptions[0];
        const subText = only.subagentCount > 0 ? ` · ${only.subagentCount} sub` : '';
        badge.textContent = `1 sessão${subText}`;
        badge.title = only.label;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
        badge.textContent = '';
      }
      return;
    }

    badge.classList.add('hidden');
    sel.classList.remove('hidden');
    for (const item of nextOptions) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if (item.value === target) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function renderInstanceRow(inst) {
    const label = inst.role || (inst.conversationId ? inst.conversationId.slice(0, 8) : 'instância');
    const detail = inst.status === 'ACTIVE' && inst.currentTool
      ? `Executando: ${inst.currentTool}`
      : `${inst.turns} turnos · ${fmt(inst.totalTokens)} tok`;
    return `
      <div class="instance-row">
        <div class="instance-main">
          <span class="instance-role">${escapeHtml(label)}</span>
          <span class="instance-meta">${escapeHtml(detail)} · ${escapeHtml(inst.model || 'inherit')}</span>
        </div>
        <span class="status-tag status-${escapeHtml(inst.status)}">${escapeHtml(inst.status)}</span>
      </div>
    `;
  }

  function renderAgentCard(a, sessionTotal) {
    const sharePct = sessionTotal > 0 ? Math.min(100, Math.round((a.totalTokens / sessionTotal) * 100)) : 0;
    const turnsText = a.delegatedCalls > 0
      ? `${a.turns} turnos · ${a.delegatedCalls} deleg.`
      : `${a.turns} turnos`;
    const activityText = a.status === 'ACTIVE' && a.currentTool
      ? `Executando: ${a.currentTool}`
      : (a.lastActivity || a.role || 'Sem atividade registrada');
    const instancesHtml = Array.isArray(a.instances) && a.instances.length > 0
      ? `<div class="agent-instances">${a.instances.map(renderInstanceRow).join('')}</div>`
      : '';

    return `
      <article class="agent-card">
        <div class="agent-head">
          <div class="agent-title-group">
            <span class="agent-name">${escapeHtml(a.label)}</span>
            <span class="status-tag status-${escapeHtml(a.status)}">${escapeHtml(a.status)}</span>
          </div>
          <span class="model-chip" title="${escapeHtml(a.model)}">${escapeHtml(a.model)}</span>
        </div>
        <p class="agent-activity">${escapeHtml(activityText)} · ${escapeHtml(turnsText)}</p>
        <div class="share-track" title="${sharePct}% dos tokens da sessão">
          <span class="share-fill" style="width: ${sharePct}%"></span>
        </div>
        <div class="metrics-grid">
          <div class="metric">
            <span class="metric-k">Out tok/s</span>
            <span class="metric-v">${fmtRate(a.avgOutputTokSec)}</span>
          </div>
          <div class="metric">
            <span class="metric-k">Ctx tok/s</span>
            <span class="metric-v">${fmtRate(a.avgTotalTokSec)}</span>
          </div>
          <div class="metric">
            <span class="metric-k">Input</span>
            <span class="metric-v">${fmt(a.inputTokens)}</span>
          </div>
          <div class="metric">
            <span class="metric-k">Cache</span>
            <span class="metric-v">${fmt(a.cacheReadTokens)}</span>
          </div>
          <div class="metric">
            <span class="metric-k">Output</span>
            <span class="metric-v">${fmt(a.outputTokens)}</span>
          </div>
          <div class="metric">
            <span class="metric-k">Total (${sharePct}%)</span>
            <span class="metric-v">${fmt(a.totalTokens)}</span>
          </div>
        </div>
        ${instancesHtml}
      </article>
    `;
  }

  function renderStandbyRow(a) {
    return `
      <div class="standby-row">
        <div class="standby-main">
          <span class="standby-name">${escapeHtml(a.label)}</span>
          <span class="standby-tools">${escapeHtml(a.role || 'Subagente configurado')}</span>
        </div>
        <div class="standby-right">
          <span class="model-chip">${escapeHtml(a.model)}</span>
          <span class="status-tag status-STANDBY">STANDBY</span>
        </div>
      </div>
    `;
  }

  function renderTurnCard(turn) {
    const dur = turn.durationSec > 0 ? `${turn.durationSec.toFixed(1)}s` : '—';
    const toolsText = Array.isArray(turn.tools) && turn.tools.length
      ? turn.tools.join(', ')
      : 'Resposta final';

    return `
      <article class="turn-card">
        <div class="turn-head">
          <div class="agent-title-group">
            <span class="turn-step">#${turn.stepIndex}</span>
            <span class="turn-agent">${escapeHtml(turn.agentLabel)}</span>
          </div>
          <span class="model-chip">${escapeHtml(turn.model)}</span>
        </div>
        <p class="agent-activity">${escapeHtml(toolsText)} · Duração: ${dur}</p>
        <div class="turn-tokens">
          <span>Out: <strong>${fmtRate(turn.outputTokSec)}</strong></span>
          <span>Ctx: <strong>${fmtRate(turn.totalTokSec)}</strong></span>
          <span>In: ${fmt(turn.inputTokens)}</span>
          <span>Cache: ${fmt(turn.cacheReadTokens)}</span>
          <span>Out: ${fmt(turn.outputTokens)}</span>
          <span>Total: <strong>${fmt(turn.totalTokens)}</strong></span>
        </div>
      </article>
    `;
  }

  function render(data) {
    const sig = JSON.stringify({
      hooksActive: data?.hooksActive,
      primary: data?.primary,
      conversations: data?.conversations,
      globalTotals: data?.globalTotals,
    });
    if (sig === lastSignature) return;
    lastSignature = sig;

    const p = data?.primary;
    const global = data?.globalTotals || {};

    $('global-badge').textContent = `Global (${global.conversations || 0} sessões): ${fmt(global.totalTokens)} tokens`;
    $('hooks-badge').textContent = data?.hooksActive ? 'Hooks: ativos (ms)' : 'Hooks: via transcript';
    $('updated-at').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`;

    renderConversations(data?.conversations, p?.conversationId);

    if (!p) {
      $('subtitle').textContent = 'Nenhuma transcrição de agente encontrada ainda.';
      $('alerts-banner').classList.add('hidden');
      $('alerts-banner').innerHTML = '';
      $('agents-active-section').classList.add('hidden');
      $('agents-standby-section').classList.add('hidden');
      $('agents-empty').classList.remove('hidden');
      $('turns-empty').classList.remove('hidden');
      return;
    }

    const alertsEl = $('alerts-banner');
    const alerts = Array.isArray(p.alerts) ? p.alerts : [];
    alertsEl.classList.toggle('hidden', alerts.length === 0);
    alertsEl.innerHTML = alerts
      .map(
        (al) =>
          `<div class="alert-item alert-${escapeHtml(al.severity === 'warn' ? 'warn' : 'info')}">${escapeHtml(al.message)}</div>`
      )
      .join('');

    const t = p.totals;
    const netTokens = t.inputTokens + t.outputTokens;
    const winTokens = Number(p.contextHealth?.currentContextWindow || 0);
    const compactCount = Number(p.contextHealth?.compactCount || 0);
    const compactSuffix = compactCount > 0 ? ` · ${compactCount}x compact` : '';
    $('subtitle').textContent = `Sessão ${p.conversationId.slice(0, 8)} · ${p.selectedModel} · Fase ${p.currentPhase}${compactSuffix}`;

    const pill = $('live-pill');
    pill.className = `live-pill ${p.isLive ? 'active' : 'idle'}`;
    $('live-text').textContent = p.isLive ? 'Ativo' : 'Monitorando';

    $('kpi-total').textContent = fmt(t.totalTokens);
    $('kpi-net').textContent = winTokens > 0
      ? `Janela: ${fmt(winTokens)} · Líquido: ${fmt(netTokens)}`
      : `Líquido: ${fmt(netTokens)}`;

    const denom = t.totalTokens > 0 ? t.totalTokens : 1;
    const cacheW = t.totalTokens > 0 ? (t.cacheReadTokens / denom) * 100 : 0;
    const inputW = t.totalTokens > 0 ? (t.inputTokens / denom) * 100 : 0;
    const outputW = t.totalTokens > 0 ? Math.max(0, 100 - cacheW - inputW) : 0;
    $('bar-cache').style.width = `${cacheW.toFixed(1)}%`;
    $('bar-input').style.width = `${inputW.toFixed(1)}%`;
    $('bar-output').style.width = `${outputW.toFixed(1)}%`;

    $('legend-cache').textContent = `Cache ${fmt(t.cacheReadTokens)}`;
    $('legend-input').textContent = `In ${fmt(t.inputTokens)}`;
    $('legend-output').textContent = `Out ${fmt(t.outputTokens)}`;

    $('kpi-toksec').textContent = `${Number(t.avgOutputTokSec || 0).toFixed(1)} tok/s`;
    $('kpi-toksec-sub').textContent = `Último: ${fmtRate(t.latestOutputTokSec)} · Ctx: ${fmtRate(t.avgTotalTokSec)}`;

    $('kpi-cache').textContent = fmtPct(t.cacheHitRatePct);
    $('kpi-cache-sub').textContent = `${fmt(t.cacheReadTokens)} reaproveitados`;

    const activeAgents = p.agents.filter((a) => a.status === 'ACTIVE');
    const engagedAgents = p.agents.filter(
      (a) => a.turns > 0 || a.delegatedCalls > 0 || a.status === 'ACTIVE' || (Array.isArray(a.instances) && a.instances.length > 0)
    );
    const standbyAgents = p.agents.filter(
      (a) => a.status === 'STANDBY' && a.turns === 0 && a.delegatedCalls === 0 && (!a.instances || a.instances.length === 0)
    );

    $('kpi-active').textContent = `${activeAgents.length} / ${p.agents.length}`;
    $('kpi-active-sub').textContent = `${engagedAgents.length} atuaram na sessão`;

    $('tab-count-agents').textContent = String(p.agents.length);
    $('tab-count-turns').textContent = String(p.recentTurns.length);
    if (!lastReportPayload) {
      $('tab-count-reports').textContent = String(alerts.length);
    }

    $('agents-empty').classList.toggle('hidden', p.agents.length > 0);
    $('agents-active-section').classList.toggle('hidden', engagedAgents.length === 0);
    $('agents-standby-section').classList.toggle('hidden', standbyAgents.length === 0);

    $('agents-active-list').innerHTML = engagedAgents.map((a) => renderAgentCard(a, t.totalTokens)).join('');
    $('agents-standby-list').innerHTML = standbyAgents.map(renderStandbyRow).join('');

    $('turns-empty').classList.toggle('hidden', p.recentTurns.length > 0);
    $('turns-list').innerHTML = p.recentTurns.map(renderTurnCard).join('');
  }

  function getReportParams() {
    const raw = $('report-scope').value || 'recent:10';
    if (raw === 'current') {
      return { scope: 'current', limit: '1', conversationId: currentConv() };
    }
    const [, lim] = raw.split(':');
    return { scope: 'recent', limit: lim || '10', conversationId: currentConv() };
  }

  function buildReportQuery() {
    const p = getReportParams();
    const qs = new URLSearchParams();
    qs.set('scope', p.scope);
    qs.set('limit', p.limit);
    if (p.conversationId) qs.set('conversationId', p.conversationId);
    return `?${qs.toString()}`;
  }

  function showReportFeedback(message, isError = false) {
    const el = $('report-feedback');
    el.textContent = message;
    el.className = `report-feedback ${isError ? 'is-error' : 'is-ok'}`;
    el.classList.remove('hidden');
    if (reportFeedbackTimer) clearTimeout(reportFeedbackTimer);
    reportFeedbackTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 6000);
  }

  function renderReport(payload) {
    const r = payload?.report;
    if (!r) {
      $('report-scorecard').innerHTML = '<p class="empty-msg">Nenhum dado suficiente para gerar relatório.</p>';
      $('report-coverage').innerHTML = '';
      $('report-memory').innerHTML = '';
      $('report-findings').innerHTML = '';
      $('report-md-preview').textContent = '';
      return;
    }

    const sc = r.scorecard || {};
    const apList = Array.isArray(r.antiPatterns) ? r.antiPatterns : [];
    const recs = Array.isArray(r.recommendations) ? r.recommendations : [];
    $('tab-count-reports').textContent = String(apList.length);

    $('report-scorecard').innerHTML = `
      <div class="score-grid">
        <div class="score-tile">
          <span class="metric-k">Sessões Analisadas</span>
          <strong class="score-v">${r.analyzedSessions} / ${r.totalRootConversations}</strong>
        </div>
        <div class="score-tile">
          <span class="metric-k">Eficiência de Cache</span>
          <strong class="score-v">${fmtPct(sc.avgCacheHitRatePct)}</strong>
        </div>
        <div class="score-tile">
          <span class="metric-k">Verificação de Edições</span>
          <strong class="score-v">${fmtPct(sc.verificationRatePct)}</strong>
        </div>
        <div class="score-tile">
          <span class="metric-k">Taxa de Erro (Tools)</span>
          <strong class="score-v">${fmtPct(sc.toolErrorRatePct)}</strong>
        </div>
        <div class="score-tile">
          <span class="metric-k">Pico de Janela</span>
          <strong class="score-v">${fmt(sc.peakContextWindow)}</strong>
        </div>
        <div class="score-tile">
          <span class="metric-k">Plan / Exec / Sub</span>
          <strong class="score-v">${sc.plannerSharePct}% / ${sc.executorSharePct}% / ${sc.subagentSharePct}%</strong>
        </div>
      </div>
    `;

    const usedSkills = r.skills?.used || [];
    const usedBuiltinSkills = r.skills?.usedBuiltin || [];
    const unusedSkills = r.skills?.unused || [];
    const topAgents = r.topAgents || [];
    const unusedAgents = r.unusedAgents || [];

    $('report-coverage').innerHTML = `
      <h2 class="section-title">Skills do harness (${usedSkills.length}/${r.skills?.installedCount || 0}) &amp; Subagentes</h2>
      <div class="coverage-card">
        <div class="coverage-group">
          <span class="coverage-label">Skills do harness acionadas</span>
          <div class="chip-list">
            ${usedSkills.length
              ? usedSkills.map((s) => `<span class="chip chip-used">${escapeHtml(s.name)} (${s.count}x)</span>`).join('')
              : '<span class="meta-text">Nenhuma skill lida nas sessões deste escopo.</span>'}
          </div>
        </div>
        ${usedBuiltinSkills.length ? `
          <div class="coverage-group">
            <span class="coverage-label">Skills built-in acionadas (${usedBuiltinSkills.length})</span>
            <div class="chip-list">
              ${usedBuiltinSkills.map((s) => `<span class="chip">${escapeHtml(s.name)} (${s.count}x)</span>`).join('')}
            </div>
          </div>` : ''}
        <div class="coverage-group">
          <span class="coverage-label">Skills não acionadas (${unusedSkills.length})</span>
          <div class="chip-list">
            ${unusedSkills.length
              ? unusedSkills.map((name) => `<span class="chip chip-unused">${escapeHtml(name)}</span>`).join('')
              : '<span class="meta-text">Todas as skills instaladas foram utilizadas.</span>'}
          </div>
        </div>
        <div class="coverage-group">
          <span class="coverage-label">Agentes com participação</span>
          <div class="chip-list">
            ${topAgents.length
              ? topAgents.map((a) => `<span class="chip">${escapeHtml(a.id)} · ${a.sharePct}% (${a.turns}t)</span>`).join('')
              : '<span class="meta-text">Nenhum agente ativo registrado.</span>'}
          </div>
        </div>
        ${unusedAgents.length ? `
          <div class="coverage-group">
            <span class="coverage-label">Subagentes do plugin ociosos</span>
            <div class="chip-list">
              ${unusedAgents.map((n) => `<span class="chip chip-unused">${escapeHtml(n)}</span>`).join('')}
            </div>
          </div>` : ''}
      </div>
    `;

    const mem = r.memory || {};
    const suppressed = Array.isArray(mem.suppressedByMemory) ? mem.suppressedByMemory : [];
    const frictions = Array.isArray(mem.realFrictions) ? mem.realFrictions : [];
    const lessons = Array.isArray(mem.harnessLessons) ? mem.harnessLessons : [];

    $('report-memory').innerHTML = `
      <h2 class="section-title">Memória de Sessões (Obsidian · ${mem.documentedSessions || 0}/${mem.totalAnalyzed ?? r.analyzedSessions})</h2>
      <div class="coverage-card">
        <div class="coverage-group">
          <span class="coverage-label">Status do cofre local</span>
          <div class="chip-list">
            <span class="chip ${mem.vaultAvailable ? 'chip-used' : 'chip-unused'}">${mem.vaultAvailable ? 'Cofre conectado' : 'Cofre ainda não iniciado'}</span>
            <span class="chip">${suppressed.length} alerta(s) suprimido(s) por contexto</span>
          </div>
        </div>
        ${suppressed.length ? `
          <div class="coverage-group">
            <span class="coverage-label">Falsos positivos suprimidos pela memória</span>
            <ul class="memory-list">
              ${suppressed.slice(0, 6).map((s) => `<li><code>${escapeHtml(s.shortId)}</code> · <code>${escapeHtml(s.code)}</code> — ${escapeHtml(s.reason)}</li>`).join('')}
            </ul>
          </div>` : ''}
        ${frictions.length ? `
          <div class="coverage-group">
            <span class="coverage-label">Atritos reais anotados</span>
            <ul class="memory-list">
              ${frictions.slice(0, 5).map((f) => `<li><code>${escapeHtml(f.shortId)}</code>: ${escapeHtml(f.text)}</li>`).join('')}
            </ul>
          </div>` : ''}
        ${lessons.length ? `
          <div class="coverage-group">
            <span class="coverage-label">Lições aprendidas anotadas</span>
            <ul class="memory-list">
              ${lessons.slice(0, 5).map((l) => `<li><code>${escapeHtml(l.shortId)}</code>: ${escapeHtml(l.text)}</li>`).join('')}
            </ul>
          </div>` : ''}
      </div>
    `;

    const findingsHtml = apList.length
      ? apList.map((ap) => `
          <article class="finding-card sev-${escapeHtml(ap.severity)}">
            <div class="finding-head">
              <span class="finding-title">${escapeHtml(ap.title)}</span>
              <span class="status-tag sev-tag-${escapeHtml(ap.severity)}">${escapeHtml(ap.severity.toUpperCase())}</span>
            </div>
            <p class="finding-evidence">Evidência: ${escapeHtml(ap.evidence)}</p>
            <p class="finding-rec"><strong>${escapeHtml(ap.targetFile)}</strong> — ${escapeHtml(ap.recommendation)}</p>
          </article>
        `).join('')
      : '<p class="empty-msg">Nenhum anti-padrão relevante detectado neste escopo.</p>';

    const recsHtml = recs.length
      ? `
        <h2 class="section-title" style="margin-top: 10px;">Plano de Evolução do Big-Harness (${recs.length})</h2>
        <div class="card-list">
          ${recs.map((rec) => `
            <article class="finding-card">
              <div class="finding-head">
                <span class="finding-title">${escapeHtml(rec.priority)} · ${escapeHtml(rec.targetFile)}</span>
              </div>
              <p class="finding-rec">${escapeHtml(rec.action)}</p>
            </article>
          `).join('')}
        </div>
      `
      : '';

    $('report-findings').innerHTML = `
      <h2 class="section-title">Diagnóstico &amp; Anti-Padrões (${apList.length})</h2>
      <div class="card-list">${findingsHtml}</div>
      ${recsHtml}
    `;

    $('report-md-preview').textContent = payload.markdown || '';
  }

  async function loadReport() {
    const key = `${$('report-scope').value}|${currentConv()}`;
    try {
      const data = await getJson(`/api/report${buildReportQuery()}`);
      lastReportPayload = data;
      reportLoadedForKey = key;
      renderReport(data);
    } catch (err) {
      showReportFeedback(`Erro ao gerar relatório: ${err.message}`, true);
    }
  }

  async function copyReportMarkdown() {
    try {
      if (!lastReportPayload) await loadReport();
      const text = lastReportPayload?.markdown || '';
      if (!text) {
        showReportFeedback('Relatório vazio — nada para copiar.', true);
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showReportFeedback('Markdown copiado! Cole no chat para evoluir o big-harness.');
    } catch (err) {
      showReportFeedback(`Falha ao copiar: ${err.message}`, true);
    }
  }

  async function exportReportLocal() {
    try {
      const data = await getJson(`/api/report/export${buildReportQuery()}`);
      lastReportPayload = { report: data.report, markdown: data.markdown };
      reportLoadedForKey = `${$('report-scope').value}|${currentConv()}`;
      renderReport(lastReportPayload);
      const vaultMsg = data.vaultReportPath ? ` + cofre: ${data.vaultReportPath}` : '';
      showReportFeedback(`Salvo em: ${data.markdownPath}${vaultMsg}`);
    } catch (err) {
      showReportFeedback(`Erro ao salvar relatório: ${err.message}`, true);
    }
  }

  async function scaffoldMemoryNote() {
    try {
      const conv = currentConv();
      const qs = conv ? `?conversationId=${encodeURIComponent(conv)}` : '';
      const data = await getJson(`/api/memory/scaffold${qs}`);
      if (!data?.ok) {
        showReportFeedback(data?.error || 'Não foi possível criar nota no Obsidian.', true);
        return;
      }
      const prefix = data.alreadyExists ? 'Nota já existe no Obsidian' : 'Nota pronta no Obsidian';
      showReportFeedback(`${prefix}: ${data.notePath}`);
    } catch (err) {
      showReportFeedback(`Erro ao criar nota no Obsidian: ${err.message}`, true);
    }
  }

  $('conv-select').addEventListener('change', (e) => {
    selectedConvId = e.target.value;
    lastSignature = '';
    refresh();
    if (activeTab === 'reports') loadReport();
  });

  $('report-scope').addEventListener('change', () => loadReport());
  $('btn-refresh-report').addEventListener('click', () => loadReport());
  $('btn-scaffold-memory').addEventListener('click', () => scaffoldMemoryNote());
  $('btn-copy-report').addEventListener('click', () => copyReportMarkdown());
  $('btn-export-report').addEventListener('click', () => exportReportLocal());

  async function refresh() {
    try {
      const conv = currentConv();
      const qs = conv ? `?conversationId=${encodeURIComponent(conv)}` : '';
      const data = await getJson(`/api/telemetry${qs}`);
      render(data);
    } catch (err) {
      $('subtitle').textContent = `Erro ao atualizar telemetria: ${err.message}`;
    }
  }

  refresh();
  setInterval(refresh, POLL_MS);
})();
