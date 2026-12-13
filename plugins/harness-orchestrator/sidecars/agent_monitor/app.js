(() => {
  const POLL_MS = 1500;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  let selectedConvId = '';
  let activeTab = 'agents';
  let lastSignature = '';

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

  function setTab(nextTab) {
    activeTab = nextTab === 'turns' ? 'turns' : 'agents';
    const isAgents = activeTab === 'agents';

    const btnAgents = $('tabbtn-agents');
    const btnTurns = $('tabbtn-turns');
    const panelAgents = $('tab-agents');
    const panelTurns = $('tab-turns');

    btnAgents.classList.toggle('active', isAgents);
    btnAgents.setAttribute('aria-selected', String(isAgents));
    btnAgents.tabIndex = isAgents ? 0 : -1;

    btnTurns.classList.toggle('active', !isAgents);
    btnTurns.setAttribute('aria-selected', String(!isAgents));
    btnTurns.tabIndex = !isAgents ? 0 : -1;

    panelAgents.hidden = !isAgents;
    panelAgents.classList.toggle('active', isAgents);
    panelTurns.hidden = isAgents;
    panelTurns.classList.toggle('active', !isAgents);
  }

  $('tabbtn-agents').addEventListener('click', () => setTab('agents'));
  $('tabbtn-turns').addEventListener('click', () => setTab('turns'));
  for (const btn of [$('tabbtn-agents'), $('tabbtn-turns')]) {
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const next = activeTab === 'agents' ? 'turns' : 'agents';
        setTab(next);
        $(`tabbtn-${next}`).focus();
      }
    });
  }

  function renderConversations(list, activeId) {
    const sel = $('conv-select');
    const target = selectedConvId || activeId || '';
    const nextOptions = (list || []).map((c) => {
      const subSuffix = c.subagentCount > 0 ? ` · ${c.subagentCount} sub` : '';
      return {
        value: c.conversationId,
        label: `${c.conversationId.slice(0, 8)} · ${c.selectedModel}${subSuffix} (${fmt(c.totals.totalTokens)})`,
      };
    });

    const sig = JSON.stringify(nextOptions) + '|' + target;
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;

    sel.innerHTML = '';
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
    $('subtitle').textContent = `Sessão ${p.conversationId.slice(0, 8)} · ${p.selectedModel} · Fase ${p.currentPhase}`;

    const pill = $('live-pill');
    pill.className = `live-pill ${p.isLive ? 'active' : 'idle'}`;
    $('live-text').textContent = p.isLive ? 'Ativo' : 'Monitorando';

    $('kpi-total').textContent = fmt(t.totalTokens);
    $('kpi-net').textContent = `Líquido: ${fmt(netTokens)}`;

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

    $('agents-empty').classList.toggle('hidden', p.agents.length > 0);
    $('agents-active-section').classList.toggle('hidden', engagedAgents.length === 0);
    $('agents-standby-section').classList.toggle('hidden', standbyAgents.length === 0);

    $('agents-active-list').innerHTML = engagedAgents.map((a) => renderAgentCard(a, t.totalTokens)).join('');
    $('agents-standby-list').innerHTML = standbyAgents.map(renderStandbyRow).join('');

    $('turns-empty').classList.toggle('hidden', p.recentTurns.length > 0);
    $('turns-list').innerHTML = p.recentTurns.map(renderTurnCard).join('');
  }

  $('conv-select').addEventListener('change', (e) => {
    selectedConvId = e.target.value;
    lastSignature = '';
    refresh();
  });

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
