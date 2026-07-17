// Per-agent rollup + individual-review packet generator.
// Operates on enriched calls (must have sentiment + ideally category populated).

function rollup(calls) {
  const byAgent = {};
  for (const c of calls) {
    const id = c.agent_id || 'unknown';
    if (!byAgent[id]) {
      byAgent[id] = {
        agent_id: id,
        agent_name: c.agent_name || null,
        total_calls: 0,
        total_chars: 0,
        sentiment: { frustrated: 0, neutral: 0, positive: 0, unclassified: 0, escalation: 0 },
        categories: {},
        hours: Array.from({ length: 24 }, () => 0),
      };
    }
    const a = byAgent[id];
    a.total_calls++;
    a.total_chars += c.transcript_chars;

    const s = c.enrichment?.sentiment;
    if (!s) a.sentiment.unclassified++;
    else {
      a.sentiment[s.label] = (a.sentiment[s.label] || 0) + 1;
      if (s.escalation) a.sentiment.escalation++;
    }

    const cat = c.enrichment?.category?.id || 'unclassified';
    a.categories[cat] = (a.categories[cat] || 0) + 1;

    if (c.received_hour != null) a.hours[c.received_hour]++;
  }

  // Compute derived metrics
  for (const a of Object.values(byAgent)) {
    const sent = a.sentiment;
    const classified = sent.frustrated + sent.neutral + sent.positive;
    a.sentiment.classified = classified;
    a.frustrated_rate = classified > 0 ? Number((sent.frustrated / classified).toFixed(3)) : null;
    a.escalation_rate = a.total_calls > 0 ? Number((sent.escalation / a.total_calls).toFixed(3)) : null;
    a.avg_transcript_chars = Math.round(a.total_chars / Math.max(1, a.total_calls));
  }

  const list = Object.values(byAgent).sort((a,b) => b.total_calls - a.total_calls);
  attachBaselines(list);
  return list;
}

// Team baselines let a specialist read each agent RELATIVE to the cohort,
// instead of judging raw counts. Workshop point: consistency should be
// externalised, not carried in one reviewer's head. Agents with < MIN_CALLS
// are excluded from the baseline so tiny samples don't skew it, but they still
// receive a vs_baseline read-out.
const MIN_BASELINE_CALLS = 20;

function median(nums) {
  const arr = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : Number(((arr[mid - 1] + arr[mid]) / 2).toFixed(3));
}

function attachBaselines(list) {
  const eligible = list.filter((a) => a.total_calls >= MIN_BASELINE_CALLS && a.agent_id !== 'unknown');
  const baseline = {
    agents_in_baseline: eligible.length,
    min_calls: MIN_BASELINE_CALLS,
    median_frustrated_rate: median(eligible.map((a) => a.frustrated_rate)),
    median_escalation_rate: median(eligible.map((a) => a.escalation_rate)),
    median_avg_chars: median(eligible.map((a) => a.avg_transcript_chars)),
  };
  for (const a of list) {
    a.vs_baseline = {
      frustrated_rate_delta: deltaVs(a.frustrated_rate, baseline.median_frustrated_rate),
      escalation_rate_delta: deltaVs(a.escalation_rate, baseline.median_escalation_rate),
      avg_chars_delta: deltaVs(a.avg_transcript_chars, baseline.median_avg_chars),
      in_baseline: a.total_calls >= MIN_BASELINE_CALLS && a.agent_id !== 'unknown',
    };
  }
  list.baseline = baseline;
}

function deltaVs(value, base) {
  if (value == null || base == null) return null;
  return Number((value - base).toFixed(3));
}

// Build a per-agent review packet — exemplar good and concern calls.
function reviewPacket(calls, agentId, opts = {}) {
  const limit = opts.limit || 5;
  const agentCalls = calls.filter(c => (c.agent_id || 'unknown') === String(agentId));
  if (agentCalls.length === 0) return null;

  const withSentiment = agentCalls.filter(c => c.enrichment?.sentiment);
  const concern = withSentiment
    .filter(c => c.enrichment.sentiment.label === 'frustrated' || c.enrichment.sentiment.escalation)
    .sort((a,b) => a.enrichment.sentiment.score - b.enrichment.sentiment.score)
    .slice(0, limit);

  const good = withSentiment
    .filter(c => c.enrichment.sentiment.label === 'positive')
    .sort((a,b) => b.enrichment.sentiment.score - a.enrichment.sentiment.score)
    .slice(0, limit);

  const cats = {};
  for (const c of agentCalls) {
    const cat = c.enrichment?.category?.id || 'unclassified';
    cats[cat] = (cats[cat] || 0) + 1;
  }
  const topCategories = Object.entries(cats)
    .sort((a,b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, n]) => ({ id, count: n }));

  return {
    agent_id: String(agentId),
    agent_name: agentCalls[0].agent_name,
    window: { from: agentCalls[0].received_at, to: agentCalls[agentCalls.length-1].received_at, total: agentCalls.length },
    top_categories: topCategories,
    concern_calls: concern.map(simplify),
    exemplar_good_calls: good.map(simplify),
  };
}

function simplify(c) {
  return {
    id: c.id,
    received_at: c.received_at,
    sentiment: c.enrichment?.sentiment || null,
    category: c.enrichment?.category || null,
    excerpt: String(c.transcript || '').slice(0, 400),
    transcript_chars: c.transcript_chars,
  };
}

module.exports = { rollup, reviewPacket };
