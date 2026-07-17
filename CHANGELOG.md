# Changelog

## 0.2.0 — Workshop 2 update

Driven by the Workshop 2 notes and the new 28-day transcript export
(2026-06-14 → 2026-07-11, ~39,361 calls, 72 agents). Previous builds used a
single-day export (~1,686 calls).

### Added (new)

- **Review Queue** (`/api/review`, Review Queue tab) — scores 100% of calls for
  review priority and surfaces the highest-priority exceptions first, with
  explicit reasons (escalation, frustrated, repeat/unresolved, long call, missing
  agent ID, data quality) and PII-redacted evidence.
- **Data Quality** view (`/api/data-quality`, Data Quality tab) — empty
  transcripts, missing agent IDs, non-English language, unparseable timestamps,
  duplicate IDs, plus a PII summary and language/status breakdowns.
- **PII redaction** (`src/modules/redact.js`) — email, phone, postal code,
  ID-number, and address masking applied before display; call modal shows
  redacted text with a Show-raw toggle.
- **Multi-day trends** (`/api/trends/daily`, Trends tab) — day-over-day volume
  and day-level anomaly detection across the loaded range.
- **Team baselines** in the Agents rollup — each agent read relative to cohort
  medians (frustrated rate, escalation rate, avg length).

### Changed

- Loader now defaults to the 28-day export and adds `received_date` for
  multi-day bucketing; clean copy staged outside OneDrive to avoid MIP re-labeling.
- Trends tab reworked from single-day (March 18) to the multi-day range.
- API excerpts and agent review packets now return redacted text.

### Docs

- Added `README.md` (UI walkthrough, BYO-data ingest, API reference),
  `docs/HANDOFF.md`, `docs/ARCHITECTURE.md`, `docs/DATA-AND-PRIVACY.md`.

## 0.1.0 — initial prototype

Single-day export; categorize, sentiment, themes, hourly trends, anomalies,
agent rollups, Ask.
