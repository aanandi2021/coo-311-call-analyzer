# Client Handoff — CoO 311 Call Analyzer

Prepared: 2026-07-17 · Prototype following Workshop 2

This document orients the client team to what was built, how it maps to the
workshop input, what is prototype vs. production, and the recommended next steps.

---

## 1. What this is

A local prototype that ingests a batch export of 311 call transcripts and makes
the whole population reviewable — not just a small manual sample. It runs on one
machine, in memory, with no data leaving the host. It is an exploration tool for
the workflow, not a deployed system.

Current dataset for the demo: a 28-day export (2026-06-14 → 2026-07-11),
~39,361 calls across 72 agents. Real call logs are **not** included in this
repository — see the README "Bring your own data" section.

## 2. Workshop input → features

| Workshop point | Feature in this build |
| --- | --- |
| QA reviews only ~2 calls/agent/month (~1% sample) | **Review Queue** scores 100% of calls and surfaces the highest-priority exceptions first |
| Consistency "lives in a reviewer's head" | Explicit, inspectable flag reasons + **team baselines** per agent |
| PII concerns in transcripts | **PII redaction** before any display or excerpt; Data Quality PII summary |
| Taxonomy too broad / inconsistent | Governed category set + seeded themes (LLM re-cluster optional) |
| French / bilingual transcription unreliable | **Data Quality** flags non-`en-US` language |
| "Measuring A when hoping for B" | Metrics kept transparent and drill-downable rather than a single score |
| One-day snapshot wasn't enough | **Multi-day trends** (day-over-day volume + anomalies) now that the export spans 28 days |
| Weekly CSV/SFTP export reality | Batch-file ingest with flexible header mapping |

## 3. What is prototype vs. production

| Area | Prototype (today) | Production direction |
| --- | --- | --- |
| Storage | In-memory, per-run | Durable store; incremental weekly loads |
| Tagging | Heuristic keyword/lexicon (LLM optional) | Governed model + human-in-the-loop review |
| PII | Regex redaction (email/phone/postal/ID/address) | Certified de-identification + audit |
| Auth | None (localhost) | SSO, role-based access (QA vs. specialist) |
| Insights | Local REST API + optional Ask | API-first "tools" an approved LLM calls |
| Data quality | Read-only surfacing | Feedback loop into intake correction |

## 4. Architecture in one line

The localhost REST API is the product surface: structured, grounded endpoints
(`/api/review`, `/api/data-quality`, `/api/trends/daily`, `/api/agents`, …) that
the UI renders and that any LLM can call as tools — so insight is grounded on the
full population and PII stays server-side. See `docs/ARCHITECTURE.md`.

## 5. Recommended next steps

1. Confirm the weekly export schema and a non-labeled delivery path (the MIP /
   OneDrive caveat in the README blocked the first load).
2. Validate the Review Queue reason weights with a specialist on a known set of
   calls; tune thresholds.
3. Decide the governed taxonomy and lock category definitions.
4. Scope a durable store + incremental ingest for week-over-week trends.
5. Security review of transcript handling before any shared deployment.

## 6. Risks / open questions

- Transcription quality for French/bilingual calls limits analysis reliability.
- Agent attribution gaps (missing IDs) reduce coaching coverage — see Data Quality.
- Heuristic tags are a starting point; do not treat scores as authoritative
  without human review.
