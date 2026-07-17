// Trends + anomaly detection over enriched calls.
// The dataset is now a multi-day export (28 days: 2026-06-14 → 2026-07-11), so
// both hour-of-day and day-over-day are meaningful trend axes. Hour functions
// remain for intraday patterns; day functions handle the multi-day range.

function bucketByHour(calls) {
  const buckets = Array.from({ length: 24 }, () => 0);
  for (const c of calls) {
    if (c.received_hour != null) buckets[c.received_hour]++;
  }
  return buckets;
}

function bucketByCategoryAndHour(calls) {
  const map = {}; // catId → 24-array
  for (const c of calls) {
    const cat = c.enrichment?.category?.id || 'unclassified';
    if (!map[cat]) map[cat] = Array.from({ length: 24 }, () => 0);
    if (c.received_hour != null) map[cat][c.received_hour]++;
  }
  return map;
}

function sentimentByHour(calls) {
  const sums = Array.from({ length: 24 }, () => 0);
  const counts = Array.from({ length: 24 }, () => 0);
  for (const c of calls) {
    if (c.received_hour == null) continue;
    const score = Number(c.enrichment?.sentiment?.score);
    if (!Number.isFinite(score)) continue;
    sums[c.received_hour] += score;
    counts[c.received_hour]++;
  }
  return sums.map((sum, h) => counts[h] ? Number((sum / counts[h]).toFixed(3)) : null);
}

function sentimentByCategoryAndHour(calls) {
  const sums = {};   // catId -> 24 array
  const counts = {}; // catId -> 24 array
  for (const c of calls) {
    if (c.received_hour == null) continue;
    const cat = c.enrichment?.category?.id || 'unclassified';
    if (!sums[cat]) {
      sums[cat] = Array.from({ length: 24 }, () => 0);
      counts[cat] = Array.from({ length: 24 }, () => 0);
    }
    const score = Number(c.enrichment?.sentiment?.score);
    if (!Number.isFinite(score)) continue;
    sums[cat][c.received_hour] += score;
    counts[cat][c.received_hour]++;
  }
  const out = {};
  for (const cat of Object.keys(sums)) {
    out[cat] = sums[cat].map((sum, h) => counts[cat][h] ? Number((sum / counts[cat][h]).toFixed(3)) : null);
  }
  return out;
}

function categoryTotals(calls) {
  const totals = {};
  for (const c of calls) {
    const cat = c.enrichment?.category?.id || 'unclassified';
    totals[cat] = (totals[cat] || 0) + 1;
  }
  return totals;
}

function sentimentBreakdown(calls) {
  const out = { frustrated: 0, neutral: 0, positive: 0, unclassified: 0, escalation: 0 };
  for (const c of calls) {
    const s = c.enrichment?.sentiment;
    if (!s) out.unclassified++;
    else {
      out[s.label] = (out[s.label] || 0) + 1;
      if (s.escalation) out.escalation++;
    }
  }
  return out;
}

// Anomaly detection: hours with call volume > μ + 2σ
function anomalousHours(calls) {
  const buckets = bucketByHour(calls);
  const hourlySentiment = sentimentByHour(calls);
  const mean = buckets.reduce((a,b)=>a+b,0) / buckets.length;
  const variance = buckets.reduce((s,v)=>s + (v-mean)**2, 0) / buckets.length;
  const std = Math.sqrt(variance);
  const threshold = mean + 2 * std;
  const flagged = [];
  for (let h = 0; h < 24; h++) {
    if (buckets[h] > threshold) {
      flagged.push({ hour: h, count: buckets[h], baseline_mean: Math.round(mean*10)/10, threshold: Math.round(threshold*10)/10 });
    }
  }
  return {
    hours: buckets,
    hourly_sentiment: hourlySentiment,
    mean: Math.round(mean*10)/10,
    std: Math.round(std*10)/10,
    threshold: Math.round(threshold*10)/10,
    flagged,
  };
}

// Per-category hourly anomalies (within-category baseline).
function anomalousCategoryHours(calls) {
  const matrix = bucketByCategoryAndHour(calls);
  const out = [];
  for (const [cat, buckets] of Object.entries(matrix)) {
    const mean = buckets.reduce((a,b)=>a+b,0) / buckets.length;
    const variance = buckets.reduce((s,v)=>s + (v-mean)**2, 0) / buckets.length;
    const std = Math.sqrt(variance);
    const threshold = mean + 2 * std;
    if (mean < 0.5) continue; // skip near-empty categories
    for (let h = 0; h < 24; h++) {
      if (buckets[h] > threshold && buckets[h] >= 3) {
        out.push({ category: cat, hour: h, count: buckets[h], baseline_mean: Math.round(mean*10)/10 });
      }
    }
  }
  return out.sort((a,b) => b.count - a.count);
}

// ── Multi-day support (28-day export from Workshop 2 onward) ──────────────

function distinctDates(calls) {
  const set = new Set();
  for (const c of calls) if (c.received_date) set.add(c.received_date);
  return [...set].sort();
}

// Daily volume + average sentiment, one row per calendar date.
function bucketByDay(calls) {
  const vol = {};
  const sentSum = {};
  const sentCount = {};
  for (const c of calls) {
    const d = c.received_date;
    if (!d) continue;
    vol[d] = (vol[d] || 0) + 1;
    const score = Number(c.enrichment?.sentiment?.score);
    if (Number.isFinite(score)) {
      sentSum[d] = (sentSum[d] || 0) + score;
      sentCount[d] = (sentCount[d] || 0) + 1;
    }
  }
  return distinctDates(calls).map((date) => ({
    date,
    count: vol[date] || 0,
    avg_sentiment: sentCount[date] ? Number((sentSum[date] / sentCount[date]).toFixed(3)) : null,
  }));
}

// Days whose volume exceeds μ + 2σ across the loaded range.
function anomalousDays(calls) {
  const days = bucketByDay(calls);
  const counts = days.map((d) => d.count);
  const mean = counts.reduce((a, b) => a + b, 0) / (counts.length || 1);
  const variance = counts.reduce((s, v) => s + (v - mean) ** 2, 0) / (counts.length || 1);
  const std = Math.sqrt(variance);
  const threshold = mean + 2 * std;
  const flagged = days.filter((d) => d.count > threshold).map((d) => ({
    date: d.date,
    count: d.count,
    baseline_mean: Math.round(mean * 10) / 10,
    threshold: Math.round(threshold * 10) / 10,
  }));
  return {
    days,
    day_count: days.length,
    mean: Math.round(mean * 10) / 10,
    std: Math.round(std * 10) / 10,
    threshold: Math.round(threshold * 10) / 10,
    flagged,
  };
}

module.exports = {
  bucketByHour,
  bucketByCategoryAndHour,
  sentimentByHour,
  sentimentByCategoryAndHour,
  categoryTotals,
  sentimentBreakdown,
  anomalousHours,
  anomalousCategoryHours,
  distinctDates,
  bucketByDay,
  anomalousDays,
};
