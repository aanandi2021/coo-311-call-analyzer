// Exception-led review queue.
// Workshop P1: QA currently samples ~1% of calls (~2 per agent per month).
// This ranks the FULL population by review priority so specialists spend their
// judgement on the calls most likely to need it, rather than a random sample.

const { redact } = require('./redact');

const UNRESOLVED_PATTERNS = [
  /call(ed|ing)?\s+back/i,
  /call(ed)?\s+before/i,
  /\bagain\b/i,
  /(second|third|fourth|multiple)\s+time/i,
  /still\s+(not|no|hasn'?t|haven'?t|waiting)/i,
  /no\s?(one|body)\s+(called|came|showed|helped)/i,
  /promised/i,
  /supposed\s+to/i,
  /weeks?\s+ago/i,
  /never\s+(got|received|heard)/i,
];

// Signals that this call is potentially not "clean" for downstream metrics.
function qualityFlags(call) {
  const flags = [];
  const lang = String(call.language || '').toLowerCase();
  if (!call.transcript || !call.transcript.trim()) flags.push('empty-transcript');
  if (call.status && !/complete/i.test(call.status)) flags.push(`status:${call.status}`);
  if (lang && lang !== 'en-us') flags.push(`language:${call.language}`);
  if (call.agent_id === 'unknown' || !call.agent_id) flags.push('missing-agent-id');
  return flags;
}

function reasonsFor(call, thresholds) {
  const reasons = [];
  const s = call.enrichment?.sentiment;
  if (s?.escalation) reasons.push({ code: 'escalation', label: 'Escalation signalled', weight: 5 });
  if (s?.label === 'frustrated') {
    const intensity = Math.max(0, -(Number(s.score) || 0));
    reasons.push({ code: 'frustrated', label: 'Frustrated caller', weight: 2 + intensity * 3 });
  }
  const text = call.transcript || '';
  const unresolvedHit = UNRESOLVED_PATTERNS.find((re) => re.test(text));
  if (unresolvedHit) reasons.push({ code: 'unresolved', label: 'Possible repeat / unresolved contact', weight: 3 });
  if ((call.transcript_chars || 0) > thresholds.longChars) {
    reasons.push({ code: 'long-call', label: 'Long handle time (outlier length)', weight: 1.5 });
  }
  if (call.agent_id === 'unknown' || !call.agent_id) {
    reasons.push({ code: 'accountability', label: 'No agent ID — cannot attribute', weight: 1.5 });
  }
  const qf = qualityFlags(call).filter((f) => f !== 'missing-agent-id');
  if (qf.length) reasons.push({ code: 'data-quality', label: `Data-quality flag (${qf.join(', ')})`, weight: 1 });
  return reasons;
}

// p90 transcript length is the "long call" threshold.
function percentile(sortedAsc, q) {
  if (!sortedAsc.length) return 0;
  return sortedAsc[Math.floor((sortedAsc.length - 1) * q)] || 0;
}

function buildReviewQueue(calls, opts = {}) {
  const limit = opts.limit || 100;
  const lengths = calls.map((c) => c.transcript_chars || 0).sort((a, b) => a - b);
  const thresholds = { longChars: percentile(lengths, 0.9) };

  const scored = [];
  const reasonCounts = {};
  for (const c of calls) {
    const reasons = reasonsFor(c, thresholds);
    if (!reasons.length) continue;
    const score = reasons.reduce((acc, r) => acc + r.weight, 0);
    for (const r of reasons) reasonCounts[r.code] = (reasonCounts[r.code] || 0) + 1;
    scored.push({ call: c, reasons, score });
  }
  scored.sort((a, b) => b.score - a.score);

  const items = scored.slice(0, limit).map(({ call, reasons, score }) => ({
    id: call.id,
    received_at: call.received_at,
    agent_id: call.agent_id,
    review_score: Number(score.toFixed(1)),
    reasons: reasons.map((r) => ({ code: r.code, label: r.label })),
    sentiment: call.enrichment?.sentiment?.label || null,
    category: call.enrichment?.category?.id || null,
    transcript_chars: call.transcript_chars,
    // Evidence excerpt is redacted before it leaves the server.
    excerpt: redact(String(call.transcript || '').slice(0, 320)).text,
  }));

  return {
    total_flagged: scored.length,
    reviewed_population: calls.length,
    coverage_note: 'Every call is scored; the queue surfaces the highest-priority exceptions first.',
    reason_counts: reasonCounts,
    thresholds,
    items,
  };
}

module.exports = { buildReviewQueue, qualityFlags };
