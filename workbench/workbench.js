// CoO 311 Call Analyzer — workbench front-end
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

const state = {
  health: null,
  stats: null,
  analysis: null,
  themes: null,
  themesStatus: null,
  agentList: [],
  catList: [],
  filterOffset: 0,
  filterLimit: 50,
  activeThemeFilter: '',
  agentSort: 'calls_desc',
};

// ── Boot ──────────────────────────────────────────────────────────────
async function boot() {
  await loadHealthAndStats(true);
  renderTopbar();
  renderOverview();
  setupTabs();
  setupCallsPanel();
  setupAskPanel();
  setupModal();
  setupLLMAnalyze();
  setupThemeAnalyze();
}

async function loadHealthAndStats(firstLoad = false) {
  const [h, s] = await Promise.all([
    fetch('/api/health').then(r => r.json()),
    fetch('/api/stats').then(r => r.json()),
  ]);
  const analysis = await fetch('/api/analyze/status').then(r => r.json());
  state.health = h;
  state.stats = s;
  state.analysis = analysis;
  state.catList = Object.entries(s.categories || {}).sort((a,b) => b[1]-a[1]);

  if (firstLoad) {
    const catSel = $('#filter-category');
    for (const [id, n] of state.catList) {
      const opt = document.createElement('option');
      opt.value = id; opt.textContent = `${id} (${n})`;
      catSel.appendChild(opt);
    }

    const agents = await fetch('/api/agents').then(r => r.json());
    state.agentList = agents.agents;
    const agentSel = $('#filter-agent');
    for (const a of state.agentList) {
      const opt = document.createElement('option');
      opt.value = a.agent_id; opt.textContent = `${a.agent_id} (${a.total_calls})`;
      agentSel.appendChild(opt);
    }
  }
}

function renderTopbar() {
  const h = state.health, s = state.stats;
  const fmt = ts => ts ? new Date(ts).toISOString().slice(0,10) : '?';
  const synthBadge = h.dataset_kind === 'synthetic'
    ? `<span style="background:var(--cp-warning);color:#1a1a1a;padding:2px 8px;border-radius:999px;font-weight:700;font-size:11px;margin-right:6px">SYNTHETIC</span>`
    : '';
  $('#topbar-meta').innerHTML = `
    ${synthBadge}
    <span>${s.total_calls.toLocaleString()} calls</span> ·
    <span>${s.distinct_agents} agents</span> ·
    <span>${fmt(s.date_range.from)}</span> ·
    <span>LLM: ${h.llm_configured ? '✓' : '—'}</span> ·
    <span>Analysis: ${(state.analysis?.enrichment_mode || s.enrichment_mode || 'heuristic').toUpperCase()}</span> ·
    <span>Themes: ${(state.analysis?.theme_mode || s.theme_mode || 'seeded').toUpperCase()}</span> ·
    <span>${h.dataset}</span>
  `;
}

// ── Tabs ──────────────────────────────────────────────────────────────
function setupTabs() {
  $$('.tab').forEach(t => t.addEventListener('click', () => {
    $$('.tab').forEach(x => x.classList.remove('active'));
    $$('.panel').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    const id = `panel-${t.dataset.tab}`;
    $('#' + id).classList.add('active');
    onTabActivated(t.dataset.tab);
  }));
}

function onTabActivated(name) {
  if (name === 'calls' && !$('#calls-list').children.length) loadCalls();
  if (name === 'review') renderReviewPanel();
  if (name === 'categories') renderCategoriesPanel();
  if (name === 'themes') renderThemesPanel();
  if (name === 'sentiment') renderSentimentPanel();
  if (name === 'trends') renderTrendsPanel();
  if (name === 'anomalies') renderAnomaliesPanel();
  if (name === 'agents') renderAgentsPanel();
  if (name === 'dataquality') renderDataQualityPanel();
}

// ── Overview ──────────────────────────────────────────────────────────
function renderOverview() {
  const s = state.stats;
  const mode = state.analysis?.enrichment_mode || s.enrichment_mode || 'heuristic';
  const coverage = state.analysis?.coverage;
  const job = state.analysis?.job;
  const sent = s.sentiment;
  const fr = sent.frustrated || 0, po = sent.positive || 0, esc = sent.escalation || 0;
  const top3Cats = state.catList.slice(0, 3).map(([id,n]) => `${id} (${n})`).join(', ');
  const hp = s.header_parse || {};
  const langTop = topNList(s.language_counts || {}, 3);
  const statusTop = topNList(s.status_counts || {}, 3);
  const llmDisabled = state.health?.llm_configured ? '' : 'disabled';
  const llmBtnLabel = job?.running ? `LLM Analyze (${job.processed}/${job.total})` : 'LLM Analyze';

  $('#panel-overview').innerHTML = `
    <h2>Snapshot — ${state.health.dataset}</h2>
    <div class="overview-actions">
      <button id="btn-llm-analyze" class="btn btn--primary" ${llmDisabled}>${llmBtnLabel}</button>
      <span id="analysis-status" class="muted">${analysisStatusText(mode, coverage, job)}</span>
    </div>
    <div class="card-row">
      <div class="stat-card">
        <div class="label">Total calls</div>
        <div class="value accent">${s.total_calls.toLocaleString()}</div>
      </div>
      <div class="stat-card">
        <div class="label">Distinct agents</div>
        <div class="value">${s.distinct_agents}</div>
        <div class="sub">${s.known_agents || 0} known · ${s.unknown_agent_count || 0} unknown</div>
      </div>
      <div class="stat-card">
        <div class="label">Frustrated</div>
        <div class="value">${fr}</div>
        <div class="sub">${pct(fr, s.total_calls)} of total</div>
      </div>
      <div class="stat-card">
        <div class="label">Positive</div>
        <div class="value">${po}</div>
        <div class="sub">${pct(po, s.total_calls)} of total</div>
      </div>
      <div class="stat-card">
        <div class="label">Escalations</div>
        <div class="value">${esc}</div>
        <div class="sub">${pct(esc, s.total_calls)} of total</div>
      </div>
      <div class="stat-card">
        <div class="label">Transcript length</div>
        <div class="value">${(s.transcript_stats?.avg || 0).toLocaleString()}</div>
        <div class="sub">avg chars · p90 ${(s.transcript_stats?.p90 || 0).toLocaleString()}</div>
      </div>
    </div>
    <h3>Header parsing diagnostics</h3>
    <p class="muted">
      Required headers: <strong>${hp.required_headers_ok ? 'OK' : 'Missing fields detected'}</strong>.
      Raw headers (${(hp.raw_headers || []).length}): <code>${(hp.raw_headers || []).join(', ') || 'n/a'}</code>.
    </p>
    ${(hp.missing_headers || []).length
      ? `<p class="muted">Missing expected headers: <code>${hp.missing_headers.join(', ')}</code></p>`
      : ''}
    <p class="muted">
      Parse quality: ${hp.parse_stats?.datetime_parse_fail_count || 0} datetime parse failures ·
      ${hp.parse_stats?.empty_transcript_count || 0} empty transcripts ·
      ${hp.parse_stats?.unknown_agent_count || 0} unknown agent IDs ·
      ${hp.parse_stats?.named_agent_count || 0} rows with agent names.
    </p>
    <h3>Status & language from source headers</h3>
    <p class="muted">Status: ${statusTop || '—'} </p>
    <p class="muted">Language: ${langTop || '—'} </p>
    <h3>Hourly call volume</h3>
    ${barsHtml(s.hourly_volume, [], null, s.hourly_sentiment)}
    <p class="muted">Bar color maps average sentiment for that hour (red = more frustrated, green = more positive).</p>
    <h3>Top categories</h3>
    <p class="muted">${top3Cats || '—'}</p>
    <p class="muted" style="margin-top:18px">
      Current enrichment mode: <strong>${mode.toUpperCase()}</strong>.
      Run <strong>LLM Analyze</strong> to classify categories, sentiment, themes, and topics using GHCP.
    </p>
  `;
}

function analysisStatusText(mode, coverage, job) {
  const pctText = coverage ? `${coverage.completed}/${coverage.total} (${coverage.pct}%)` : '';
  if (job?.running) return `Running LLM analysis… ${job.processed}/${job.total}`;
  if (job?.error) return `Last run failed: ${job.error}`;
  return `${mode.toUpperCase()} coverage ${pctText}`;
}

function pct(n, total) { return total ? ((n/total)*100).toFixed(1) + '%' : '0%'; }

function topNList(counts, n) {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k} (${v})`)
    .join(' · ');
}

// ── Bar chart helper ──────────────────────────────────────────────────
function barsHtml(values, flagged = [], xLabels = null, sentimentByIdx = null) {
  const max = Math.max(...values, 1);
  const bars = values.map((v, i) => {
    const h = Math.max(1, (v / max) * 130);
    const flagCls = flagged.includes(i) ? ' flagged' : '';
    const sentiment = Array.isArray(sentimentByIdx) ? sentimentByIdx[i] : null;
    const color = sentimentMixColor(sentiment);
    const sentimentText = sentiment == null ? 'n/a' : sentiment.toFixed(2);
    return `<div class="bar${flagCls}" style="height:${h}px;background:${color}" title="${i}h: ${v} calls · avg sentiment ${sentimentText}">
              <span class="lbl">${v}</span>
            </div>`;
  }).join('');
  const labels = (xLabels || values.map((_, i) => i)).map(l => `<span>${l}</span>`).join('');
  return `<div class="bars">${bars}</div><div class="bars-x">${labels}</div>`;
}

function sentimentMixColor(score) {
  if (score == null || !Number.isFinite(Number(score))) return 'var(--cp-accent)';
  const s = Math.max(-1, Math.min(1, Number(score)));
  const dangerWeight = Math.round(((1 - s) / 2) * 100);
  const successWeight = 100 - dangerWeight;
  return `color-mix(in srgb, var(--cp-danger) ${dangerWeight}%, var(--cp-success) ${successWeight}%)`;
}

// ── Calls panel ───────────────────────────────────────────────────────
function setupCallsPanel() {
  $('#btn-apply-filter').addEventListener('click', () => { state.filterOffset = 0; loadCalls(); });
  $('#btn-clear-filter').addEventListener('click', () => {
    $('#filter-search').value = '';
    $('#filter-category').value = '';
    $('#filter-sentiment').value = '';
    $('#filter-escalation').checked = false;
    $('#filter-agent').value = '';
    state.activeThemeFilter = '';
    state.filterOffset = 0;
    loadCalls();
  });
}

function setupLLMAnalyze() {
  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('#btn-llm-analyze');
    if (!btn) return;
    btn.disabled = true;
    try {
      const r = await fetch('/api/analyze/llm/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await r.json();
      if (!r.ok) {
        alert(data.error || 'Failed to start LLM analysis');
      } else {
        await refreshAfterAnalysisTick();
        pollAnalysisStatus();
      }
    } catch (err) {
      alert(err.message);
    } finally {
      const curBtn = $('#btn-llm-analyze');
      if (curBtn) curBtn.disabled = false;
    }
  });
}

function setupThemeAnalyze() {
  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('#btn-theme-analyze');
    if (!btn) return;
    btn.disabled = true;
    try {
      const r = await fetch('/api/themes/analyze/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await r.json();
      if (!r.ok) {
        alert(data.error || 'Failed to start Theme Analyze');
      } else {
        await renderThemesPanel();
        pollThemeStatus();
      }
    } catch (err) {
      alert(err.message);
    } finally {
      const curBtn = $('#btn-theme-analyze');
      if (curBtn) curBtn.disabled = false;
    }
  });
}

async function refreshAfterAnalysisTick() {
  await loadHealthAndStats(false);
  renderTopbar();
  renderOverview();
  const activeTab = $('.tab.active')?.dataset.tab;
  if (activeTab === 'categories') renderCategoriesPanel();
  if (activeTab === 'sentiment') renderSentimentPanel();
  if (activeTab === 'trends') renderTrendsPanel();
  if (activeTab === 'anomalies') renderAnomaliesPanel();
  if (activeTab === 'themes') renderThemesPanel();
  if (activeTab === 'agents') renderAgentsPanel();
  if (activeTab === 'calls') loadCalls();
}

function pollAnalysisStatus() {
  let attempts = 0;
  const timer = setInterval(async () => {
    attempts++;
    await refreshAfterAnalysisTick();
    const running = state.analysis?.job?.running;
    if (!running || attempts > 720) clearInterval(timer);
  }, 5000);
}

function pollThemeStatus() {
  let attempts = 0;
  const timer = setInterval(async () => {
    attempts++;
    const status = await fetch('/api/themes/status').then(r => r.json());
    state.themesStatus = status;
    if ($('.tab.active')?.dataset.tab === 'themes') await renderThemesPanel();
    renderTopbar();
    if (!status.job?.running || attempts > 720) clearInterval(timer);
  }, 5000);
}

async function loadCalls() {
  const params = new URLSearchParams();
  params.set('limit', state.filterLimit);
  params.set('offset', state.filterOffset);
  const q = $('#filter-search').value.trim();
  if (q) params.set('q', q);
  const cat = $('#filter-category').value;
  if (cat) params.set('category', cat);
  const sent = $('#filter-sentiment').value;
  if (sent) params.set('sentiment', sent);
  if ($('#filter-escalation').checked) params.set('escalation', 'true');
  const agent = $('#filter-agent').value;
  if (agent) params.set('agent', agent);
  if (state.activeThemeFilter) params.set('theme', state.activeThemeFilter);

  const data = await fetch('/api/calls?' + params).then(r => r.json());

  const themeText = state.activeThemeFilter ? ` Theme: ${state.activeThemeFilter}.` : '';
  $('#calls-summary').textContent = `${data.total.toLocaleString()} calls match. Showing ${data.offset + 1}–${Math.min(data.offset + data.limit, data.total)}.${themeText}`;

  const html = data.calls.map(c => {
    const time = c.received_at ? new Date(c.received_at).toISOString().slice(11, 16) : '';
    const sentTag = c.sentiment ? `<span class="tag tag--${c.sentiment.label}">${c.sentiment.label}</span>` : '';
    const escTag = c.sentiment?.escalation ? `<span class="tag tag--escalation">esc</span>` : '';
    const catTag = c.category ? `<span class="tag">${c.category.id}</span>` : '';
    const themeTag = c.theme?.name ? `<span class="tag">${escapeHtml(c.theme.name)}</span>` : '';
    return `
      <div class="call-row" data-id="${c.id}">
        <div class="call-row__id">${c.id}</div>
        <div class="call-row__time">${time}</div>
        <div class="call-row__excerpt">${escapeHtml(c.excerpt)}</div>
        <div>${catTag} ${themeTag}</div>
        <div>${sentTag} ${escTag}</div>
        <div class="call-row__meta">#${c.agent_id}</div>
      </div>`;
  }).join('');
  $('#calls-list').innerHTML = html || '<div class="muted">No matches.</div>';
  $$('.call-row').forEach(r => r.addEventListener('click', () => openCallModal(r.dataset.id)));

  // Pager
  const totalPages = Math.ceil(data.total / data.limit);
  const curPage = Math.floor(data.offset / data.limit) + 1;
  $('#calls-pager').innerHTML = `
    <button class="btn" ${data.offset === 0 ? 'disabled' : ''} onclick="window.__pageCalls(-1)">‹ prev</button>
    <span>page ${curPage} of ${totalPages}</span>
    <button class="btn" ${(data.offset + data.limit) >= data.total ? 'disabled' : ''} onclick="window.__pageCalls(1)">next ›</button>
  `;
}
window.__pageCalls = (dir) => {
  state.filterOffset = Math.max(0, state.filterOffset + dir * state.filterLimit);
  loadCalls();
};

// ── Modal ─────────────────────────────────────────────────────────────
function setupModal() {
  $$('[data-close]').forEach(el => el.addEventListener('click', () => $('#call-modal').setAttribute('hidden', '')));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') $('#call-modal').setAttribute('hidden', '');
  });
}

async function openCallModal(id) {
  const c = await fetch('/api/call/' + encodeURIComponent(id)).then(r => r.json());
  if (c.error) { alert(c.error); return; }
  const time = c.received_at ? new Date(c.received_at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '';
  const sent = c.enrichment?.sentiment;
  const cat = c.enrichment?.category;
  const theme = c.enrichment?.theme;
  const topics = c.enrichment?.topics || [];
  $('#call-modal-body').innerHTML = `
    <h2>Call ${c.id}</h2>
    <p class="muted">${time} · Agent #${c.agent_id} · ${c.transcript_chars.toLocaleString()} chars · ${c.language} · ${c.status}</p>
    <p>
      ${cat ? `<span class="tag">${cat.id} — ${cat.name}</span>` : ''}
      ${theme?.name ? `<span class="tag">${escapeHtml(theme.name)}</span>` : ''}
      ${sent ? `<span class="tag tag--${sent.label}">${sent.label} (${sent.score})</span>` : ''}
      ${sent?.escalation ? `<span class="tag tag--escalation">escalation</span>` : ''}
    </p>
    ${topics.length ? `<p class="muted">Topics: <code>${topics.map(escapeHtml).join(', ')}</code></p>` : ''}
    ${cat?.matched?.length ? `<p class="muted">Category keywords matched: <code>${cat.matched.join(', ')}</code></p>` : ''}
    ${sent?.signals?.neg?.length ? `<p class="muted">Negative signals: <code>${sent.signals.neg.join(', ')}</code></p>` : ''}
    ${sent?.signals?.pos?.length ? `<p class="muted">Positive signals: <code>${sent.signals.pos.join(', ')}</code></p>` : ''}
    <h3>Transcript <span class="new-badge">PII-safe</span></h3>
    <p class="muted">${c.pii?.total ? c.pii.total + ' PII item(s) masked.' : 'No PII detected.'}
      <button class="btn btn--ghost" id="btn-reveal-raw" data-raw="0">Show raw</button></p>
    <div class="transcript" id="transcript-box">${escapeHtml(c.transcript_redacted || c.transcript)}</div>
  `;
  $('#call-modal').removeAttribute('hidden');
  const revealBtn = $('#btn-reveal-raw');
  if (revealBtn) revealBtn.addEventListener('click', () => {
    const box = $('#transcript-box');
    const showingRaw = revealBtn.dataset.raw === '1';
    box.textContent = showingRaw ? (c.transcript_redacted || c.transcript) : c.transcript;
    revealBtn.textContent = showingRaw ? 'Show raw' : 'Show redacted';
    revealBtn.dataset.raw = showingRaw ? '0' : '1';
  });
}

// ── Categories panel ──────────────────────────────────────────────────
function renderCategoriesPanel() {
  const total = state.stats.total_calls;
  const mode = state.analysis?.enrichment_mode || state.stats.enrichment_mode || 'heuristic';
  const rows = state.catList.map(([id, n]) => `
    <tr data-cat="${id}">
      <td><span class="tag">${id}</span></td>
      <td class="num">${n.toLocaleString()}</td>
      <td class="num">${pct(n, total)}</td>
    </tr>`).join('');
  $('#panel-categories').innerHTML = `
    <h2>Categories — ${mode.toUpperCase()} classification</h2>
    <p class="muted">Click a row to filter the Calls tab.</p>
    <table class="data">
      <thead><tr><th>Category</th><th>Calls</th><th>%</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  $$('#panel-categories tbody tr').forEach(r => r.addEventListener('click', () => {
    $('#filter-category').value = r.dataset.cat;
    state.filterOffset = 0;
    loadCalls();
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'calls'));
    $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-calls'));
  }));
}

async function renderThemesPanel() {
  const [data, status] = await Promise.all([
    fetch('/api/themes').then(r => r.json()),
    fetch('/api/themes/status').then(r => r.json()),
  ]);
  state.themes = data;
  state.themesStatus = status;
  const themeMode = data.theme_mode || status.theme_mode || 'seeded';
  const themeJob = status.job;
  const llmDisabled = state.health?.llm_configured ? '' : 'disabled';
  const btnLabel = themeJob?.running ? `Theme Analyze (${themeJob.processed}/${themeJob.total})` : 'Theme Analyze';
  const statusText = themeJob?.running
    ? `Running Theme Analyze… ${themeJob.processed}/${themeJob.total}`
    : themeJob?.error
      ? `Last run failed: ${themeJob.error}`
      : `${themeMode.toUpperCase()} coverage ${status.coverage?.completed || 0}/${status.coverage?.total || 0} (${status.coverage?.pct || 0}%)`;

  const rows = data.clusters.map((cl) => {
    const subs = (cl.subthemes || []).slice(0, 3).map(s => `${s.name} (${s.count})`).join(' · ');
    return `
      <tr data-theme="${escapeHtml(cl.theme)}">
        <td><span class="tag">${escapeHtml(cl.theme)}</span></td>
        <td class="num">${cl.count.toLocaleString()}</td>
        <td class="num">${(cl.avg_sentiment || 0).toFixed(2)}</td>
        <td>${escapeHtml(subs || '—')}</td>
      </tr>
    `;
  }).join('');

  const cards = data.clusters.slice(0, 6).map(cl => `
    <div class="stat-card theme-card" data-theme="${escapeHtml(cl.theme)}">
      <div class="label">${escapeHtml(cl.theme)}</div>
      <div class="value">${cl.count}</div>
      <div class="sub">${escapeHtml((cl.subthemes || []).slice(0, 2).map(s => s.name).join(' · ') || 'No subthemes')}</div>
    </div>
  `).join('');

  $('#panel-themes').innerHTML = `
    <h2>Themes — PEAK-style clustering</h2>
    <div class="overview-actions">
      <button id="btn-theme-analyze" class="btn btn--primary" ${llmDisabled}>${btnLabel}</button>
      <span class="muted">${escapeHtml(statusText)}</span>
    </div>
    <p class="muted">Theme clusters run separately from Overview analysis. Click a theme to filter Calls.</p>
    ${renderThemeClusterMap(data.clusters)}
    <div class="card-row">${cards}</div>
    <table class="data">
      <thead><tr><th>Theme</th><th>Calls</th><th>Avg sentiment</th><th>Top subthemes</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="muted">No themes found.</td></tr>'}</tbody>
    </table>
  `;

  $$('#panel-themes [data-theme]').forEach(el => el.addEventListener('click', () => {
    const theme = el.dataset.theme;
    state.activeThemeFilter = theme;
    state.filterOffset = 0;
    loadCalls();
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'calls'));
    $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-calls'));
  }));
}

function renderThemeClusterMap(clusters) {
  if (!clusters?.length) return '<div class="muted">No theme clusters available.</div>';
  const max = Math.max(...clusters.map(c => c.count), 1);
  const blocks = clusters.slice(0, 8).map((cl, i) => {
    const dots = Math.max(4, Math.min(60, Math.round((cl.count / max) * 60)));
    const dotHtml = Array.from({ length: dots }, () => `<span class="cluster-dot" style="background:${clusterColor(i)}"></span>`).join('');
    return `
      <div class="cluster-block" data-theme="${escapeHtml(cl.theme)}">
        <div class="cluster-title">${escapeHtml(cl.theme)} <span class="muted">(${cl.count})</span></div>
        <div class="cluster-dots">${dotHtml}</div>
      </div>`;
  }).join('');
  return `<div class="cluster-map">${blocks}</div>`;
}

function clusterColor(i) {
  const palette = ['var(--cp-accent)', 'var(--cp-link)', 'var(--cp-warning)', 'var(--cp-success)', 'var(--cp-danger)', 'var(--cp-border-strong)'];
  return palette[i % palette.length];
}

// ── Sentiment panel ───────────────────────────────────────────────────
function renderSentimentPanel() {
  const s = state.stats.sentiment;
  const total = state.stats.total_calls;
  const mode = state.analysis?.enrichment_mode || state.stats.enrichment_mode || 'heuristic';
  $('#panel-sentiment').innerHTML = `
    <h2>Sentiment breakdown — ${mode.toUpperCase()}</h2>
    <div class="card-row">
      <div class="stat-card"><div class="label">Frustrated</div><div class="value" style="color:var(--cp-danger)">${s.frustrated || 0}</div><div class="sub">${pct(s.frustrated, total)}</div></div>
      <div class="stat-card"><div class="label">Neutral</div><div class="value">${s.neutral || 0}</div><div class="sub">${pct(s.neutral, total)}</div></div>
      <div class="stat-card"><div class="label">Positive</div><div class="value" style="color:var(--cp-success)">${s.positive || 0}</div><div class="sub">${pct(s.positive, total)}</div></div>
      <div class="stat-card"><div class="label">Escalations</div><div class="value" style="color:var(--cp-warning)">${s.escalation || 0}</div><div class="sub">${pct(s.escalation, total)}</div></div>
    </div>
    <p class="muted">Sentiment is sourced from the active analysis mode and drives all trend, anomaly, and agent rollups.</p>
  `;
}

// ── Trends panel (multi-day) ──────────────────────────────────────────
async function renderTrendsPanel() {
  const [t, daily] = await Promise.all([
    fetch('/api/trends').then(r => r.json()),
    fetch('/api/trends/daily').then(r => r.json()),
  ]);
  const dayLabels = daily.days.map(d => d.date.slice(5));
  const dayVols = daily.days.map(d => d.count);
  const daySent = daily.days.map(d => d.avg_sentiment);
  const flaggedIdx = daily.days.map((d, i) => daily.flagged.some(f => f.date === d.date) ? i : -1).filter(i => i >= 0);
  const catRows = Object.entries(t.by_category).sort((a,b) => b[1]-a[1]).map(([id, n]) => {
    const hourly = t.by_category_hour[id] || [];
    return `<tr><td><span class="tag">${id}</span></td><td class="num">${n}</td><td>${miniBars(hourly, t.by_category_hour_sentiment?.[id] || [])}</td></tr>`;
  }).join('');
  $('#panel-trends').innerHTML = `
    <h2>Trends — ${daily.day_count}-day range <span class="new-badge">multi-day</span></h2>
    <p class="muted">Day-over-day volume across the loaded export. μ = ${daily.mean}/day · σ = ${daily.std} · anomaly threshold μ+2σ = ${daily.threshold}. Flagged days in amber.</p>
    <h3>Daily call volume</h3>
    ${barsHtml(dayVols, flaggedIdx, dayLabels, daySent)}
    <p class="muted">Bar color = that day's average sentiment (red = frustrated, green = positive).</p>
    <h3>Hourly volume by category (all days combined)</h3>
    <table class="data">
      <thead><tr><th>Category</th><th>Total</th><th>By hour (0–23)</th></tr></thead>
      <tbody>${catRows}</tbody>
    </table>`;
}

// ── Review Queue panel (new) ──────────────────────────────────────────
const REASON_LABELS = { escalation:'Escalation', frustrated:'Frustrated', unresolved:'Repeat/unresolved', 'long-call':'Long call', accountability:'No agent ID', 'data-quality':'Data quality' };
async function renderReviewPanel() {
  const d = await fetch('/api/review?limit=100').then(r => r.json());
  const chips = Object.entries(d.reason_counts || {}).sort((a,b) => b[1]-a[1])
    .map(([k, n]) => `<span class="tag">${REASON_LABELS[k] || k}: ${n.toLocaleString()}</span>`).join(' ');
  const rows = d.items.map(it => {
    const rs = it.reasons.map(r => `<span class="tag tag--escalation">${escapeHtml(r.label)}</span>`).join(' ');
    const time = it.received_at ? new Date(it.received_at).toISOString().slice(0,16).replace('T',' ') : '';
    return `<tr class="review-row" data-id="${it.id}">
      <td class="num">${it.review_score}</td>
      <td><code>${escapeHtml(String(it.id))}</code></td>
      <td>${time}</td>
      <td>#${escapeHtml(String(it.agent_id))}</td>
      <td>${rs}</td>
      <td class="call-row__excerpt">${escapeHtml(it.excerpt)}</td></tr>`;
  }).join('');
  $('#panel-review').innerHTML = `
    <h2>Review Queue <span class="new-badge">new</span></h2>
    <p class="muted">${d.total_flagged.toLocaleString()} of ${d.reviewed_population.toLocaleString()} calls carry a review signal. Every call is scored — the highest-priority exceptions are shown first, instead of a ~1% random sample. Evidence excerpts are PII-redacted.</p>
    <p>${chips}</p>
    <table class="data">
      <thead><tr><th>Score</th><th>ContactId</th><th>Time</th><th>Agent</th><th>Why flagged</th><th>Evidence (redacted)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  $$('#panel-review tbody tr').forEach(r => r.addEventListener('click', () => openCallModal(r.dataset.id)));
}

// ── Data Quality panel (new) ──────────────────────────────────────────
async function renderDataQualityPanel() {
  const d = await fetch('/api/data-quality').then(r => r.json());
  const cards = d.checks.map(c => `<div class="stat-card"><div class="label">${escapeHtml(c.label)}</div><div class="value">${c.count.toLocaleString()}</div><div class="sub">${c.pct}% · ${escapeHtml(c.note)}</div></div>`).join('');
  const pii = d.pii;
  const piiChips = Object.entries(pii.counts).map(([k, n]) => `<span class="tag">${k}: ${n.toLocaleString()}</span>`).join(' ');
  const langRows = Object.entries(d.language_counts).sort((a,b) => b[1]-a[1]).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td class="num">${v.toLocaleString()}</td></tr>`).join('');
  const statusRows = Object.entries(d.status_counts).sort((a,b) => b[1]-a[1]).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td class="num">${v.toLocaleString()}</td></tr>`).join('');
  $('#panel-dataquality').innerHTML = `
    <h2>Data Quality <span class="new-badge">new</span></h2>
    <p class="muted">${d.total_calls.toLocaleString()} calls across ${d.date_range.day_count} days (${d.date_range.from} → ${d.date_range.to}). Completeness checks raised in the workshop.</p>
    <div class="card-row">${cards}</div>
    <h3>PII detected (masked before display)</h3>
    <p class="muted">${pii.calls_with_pii.toLocaleString()} calls contain at least one PII match · ${pii.total_hits.toLocaleString()} total matches.</p>
    <p>${piiChips}</p>
    <div style="display:flex;gap:32px;flex-wrap:wrap;margin-top:12px">
      <div><h3>Language</h3><table class="data"><thead><tr><th>Language</th><th>Calls</th></tr></thead><tbody>${langRows}</tbody></table></div>
      <div><h3>Transcript status</h3><table class="data"><thead><tr><th>Status</th><th>Calls</th></tr></thead><tbody>${statusRows}</tbody></table></div>
    </div>`;
}

function miniBars(values, sentiment = []) {
  const max = Math.max(...values, 1);
  const bars = values.map((v, i) => {
    const c = sentimentMixColor(Array.isArray(sentiment) ? sentiment[i] : null);
    const s = Array.isArray(sentiment) && sentiment[i] != null ? Number(sentiment[i]).toFixed(2) : 'n/a';
    return `<span style="display:inline-block;width:8px;height:${Math.max(1,(v/max)*24)}px;background:${c};margin-right:1px;vertical-align:bottom;border-radius:1px" title="${i}h: ${v} calls · avg sentiment ${s}"></span>`;
  }).join('');
  return `<div style="height:28px;line-height:0">${bars}</div>`;
}

// ── Anomalies panel ───────────────────────────────────────────────────
async function renderAnomaliesPanel() {
  const a = await fetch('/api/anomalies').then(r => r.json());
  const flaggedHours = a.overall.flagged.map(f => f.hour);
  const overallList = a.overall.flagged.map(f => `<li>Hour <code>${f.hour}h</code> — <strong>${f.count} calls</strong> (baseline ${f.baseline_mean}, threshold ${f.threshold})</li>`).join('') || '<li class="muted">No overall anomalies detected.</li>';
  const catList = a.by_category.map(f => `<li><span class="tag">${f.category}</span> at <code>${f.hour}h</code> — <strong>${f.count} calls</strong> (category baseline ${f.baseline_mean})</li>`).join('') || '<li class="muted">No category-level anomalies detected.</li>';
  $('#panel-anomalies').innerHTML = `
    <h2>Anomalies — outside the norm</h2>
    <h3>Overall hourly volume</h3>
    ${barsHtml(a.overall.hours, flaggedHours, null, a.overall.hourly_sentiment)}
    <p class="muted">μ = ${a.overall.mean} calls/hour · σ = ${a.overall.std} · threshold = μ + 2σ = ${a.overall.threshold}. Flagged hours in amber.</p>
    <h3>Flagged hours overall</h3>
    <ul>${overallList}</ul>
    <h3>Flagged category × hour combinations</h3>
    <ul>${catList}</ul>
  `;
}

// ── Agents panel ──────────────────────────────────────────────────────
async function renderAgentsPanel() {
  const data = await fetch('/api/agents').then(r => r.json());
  const agents = sortAgents(data.agents, state.agentSort);
  const rows = agents.map(a => {
    const s = a.sentiment;
    const cls = s.classified || 1;
    const fW = (s.frustrated / cls) * 100;
    const nW = (s.neutral / cls) * 100;
    const pW = (s.positive / cls) * 100;
    return `
      <tr data-agent="${a.agent_id}">
        <td><code>${a.agent_id}</code></td>
        <td class="num">${a.total_calls}</td>
        <td>
          <span class="agent-bars" style="width:140px">
            <span class="seg frustrated" style="width:${fW.toFixed(1)}%" title="${s.frustrated} frustrated"></span>
            <span class="seg neutral"    style="width:${nW.toFixed(1)}%" title="${s.neutral} neutral"></span>
            <span class="seg positive"   style="width:${pW.toFixed(1)}%" title="${s.positive} positive"></span>
          </span>
        </td>
        <td class="num">${a.frustrated_rate != null ? (a.frustrated_rate * 100).toFixed(0) + '%' : '—'}</td>
        <td class="num">${s.escalation}</td>
        <td class="num">${a.avg_transcript_chars.toLocaleString()}</td>
      </tr>`;
  }).join('');
  $('#panel-agents').innerHTML = `
    <h2>Agents — rollup & individual review</h2>
    <p class="muted">Click an agent to view their performance-review packet (top concern + exemplar calls).</p>
    <div class="filters" style="margin-bottom:10px">
      <label class="muted" for="agent-sort">Sort:</label>
      <select id="agent-sort">
        <option value="calls_desc" ${state.agentSort === 'calls_desc' ? 'selected' : ''}>Calls (high → low)</option>
        <option value="calls_asc" ${state.agentSort === 'calls_asc' ? 'selected' : ''}>Calls (low → high)</option>
        <option value="frustrated_desc" ${state.agentSort === 'frustrated_desc' ? 'selected' : ''}>Frustrated % (high → low)</option>
        <option value="escalations_desc" ${state.agentSort === 'escalations_desc' ? 'selected' : ''}>Escalations (high → low)</option>
        <option value="chars_desc" ${state.agentSort === 'chars_desc' ? 'selected' : ''}>Avg chars (high → low)</option>
        <option value="agent_asc" ${state.agentSort === 'agent_asc' ? 'selected' : ''}>Agent ID (A → Z)</option>
      </select>
    </div>
    <table class="data">
      <thead><tr>
        <th>Agent</th><th>Calls</th><th>Sentiment mix</th><th>Frustrated %</th><th>Escalations</th><th>Avg chars</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  $('#agent-sort')?.addEventListener('change', (e) => {
    state.agentSort = e.target.value;
    renderAgentsPanel();
  });
  $$('#panel-agents tbody tr').forEach(r => r.addEventListener('click', () => openAgentReview(r.dataset.agent)));
}

function sortAgents(agents, mode) {
  const copy = [...agents];
  const byAgent = (a, b) => String(a.agent_id || '').localeCompare(String(b.agent_id || ''));
  const byNum = (a, b, getter) => getter(b) - getter(a);
  if (mode === 'calls_asc') return copy.sort((a, b) => (a.total_calls || 0) - (b.total_calls || 0) || byAgent(a, b));
  if (mode === 'frustrated_desc') return copy.sort((a, b) => byNum(a, b, x => (x.frustrated_rate ?? -1)) || byAgent(a, b));
  if (mode === 'escalations_desc') return copy.sort((a, b) => byNum(a, b, x => x.sentiment?.escalation || 0) || byAgent(a, b));
  if (mode === 'chars_desc') return copy.sort((a, b) => byNum(a, b, x => x.avg_transcript_chars || 0) || byAgent(a, b));
  if (mode === 'agent_asc') return copy.sort(byAgent);
  return copy.sort((a, b) => (b.total_calls || 0) - (a.total_calls || 0) || byAgent(a, b));
}

async function openAgentReview(agentId) {
  const p = await fetch(`/api/agents/${encodeURIComponent(agentId)}/review`).then(r => r.json());
  if (p.error) { alert(p.error); return; }
  const exemplarsHtml = (list, kind) => list.length === 0
    ? `<p class="muted">No ${kind} calls.</p>`
    : list.map(c => `
        <div class="call-row" data-id="${c.id}" style="grid-template-columns: 100px 1fr 90px;">
          <div class="call-row__id">${c.id}</div>
          <div class="call-row__excerpt">${escapeHtml(c.excerpt)}</div>
          <div><span class="tag tag--${c.sentiment.label}">${c.sentiment.label}</span></div>
        </div>`).join('');
  const catRows = p.top_categories.map(c => `<li><span class="tag">${c.id}</span> — ${c.count} call(s)</li>`).join('');

  $('#call-modal-body').innerHTML = `
    <h2>Agent #${p.agent_id} — Review packet</h2>
    <p class="muted">${p.window.total} calls in window · ${new Date(p.window.from).toISOString().slice(11,16)} → ${new Date(p.window.to).toISOString().slice(11,16)}</p>
    <h3>Top categories handled</h3>
    <ul>${catRows}</ul>
    <h3>Concern calls (frustrated / escalated)</h3>
    ${exemplarsHtml(p.concern_calls, 'concern')}
    <h3>Exemplar good calls</h3>
    ${exemplarsHtml(p.exemplar_good_calls, 'positive')}
    <p class="muted" style="margin-top:14px">Click any row above to drill into the full transcript.</p>
  `;
  $('#call-modal').removeAttribute('hidden');
  $$('#call-modal-body .call-row').forEach(r => r.addEventListener('click', () => openCallModal(r.dataset.id)));
}

// ── Ask panel ─────────────────────────────────────────────────────────
function setupAskPanel() {
  $$('.example-q').forEach(b => b.addEventListener('click', () => {
    $('#ask-input').value = b.textContent;
    $('#ask-input').focus();
  }));
  $('#ask-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#ask-input').value.trim();
    if (!q) return;
    appendAsk(q, '_loading_');
    $('#ask-input').value = '';
    try {
      const r = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q }),
      });
      const data = await r.json();
      if (!r.ok) {
        replaceLastAsk(q, '<div class="ask-err">' + escapeHtml(data.error || 'Request failed') + (data.hint ? ' — ' + escapeHtml(data.hint) : '') + '</div>');
      } else {
        replaceLastAsk(q, '<div class="ask-a">' + escapeHtml(data.answer) + '</div>');
      }
    } catch (err) {
      replaceLastAsk(q, '<div class="ask-err">' + escapeHtml(err.message) + '</div>');
    }
  });
}

function appendAsk(q, body) {
  const div = document.createElement('div');
  div.className = 'ask-entry';
  div.dataset.q = q;
  div.innerHTML = `<div class="ask-q">Q: ${escapeHtml(q)}</div><div class="ask-body">${body === '_loading_' ? '<div class="muted">Thinking…</div>' : body}</div>`;
  $('#ask-history').prepend(div);
}
function replaceLastAsk(q, body) {
  const e = $('#ask-history .ask-entry');
  if (!e) { appendAsk(q, body); return; }
  $('.ask-body', e).innerHTML = body;
}

// ── Helpers ───────────────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, m =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

boot();
