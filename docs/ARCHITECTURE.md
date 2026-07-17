# Architecture

The app is one Node/Express process that loads a transcript export into memory,
enriches every call, and exposes both a UI and a REST API on port `5240`.

```
XLSX export ──► loader.js ──► in-memory calls[]
                                   │
              enrich (categorize + sentiment + redact + review scoring)
                                   │
                        ┌──────────┴───────────┐
                     REST API (serve.js)     Static UI (workbench)
                        │                        │
        LLM tools / scripts / curl        browser (tabs render API JSON)
```

## Why API-first for insights

There are two ways to get "insights" from this data:

1. **Open-ended chat** (the `Ask` tab). Convenient, but it can only ground on a
   small sample of calls passed into the prompt — it does not see all 39k, and
   sending raw transcripts risks leaking PII.

2. **Structured API as tools** (recommended). The same endpoints the UI uses
   return grounded aggregates computed over the *full* population:
   `/api/review`, `/api/data-quality`, `/api/trends/daily`, `/api/agents`,
   `/api/stats`. An LLM (or any script) calls these as tools and reasons over the
   results. Transcripts are redacted server-side; only aggregates and redacted
   excerpts leave the process.

The practical takeaway: treat the localhost API as the product surface. The UI is
one client of it; an LLM agent is another. This is the direction to formalize
(e.g. as an MCP / function-calling tool set) for production.

## Modules

| Module | Responsibility |
| --- | --- |
| `src/loader.js` | XLSX → normalized calls; flexible header aliases; MIP-encryption detection; multi-day `received_date` |
| `src/modules/categorize.js` | Keyword category rules |
| `src/modules/sentiment.js` | Lexicon sentiment (−1..+1), label, escalation flag |
| `src/modules/trends.js` | Hourly + daily buckets, hour/day anomalies (μ+2σ) |
| `src/modules/agents.js` | Per-agent rollup, team baselines, review packets |
| `src/modules/review.js` | Exception-led review scoring (weights per signal) |
| `src/modules/redact.js` | Regex PII masking + redaction summary |
| `workbench/serve.js` | Express server, all routes, optional LLM enrichment |

## Enrichment modes

- **Heuristic** (default): deterministic keyword/lexicon tagging. No token needed.
- **LLM** (optional): `POST /api/analyze/llm/start` and Theme Analyze upgrade tags
  using GitHub Models (`GITHUB_TOKEN` or `gh auth token`). Everything degrades
  gracefully to heuristic if no token is present.

## Data flow guarantees

- No persistence: restart = reload from source; nothing is written back.
- Redaction happens before excerpts/transcripts leave the server for the UI/API.
- The `Show raw` toggle in the call modal fetches the raw transcript only on
  explicit user action.
