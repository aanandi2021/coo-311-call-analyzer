// CoO 311 Call Analyzer — Workbench server
// Port 5240

const express = require('express');
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const { loadDefault, loadFromXlsx } = require('../src/loader');
const { quickCategorize, CATEGORIES } = require('../src/modules/categorize');
const { score: scoreSentiment } = require('../src/modules/sentiment');
const trends = require('../src/modules/trends');
const agents = require('../src/modules/agents');
const { redact, redactionSummary } = require('../src/modules/redact');
const { buildReviewQueue, qualityFlags } = require('../src/modules/review');

const PORT = 5240;
const app = express();
app.use(express.json({ limit: '4mb' }));

// ── Load .env ──
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf-8').split('\n').forEach(line => {
    const m = line.match(/^\s*([\w]+)\s*=\s*(.+?)\s*$/);
    if (m) process.env[m[1]] = m[2];
  });
}

function resolveGitHubToken() {
  if (process.env.GITHUB_TOKEN) {
    return { token: process.env.GITHUB_TOKEN, source: 'env' };
  }
  try {
    const token = execSync('gh auth token', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (token) return { token, source: 'gh' };
  } catch {
    // Ignore and return missing token state.
  }
  return { token: null, source: 'none' };
}
const GHCP = resolveGitHubToken();
const CATEGORY_IDS = new Set(CATEGORIES.map(c => c.id));
const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

// ── Load + auto-enrich at startup ──
console.log('Loading 311 transcripts…');
let DATASET_SOURCE = '';
let DATASET_KIND = '';
let DATASET_META = {};
let CALLS = [];
let ENRICHMENT_MODE = 'heuristic';
let ANALYSIS_JOB = null;
let THEME_MODE = 'seeded';
let THEME_JOB = null;

const THEME_SEEDS = {
  'Roads & Winter Operations': ['pothole', 'road', 'pavement', 'street', 'snow', 'plow', 'ice', 'windrow', 'salt'],
  'Water & Sewer Issues': ['water', 'sewer', 'drain', 'flood', 'hydrant', 'leak', 'pressure'],
  'Waste & Recycling': ['garbage', 'trash', 'recycling', 'green bin', 'blue bin', 'collection', 'pickup'],
  'By-law & Enforcement': ['noise', 'parking', 'bylaw', 'complaint', 'ticket', 'illegal', 'animal', 'off leash'],
  'Parks, Trees & Public Spaces': ['park', 'tree', 'branch', 'playground', 'trail', 'bench', 'graffiti'],
  'Transit & Mobility': ['oc transpo', 'transit', 'bus', 'lrt', 'o-train', 'stop', 'shelter'],
  'Service Experience & Escalation': ['supervisor', 'manager', 'escalate', 'frustrated', 'unresolved', 'waited'],
};

function enrichCalls(calls) {
  let enrichedCount = 0;
  for (const c of calls) {
    c.enrichment.category = quickCategorize(c.transcript);
    c.enrichment.sentiment = scoreSentiment(c.transcript);
    c.enrichment.topics = [];
    c.enrichment.theme = {
      name: inferSeedTheme(c.transcript),
      confidence: 'low',
      rationale: null,
      method: 'seeded',
    };
    enrichedCount++;
  }
  ENRICHMENT_MODE = 'heuristic';
  THEME_MODE = 'seeded';
  return enrichedCount;
}

function applyLoadedDataset(loaded) {
  CALLS = loaded.calls;
  DATASET_SOURCE = loaded.source;
  DATASET_KIND = loaded.kind || 'unknown';
  DATASET_META = loaded.meta || {};
  const enrichedCount = enrichCalls(CALLS);
  return {
    calls: CALLS.length,
    enriched: enrichedCount,
    dataset: path.basename(DATASET_SOURCE),
    dataset_kind: DATASET_KIND,
  };
}

function parseJsonArrayFromLLM(content) {
  const text = String(content || '');
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error('LLM response did not contain JSON array');
  return JSON.parse(match[0]);
}

function tokenizeTheme(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function inferSeedTheme(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return 'General Service Request';
  let bestTheme = 'General Service Request';
  let bestScore = 0;
  for (const [theme, seeds] of Object.entries(THEME_SEEDS)) {
    const score = seeds.reduce((acc, seed) => acc + (t.includes(seed) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestTheme = theme;
    }
  }
  return bestTheme;
}

function inferSeedTopics(text, limit = 6) {
  const toks = tokenizeTheme(text).filter(w => w.length > 3);
  const freq = {};
  for (const w of toks) freq[w] = (freq[w] || 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([w]) => w);
}

function normalizeLLMItem(item) {
  const sentimentLabelRaw = String(item.sentiment_label || '').toLowerCase();
  const sentimentLabel = ['frustrated', 'neutral', 'positive'].includes(sentimentLabelRaw)
    ? sentimentLabelRaw
    : 'neutral';

  const categoryIdRaw = String(item.category_id || '').trim();
  const categoryId = CATEGORY_IDS.has(categoryIdRaw) ? categoryIdRaw : 'other';
  const categoryName = CATEGORY_BY_ID[categoryId]?.name || categoryId;
  const confidenceRaw = String(item.theme_confidence || '').toLowerCase();
  const confidence = ['high', 'medium', 'low'].includes(confidenceRaw) ? confidenceRaw : 'medium';
  const themeName = String(item.primary_theme || '').trim() || 'Other';
  const sentimentScore = Number(item.sentiment_score);
  const score = Number.isFinite(sentimentScore)
    ? Math.max(-1, Math.min(1, sentimentScore))
    : sentimentLabel === 'frustrated'
      ? -0.5
      : sentimentLabel === 'positive'
        ? 0.5
        : 0;

  const topics = Array.isArray(item.topics)
    ? item.topics.map(t => String(t || '').trim()).filter(Boolean).slice(0, 8)
    : [];

  return {
    category: {
      id: categoryId,
      name: categoryName,
      method: 'llm',
      confidence,
      rationale: String(item.rationale || '').trim() || null,
    },
    sentiment: {
      label: sentimentLabel,
      score: Number(score.toFixed(3)),
      escalation: !!item.escalation,
      method: 'llm',
      confidence,
    },
    topics,
    theme: {
      name: themeName,
      confidence,
      rationale: String(item.rationale || '').trim() || null,
    },
  };
}

async function classifyBatchWithLLM(batch, token) {
  const categoryGuide = CATEGORIES.map(c => `- ${c.id}: ${c.definition}`).join('\n');
  const compactBatch = batch.map(c => ({
    id: c.id,
    transcript: String(c.transcript || '').slice(0, 1800),
    status: c.status || '',
    language: c.language || '',
  }));

  const systemPrompt = `You are a City of Ottawa 311 transcript analyst.
Classify each call into one category, sentiment, themes and topic labels.
Return JSON array only.

Allowed category_id values:
${categoryGuide}

Output schema for each item:
{
  "id": "<call id>",
  "category_id": "<allowed category id>",
  "sentiment_label": "frustrated|neutral|positive",
  "sentiment_score": -1 to 1,
  "escalation": true|false,
  "topics": ["short topic", "..."],
  "primary_theme": "theme label",
  "theme_confidence": "high|medium|low",
  "rationale": "one short sentence"
}`;

  const userPrompt = `Analyze these calls:\n${JSON.stringify(compactBatch)}`;

  const resp = await fetch('https://models.github.ai/inference/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai/gpt-4o',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 3500,
    }),
  });
  if (!resp.ok) {
    const detail = await resp.text();
    throw new Error(`LLM request failed (${resp.status}): ${detail.slice(0, 400)}`);
  }
  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || '';
  let items;
  try {
    const maybeObj = JSON.parse(content);
    if (Array.isArray(maybeObj)) items = maybeObj;
    else if (Array.isArray(maybeObj.results)) items = maybeObj.results;
  } catch {
    // Fall back to regex extractor below.
  }
  if (!items) items = parseJsonArrayFromLLM(content);
  return items;
}

async function runLLMAnalysis({ maxCalls }) {
  if (!GHCP.token) throw new Error('GITHUB_TOKEN is required for LLM analysis');
  const targetCalls = Number.isFinite(maxCalls) && maxCalls > 0
    ? CALLS.slice(0, Math.min(maxCalls, CALLS.length))
    : CALLS;
  const total = targetCalls.length;
  ANALYSIS_JOB = {
    mode: 'llm',
    running: true,
    total,
    processed: 0,
    started_at: new Date().toISOString(),
    finished_at: null,
    error: null,
  };
  const batchSize = 12;
  try {
    for (let i = 0; i < total; i += batchSize) {
      const batch = targetCalls.slice(i, i + batchSize);
      let items;
      let attempts = 0;
      while (true) {
        attempts++;
        try {
          items = await classifyBatchWithLLM(batch, GHCP.token);
          break;
        } catch (err) {
          if (attempts >= 3) throw err;
          await new Promise(r => setTimeout(r, 600 * attempts));
        }
      }
      const byId = Object.fromEntries(items.map(x => [String(x.id), x]));
      for (const call of batch) {
        const item = byId[String(call.id)];
        if (!item) continue;
        const normalized = normalizeLLMItem(item);
        call.enrichment.category = normalized.category;
        call.enrichment.sentiment = normalized.sentiment;
        call.enrichment.topics = normalized.topics;
        call.enrichment.theme = normalized.theme;
      }
      ANALYSIS_JOB.processed = Math.min(total, i + batch.length);
    }
    ENRICHMENT_MODE = 'llm';
    ANALYSIS_JOB.running = false;
    ANALYSIS_JOB.finished_at = new Date().toISOString();
  } catch (err) {
    ANALYSIS_JOB.running = false;
    ANALYSIS_JOB.error = String(err.message || err);
    ANALYSIS_JOB.finished_at = new Date().toISOString();
    throw err;
  }
}

async function classifyThemeBatchWithLLM(batch, token) {
  const themeList = Object.keys(THEME_SEEDS)
    .map(name => `- ${name}: ${THEME_SEEDS[name].join(', ')}`)
    .join('\n');
  const compactBatch = batch.map(c => ({
    id: c.id,
    transcript: String(c.transcript || '').slice(0, 1800),
    category: c.enrichment?.category?.id || 'other',
    sentiment: c.enrichment?.sentiment?.label || 'neutral',
  }));
  const systemPrompt = `You are clustering 311 call transcripts into operational themes.
Assign exactly one primary theme from the list and 3-6 short topic labels.
Return JSON array only.

Theme options:
${themeList}

Schema:
{
  "id": "<call id>",
  "primary_theme": "<one theme option>",
  "theme_confidence": "high|medium|low",
  "topics": ["topic", "..."],
  "rationale": "one short sentence"
}`;

  const userPrompt = `Cluster these calls:\n${JSON.stringify(compactBatch)}`;
  const resp = await fetch('https://models.github.ai/inference/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai/gpt-4o',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 2600,
    }),
  });
  if (!resp.ok) {
    const detail = await resp.text();
    throw new Error(`Theme LLM request failed (${resp.status}): ${detail.slice(0, 400)}`);
  }
  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || '';
  let items;
  try {
    const maybeObj = JSON.parse(content);
    if (Array.isArray(maybeObj)) items = maybeObj;
    else if (Array.isArray(maybeObj.results)) items = maybeObj.results;
  } catch {}
  if (!items) items = parseJsonArrayFromLLM(content);
  return items;
}

async function runThemeAnalysis({ maxCalls }) {
  if (!GHCP.token) throw new Error('GITHUB_TOKEN is required for Theme Analyze');
  const targetCalls = Number.isFinite(maxCalls) && maxCalls > 0
    ? CALLS.slice(0, Math.min(maxCalls, CALLS.length))
    : CALLS;
  THEME_JOB = {
    mode: 'llm-theme',
    running: true,
    total: targetCalls.length,
    processed: 0,
    started_at: new Date().toISOString(),
    finished_at: null,
    error: null,
  };
  const batchSize = 14;
  try {
    for (let i = 0; i < targetCalls.length; i += batchSize) {
      const batch = targetCalls.slice(i, i + batchSize);
      let items;
      let attempts = 0;
      while (true) {
        attempts++;
        try {
          items = await classifyThemeBatchWithLLM(batch, GHCP.token);
          break;
        } catch (err) {
          if (attempts >= 3) throw err;
          await new Promise(r => setTimeout(r, attempts * 700));
        }
      }
      const byId = Object.fromEntries(items.map(x => [String(x.id), x]));
      for (const call of batch) {
        const item = byId[String(call.id)];
        if (!item) continue;
        const themeName = Object.prototype.hasOwnProperty.call(THEME_SEEDS, String(item.primary_theme || '').trim())
          ? String(item.primary_theme).trim()
          : inferSeedTheme(call.transcript);
        const confRaw = String(item.theme_confidence || '').toLowerCase();
        const confidence = ['high', 'medium', 'low'].includes(confRaw) ? confRaw : 'medium';
        const topics = Array.isArray(item.topics)
          ? item.topics.map(t => String(t || '').trim()).filter(Boolean).slice(0, 8)
          : inferSeedTopics(call.transcript, 6);
        call.enrichment.theme = {
          name: themeName,
          confidence,
          rationale: String(item.rationale || '').trim() || null,
          method: 'llm',
        };
        call.enrichment.topics = topics;
      }
      THEME_JOB.processed = Math.min(targetCalls.length, i + batch.length);
    }
    THEME_MODE = 'llm';
    THEME_JOB.running = false;
    THEME_JOB.finished_at = new Date().toISOString();
  } catch (err) {
    THEME_JOB.running = false;
    THEME_JOB.error = String(err.message || err);
    THEME_JOB.finished_at = new Date().toISOString();
    throw err;
  }
}

function buildThemeClusters(calls) {
  const groups = {};
  for (const c of calls) {
    const theme = c.enrichment?.theme?.name || inferSeedTheme(c.transcript);
    if (!groups[theme]) groups[theme] = [];
    groups[theme].push(c);
  }
  const clusterList = Object.entries(groups).map(([theme, rows]) => {
    const topicFreq = {};
    let scoreTotal = 0;
    let scoreCount = 0;
    for (const r of rows) {
      for (const t of (r.enrichment?.topics || [])) {
        topicFreq[t] = (topicFreq[t] || 0) + 1;
      }
      const s = r.enrichment?.sentiment?.score;
      if (typeof s === 'number') {
        scoreTotal += s;
        scoreCount++;
      }
    }
    const subThemes = Object.entries(topicFreq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name, count }));
    const sample_calls = rows.slice(0, 5).map(r => ({
      id: r.id,
      agent_id: r.agent_id,
      sentiment: r.enrichment?.sentiment?.label || 'neutral',
      excerpt: String(r.transcript || '').slice(0, 180),
    }));
    return {
      theme,
      count: rows.length,
      avg_sentiment: scoreCount ? Number((scoreTotal / scoreCount).toFixed(3)) : 0,
      subthemes: subThemes,
      sample_calls,
    };
  });
  return clusterList.sort((a, b) => b.count - a.count);
}

try {
  const loaded = loadDefault();
  const stats = applyLoadedDataset(loaded);
  console.log(`  ✓ Loaded ${stats.calls} calls (${stats.dataset_kind}) from ${stats.dataset}`);
  console.log(`  ✓ Enriched ${stats.enriched} calls`);
} catch (e) {
  console.error('  ✗ Failed to load any dataset:', e.message);
  process.exit(1);
}

// ── Static files ──
app.use(express.static(path.join(__dirname)));

// ── API: dataset summary / health ──
app.post('/api/ingest', (req, res) => {
  try {
    const requested = String(req.body?.path || '').trim();
    let loaded;
    if (requested) {
      const fullPath = path.isAbsolute(requested)
        ? requested
        : path.resolve(__dirname, '..', requested);
      const x = loadFromXlsx(fullPath);
      loaded = { source: fullPath, calls: x.calls, kind: 'xlsx', meta: x.meta };
    } else {
      loaded = loadDefault();
    }
    const result = applyLoadedDataset(loaded);
    res.json({ ok: true, ...result, source: DATASET_SOURCE });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/analyze/status', (req, res) => {
  const completed = CALLS.filter(c => c.enrichment?.category && c.enrichment?.sentiment).length;
  res.json({
    enrichment_mode: ENRICHMENT_MODE,
    theme_mode: THEME_MODE,
    coverage: {
      completed,
      total: CALLS.length,
      pct: CALLS.length ? Number(((completed / CALLS.length) * 100).toFixed(1)) : 0,
    },
    job: ANALYSIS_JOB,
    theme_job: THEME_JOB,
  });
});

app.post('/api/analyze/llm/start', async (req, res) => {
  if (!GHCP.token) {
    return res.status(503).json({ ok: false, error: 'GITHUB_TOKEN is required for LLM analysis' });
  }
  if (ANALYSIS_JOB?.running) {
    return res.status(409).json({ ok: false, error: 'LLM analysis already running', job: ANALYSIS_JOB });
  }
  const maxCalls = Number(req.body?.maxCalls);
  ANALYSIS_JOB = {
    mode: 'llm',
    running: true,
    total: CALLS.length,
    processed: 0,
    started_at: new Date().toISOString(),
    finished_at: null,
    error: null,
  };
  runLLMAnalysis({ maxCalls }).catch((err) => {
    console.error('LLM analysis failed:', err.message);
  });
  res.json({ ok: true, started: true, job: ANALYSIS_JOB });
});

app.get('/api/themes', (req, res) => {
  const clusters = buildThemeClusters(CALLS);
  res.json({
    enrichment_mode: ENRICHMENT_MODE,
    theme_mode: THEME_MODE,
    total_themes: clusters.length,
    clusters,
  });
});

app.get('/api/themes/status', (req, res) => {
  const themed = CALLS.filter(c => c.enrichment?.theme?.name).length;
  res.json({
    theme_mode: THEME_MODE,
    coverage: {
      completed: themed,
      total: CALLS.length,
      pct: CALLS.length ? Number(((themed / CALLS.length) * 100).toFixed(1)) : 0,
    },
    job: THEME_JOB,
  });
});

app.post('/api/themes/analyze/start', (req, res) => {
  if (!GHCP.token) {
    return res.status(503).json({ ok: false, error: 'GITHUB_TOKEN is required for Theme Analyze' });
  }
  if (THEME_JOB?.running) {
    return res.status(409).json({ ok: false, error: 'Theme Analyze is already running', job: THEME_JOB });
  }
  const maxCalls = Number(req.body?.maxCalls);
  THEME_JOB = {
    mode: 'llm-theme',
    running: true,
    total: CALLS.length,
    processed: 0,
    started_at: new Date().toISOString(),
    finished_at: null,
    error: null,
  };
  runThemeAnalysis({ maxCalls }).catch((err) => {
    console.error('Theme Analyze failed:', err.message);
  });
  res.json({ ok: true, started: true, job: THEME_JOB });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'coo-311',
    version: '0.1.0',
    dataset: path.basename(DATASET_SOURCE),
    dataset_kind: DATASET_KIND,
    calls: CALLS.length,
    llm_configured: !!GHCP.token,
    llm_source: GHCP.source,
    llm_provider: GHCP.token ? 'ghcp' : 'none',
    enrichment_mode: ENRICHMENT_MODE,
    theme_mode: THEME_MODE,
  });
});

app.get('/api/stats', (req, res) => {
  const buckets = trends.bucketByHour(CALLS);
  const hourlySentiment = trends.sentimentByHour(CALLS);
  const cats = trends.categoryTotals(CALLS);
  const sent = trends.sentimentBreakdown(CALLS);
  const dates = CALLS.map(c => c.received_at).filter(Boolean).sort();
  const agentSet = new Set(CALLS.map(c => c.agent_id));
  const knownAgents = new Set(CALLS.filter(c => c.agent_id !== 'unknown').map(c => c.agent_id));
  const unknownAgentCount = CALLS.filter(c => c.agent_id === 'unknown').length;
  const namedAgentCount = CALLS.filter(c => c.agent_name).length;
  const statusCounts = {};
  const languageCounts = {};
  const transcriptLengths = [];
  for (const c of CALLS) {
    const st = c.status || '(blank)';
    statusCounts[st] = (statusCounts[st] || 0) + 1;
    const lang = c.language || '(blank)';
    languageCounts[lang] = (languageCounts[lang] || 0) + 1;
    transcriptLengths.push(c.transcript_chars || 0);
  }
  transcriptLengths.sort((a, b) => a - b);
  const p = (q) => transcriptLengths[Math.floor((transcriptLengths.length - 1) * q)] || 0;
  const transcriptStats = {
    min: transcriptLengths[0] || 0,
    p50: p(0.5),
    p90: p(0.9),
    max: transcriptLengths[transcriptLengths.length - 1] || 0,
    avg: transcriptLengths.length
      ? Math.round(transcriptLengths.reduce((a, b) => a + b, 0) / transcriptLengths.length)
      : 0,
  };
  res.json({
    dataset: path.basename(DATASET_SOURCE),
    total_calls: CALLS.length,
    distinct_agents: agentSet.size,
    known_agents: knownAgents.size,
    unknown_agent_count: unknownAgentCount,
    named_agent_count: namedAgentCount,
    date_range: { from: dates[0], to: dates[dates.length - 1], day_count: trends.distinctDates(CALLS).length },
    hourly_volume: buckets,
    hourly_sentiment: hourlySentiment,
    categories: cats,
    sentiment: sent,
    enrichment_mode: ENRICHMENT_MODE,
    theme_mode: THEME_MODE,
    status_counts: statusCounts,
    language_counts: languageCounts,
    transcript_stats: transcriptStats,
    header_parse: {
      raw_headers: DATASET_META.raw_headers || [],
      header_map: DATASET_META.header_map || {},
      missing_headers: DATASET_META.missing_headers || [],
      required_headers_ok: !!DATASET_META.required_headers_ok,
      parse_stats: DATASET_META.parse_stats || {},
    },
  });
});

// ── API: paginated calls list ──
app.get('/api/calls', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 500);
  const offset = parseInt(req.query.offset || '0', 10);
  const agent = req.query.agent;
  const category = req.query.category;
  const theme = req.query.theme;
  const sentiment = req.query.sentiment;
  const escalation = req.query.escalation === 'true';
  const search = String(req.query.q || '').toLowerCase();

  let filtered = CALLS;
  if (agent) filtered = filtered.filter(c => c.agent_id === agent);
  if (category) filtered = filtered.filter(c => c.enrichment?.category?.id === category);
  if (theme) filtered = filtered.filter(c => c.enrichment?.theme?.name === theme);
  if (sentiment) filtered = filtered.filter(c => c.enrichment?.sentiment?.label === sentiment);
  if (escalation) filtered = filtered.filter(c => c.enrichment?.sentiment?.escalation);
  if (search) filtered = filtered.filter(c => c.transcript.toLowerCase().includes(search));

  const total = filtered.length;
  const slice = filtered.slice(offset, offset + limit).map(c => ({
    id: c.id,
    received_at: c.received_at,
    agent_id: c.agent_id,
    transcript_chars: c.transcript_chars,
    excerpt: redact(c.transcript.slice(0, 220)).text,
    category: c.enrichment?.category || null,
    sentiment: c.enrichment?.sentiment || null,
    theme: c.enrichment?.theme || null,
    topics: c.enrichment?.topics || [],
  }));

  res.json({ total, offset, limit, calls: slice });
});

// ── API: single call (full transcript, redacted by default) ──
app.get('/api/call/:id', (req, res) => {
  const c = CALLS.find(c => c.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'call not found' });
  const red = redact(c.transcript);
  res.json({
    ...c,
    transcript_redacted: red.text,
    pii: { counts: red.counts, total: red.total },
    quality_flags: qualityFlags(c),
  });
});

// ── API: trends ──
app.get('/api/trends', (req, res) => {
  res.json({
    hourly_volume: trends.bucketByHour(CALLS),
    hourly_sentiment: trends.sentimentByHour(CALLS),
    by_category: trends.categoryTotals(CALLS),
    by_category_hour: trends.bucketByCategoryAndHour(CALLS),
    by_category_hour_sentiment: trends.sentimentByCategoryAndHour(CALLS),
    sentiment: trends.sentimentBreakdown(CALLS),
  });
});

// ── API: anomalies ──
app.get('/api/anomalies', (req, res) => {
  res.json({
    overall: trends.anomalousHours(CALLS),
    by_category: trends.anomalousCategoryHours(CALLS),
  });
});

// ── API: daily trends (multi-day, 28-day export) ── (new)
app.get('/api/trends/daily', (req, res) => {
  res.json(trends.anomalousDays(CALLS));
});

// ── API: agents rollup (with team baselines) ──
app.get('/api/agents', (req, res) => {
  const list = agents.rollup(CALLS);
  res.json({ agents: list, baseline: list.baseline || null });
});

// ── API: per-agent review packet ──
app.get('/api/agents/:id/review', (req, res) => {
  const packet = agents.reviewPacket(CALLS, req.params.id, { limit: 5 });
  if (!packet) return res.status(404).json({ error: 'no calls for that agent' });
  // Redact evidence excerpts before returning.
  for (const c of [...(packet.concern_calls || []), ...(packet.exemplar_good_calls || [])]) {
    if (c.excerpt) c.excerpt = redact(c.excerpt).text;
  }
  res.json(packet);
});

// ── API: exception-led review queue ── (new)
app.get('/api/review', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '100', 10), 500);
  res.json(buildReviewQueue(CALLS, { limit }));
});

// ── API: data-quality summary ── (new)
app.get('/api/data-quality', (req, res) => {
  const total = CALLS.length;
  const statusCounts = {};
  const languageCounts = {};
  let emptyTranscripts = 0;
  let missingAgent = 0;
  let missingDatetime = 0;
  let nonEnglish = 0;
  const idSeen = new Map();
  let duplicateIds = 0;
  for (const c of CALLS) {
    const st = c.status || '(blank)';
    statusCounts[st] = (statusCounts[st] || 0) + 1;
    const lang = c.language || '(blank)';
    languageCounts[lang] = (languageCounts[lang] || 0) + 1;
    if (!c.transcript || !c.transcript.trim()) emptyTranscripts++;
    if (c.agent_id === 'unknown' || !c.agent_id) missingAgent++;
    if (!c.received_at) missingDatetime++;
    if (lang && lang.toLowerCase() !== 'en-us' && lang !== '(blank)') nonEnglish++;
    idSeen.set(c.id, (idSeen.get(c.id) || 0) + 1);
  }
  for (const n of idSeen.values()) if (n > 1) duplicateIds += n - 1;
  const pii = redactionSummary(CALLS);
  const pctOf = (n) => (total ? Number(((n / total) * 100).toFixed(1)) : 0);
  res.json({
    total_calls: total,
    checks: [
      { key: 'empty_transcripts', label: 'Empty transcripts', count: emptyTranscripts, pct: pctOf(emptyTranscripts), note: 'No text to analyse — excluded from quality signals.' },
      { key: 'missing_agent_id', label: 'Missing agent ID', count: missingAgent, pct: pctOf(missingAgent), note: 'Cannot attribute to an agent for coaching.' },
      { key: 'non_english', label: 'Non en-US language', count: nonEnglish, pct: pctOf(nonEnglish), note: 'French/bilingual transcription flagged as unreliable in workshop.' },
      { key: 'missing_datetime', label: 'Unparseable timestamp', count: missingDatetime, pct: pctOf(missingDatetime), note: 'Dropped from time-of-day / daily trends.' },
      { key: 'duplicate_ids', label: 'Duplicate ContactIds', count: duplicateIds, pct: pctOf(duplicateIds), note: 'Repeated IDs may double-count.' },
    ],
    status_counts: statusCounts,
    language_counts: languageCounts,
    pii,
    date_range: (() => {
      const days = trends.distinctDates(CALLS);
      return { from: days[0] || null, to: days[days.length - 1] || null, day_count: days.length };
    })(),
  });
});

// ── API: chat (LLM passthrough w/ basic context) ──
app.post('/api/chat', async (req, res) => {
  const token = GHCP.token;
  if (!token) {
    return res.status(503).json({
      error: 'LLM not configured',
      hint: 'Set GITHUB_TOKEN in .env or run `gh auth login` to enable GHCP chat.',
    });
  }
  const question = String(req.body?.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question required' });

  // Build a compact context: dataset summary + small sample of relevant calls
  const stats = {
    total_calls: CALLS.length,
    categories: trends.categoryTotals(CALLS),
    sentiment: trends.sentimentBreakdown(CALLS),
    hourly_volume: trends.bucketByHour(CALLS),
  };

  const sample = CALLS.slice(0, 12).map(c => ({
    id: c.id, agent: c.agent_id, hour: c.received_hour,
    category: c.enrichment?.category?.name,
    sentiment: c.enrichment?.sentiment?.label,
    excerpt: c.transcript.slice(0, 300),
  }));

  const systemPrompt = `You are an analyst for the City of Ottawa 311 contact centre.
You answer questions about the loaded dataset of call transcripts. Be concise.
When you cite specific calls, refer to them by ContactId.
You have these aggregate stats:
${JSON.stringify(stats, null, 2)}

A small sample of calls (NOT the full dataset — just enough to give you flavor):
${JSON.stringify(sample, null, 2)}`;

  try {
    const resp = await fetch('https://models.github.ai/inference/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'openai/gpt-4o',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: question },
        ],
        temperature: 0.2,
        max_tokens: 800,
      }),
    });
    if (!resp.ok) {
      const t = await resp.text();
      return res.status(502).json({ error: 'LLM error', detail: t });
    }
    const data = await resp.json();
    const answer = data.choices?.[0]?.message?.content || '(no answer)';
    res.json({ answer });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n  CoO 311 Call Analyzer — http://localhost:${PORT}`);
  const tokenMsg = GHCP.token ? `configured ✓ (${GHCP.source})` : 'NOT set (chat will be disabled)';
  console.log(`  GITHUB_TOKEN: ${tokenMsg}\n`);
});
