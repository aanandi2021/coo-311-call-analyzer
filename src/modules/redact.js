// PII redaction for 311 transcripts.
// Heuristic, regex-based masking applied before transcripts are shown or sent
// to any downstream analysis. This is a prototype safeguard, not a certified
// de-identification pipeline — the workshop flagged PII as a live concern.

// Order matters: longer / more specific patterns first so they win.
const RULES = [
  { type: 'EMAIL', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  // Canadian postal code (A1A 1A1 / A1A1A1)
  { type: 'POSTAL', re: /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/gi },
  // SIN-like 9-digit (000 000 000 / 000-000-000 / 000000000)
  { type: 'SIN', re: /\b\d{3}[ -]?\d{3}[ -]?\d{3}\b/g },
  // North American phone numbers, incl. 613/343 Ottawa area codes.
  { type: 'PHONE', re: /(\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g },
  // Street address: number + name + street type.
  { type: 'ADDRESS', re: /\b\d{1,6}\s+([A-Z][a-zA-Z]+\.?\s){1,3}(Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Boulevard|Blvd|Crescent|Cres|Court|Crt|Ct|Lane|Ln|Way|Place|Pl|Terrace|Terr|Circle|Cir)\b\.?/g },
];

const MASK = {
  EMAIL: '[email]',
  POSTAL: '[postal-code]',
  SIN: '[id-number]',
  PHONE: '[phone]',
  ADDRESS: '[address]',
};

// Returns { text, counts, total }. `counts` is per-type.
function redact(input) {
  let text = String(input || '');
  const counts = { EMAIL: 0, POSTAL: 0, SIN: 0, PHONE: 0, ADDRESS: 0 };
  for (const { type, re } of RULES) {
    text = text.replace(re, (m) => {
      counts[type]++;
      return MASK[type];
    });
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { text, counts, total };
}

// Convenience: masked string only.
function redactText(input) {
  return redact(input).text;
}

// Aggregate PII hit counts across a set of calls (for the Data Quality view).
function redactionSummary(calls) {
  const counts = { EMAIL: 0, POSTAL: 0, SIN: 0, PHONE: 0, ADDRESS: 0 };
  let callsWithPII = 0;
  for (const c of calls) {
    const r = redact(c.transcript);
    if (r.total > 0) callsWithPII++;
    for (const k of Object.keys(counts)) counts[k] += r.counts[k];
  }
  return {
    counts,
    total_hits: Object.values(counts).reduce((a, b) => a + b, 0),
    calls_with_pii: callsWithPII,
  };
}

module.exports = { redact, redactText, redactionSummary };
