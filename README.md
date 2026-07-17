# CoO 311 Call Analyzer

A local, single-process prototype that reads a batch export of City of Ottawa 311
call transcripts and turns it into reviewable insight: category and sentiment
tagging, an exception-led **review queue**, per-agent rollups with team baselines,
multi-day trends, a **data-quality** view, PII redaction, and an optional
natural-language "Ask" panel.

Everything runs in memory on your machine. No database, no cloud storage, no
transcripts leave the host. A GitHub token is only needed for the optional LLM
features (Ask, LLM Analyze).

> **Prototype, not production.** This is a workshop deliverable for exploring the
> workflow. See [`docs/HANDOFF.md`](docs/HANDOFF.md) for what would change on the
> path to production.

---

## Quick start

```bash
npm install
npm start
# → http://localhost:5240
```

On startup the server loads the newest transcript export it can find, tags every
call with heuristic (keyword/lexicon) category + sentiment, and serves the
workbench UI. With the 28-day export loaded you should see ~39k calls across
72 agents.

Optional LLM features (Ask panel, "LLM Analyze"):

```bash
cp .env.example .env      # then set GITHUB_TOKEN=...
# or just run `gh auth login` — the server will use `gh auth token`
```

---

## Bring your own data (ingest)

The repository ships **without** real call logs. Point the app at your own export:

**Option A — environment variable (recommended)**

```powershell
$env:COO311_SOURCE_XLSX = "C:\path\to\Transcripts.xlsx"
npm start
```

**Option B — drop-in file**

Place the workbook at `call-analyzer/data/Transcripts_2026-07-11_1104.xlsx`
(or any name in the candidate list in `src/loader.js`).

If no XLSX is found, the app falls back to the bundled **synthetic** dataset
(`data/sample-311-calls.json`) so the UI still runs.

### Required columns

The loader maps headers flexibly (case/spacing-insensitive aliases), but expects:

| Column | Purpose |
| --- | --- |
| `ContactId` | Unique call ID |
| `CreatedDateTime` | Timestamp (drives hourly + daily trends) |
| `TranscriptText` | The transcript body |
| `TranscriptStatus` | Completeness / error state |
| `TranscriptLanguage` | e.g. `en-US` (flags non-English for QA) |
| `OriginalHandlingAgentID` | Agent attribution |
| `OriginalHandlingAgentName` | Optional |

### ⚠️ Sensitivity-label / OneDrive caveat

Node's XLSX reader **cannot open MIP/sensitivity-label-encrypted** workbooks
(these start with the OLE2 magic bytes `D0 CF 11 E0` instead of a `PK` zip).
Files placed inside a synced OneDrive folder may be **re-labeled automatically**.
Stage the clean file **outside** OneDrive (e.g. `C:\311-analyzer-data\`) or, in
Excel, `File → Info → Sensitivity → No label → Save As`.

---

## UI walkthrough (screen by screen)

Open `http://localhost:5240`. The top bar shows total calls, agent count, date
range, LLM status, and the active dataset. Tabs marked `new` / `multi-day` are
the Workshop 2 additions.

1. **Overview** — Snapshot cards (total calls, distinct agents, frustrated /
   positive / escalation counts, transcript length). Header-parsing diagnostics
   confirm the file mapped cleanly, and an hourly-volume bar chart is colored by
   average sentiment. Button: **LLM Analyze** (optional) upgrades heuristic tags
   to model-based ones.

2. **Review Queue** `new` — The headline feature. Every call is scored for
   review priority; the highest-priority exceptions are listed first instead of
   a ~1% random sample. Each row shows the score, why it was flagged
   (escalation, frustrated, repeat/unresolved, long call, missing agent ID, data
   quality) and a **PII-redacted** evidence excerpt. Click a row to open the
   full (redacted) transcript.

3. **Calls** — Paginated, filterable list (search, category, sentiment,
   escalation-only, agent). Excerpts are PII-redacted. Click any call for the
   detail modal.

4. **Categories** — Distribution across the governed category set with counts.

5. **Themes** — Seeded theme clusters (roads/winter, water/sewer, waste,
   by-law, parks, transit, service experience). "Theme Analyze" (optional, LLM)
   re-clusters from the transcripts.

6. **Sentiment** — Frustrated / neutral / positive / escalation breakdown for
   the whole population.

7. **Trends** `multi-day` — Day-over-day call volume across the loaded range,
   colored by daily average sentiment, with μ+2σ day-level anomaly flagging,
   plus an hour-of-day-by-category matrix.

8. **Anomalies** — Hours whose volume exceeds μ+2σ overall and per category.

9. **Agents** — Per-agent rollup (calls, sentiment mix, frustrated %,
   escalations, avg length), sortable, with a **team baseline** so each agent
   reads relative to the cohort rather than on raw counts. Click an agent for a
   review packet (concern + exemplar calls).

10. **Data Quality** `new` — Completeness checks surfaced in the workshop: empty
    transcripts, missing agent IDs, non-English language, unparseable timestamps,
    duplicate IDs — plus a **PII summary** (how many calls / items were masked)
    and language / status breakdowns.

11. **Ask** — Natural-language questions over the dataset (requires a token).
    Note: this panel grounds on aggregate stats + a small call sample. For
    grounded, full-population insight, prefer the **API** (below) as tools an LLM
    calls directly.

### Call detail modal

Shows tags (category, theme, sentiment, escalation), matched keywords/signals,
and the transcript **PII-redacted by default** with a **Show raw** toggle.

---

## Insights API (localhost)

The same endpoints that power the UI are a structured, grounded insights layer
that any LLM or script can call as tools — no raw transcript dumping, PII stays
server-side. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

| Endpoint | Returns |
| --- | --- |
| `GET /api/health` | dataset, call count, LLM status |
| `GET /api/stats` | totals, date range (with day count), hourly volume/sentiment, categories, sentiment, header diagnostics |
| `GET /api/review?limit=N` | ranked review queue with reasons + redacted evidence |
| `GET /api/data-quality` | completeness checks, PII summary, language/status counts |
| `GET /api/trends` | hourly volume/sentiment, by-category matrices |
| `GET /api/trends/daily` | daily volume + day-level anomalies |
| `GET /api/agents` | per-agent rollup + team baseline |
| `GET /api/agents/:id/review` | per-agent review packet (redacted) |
| `GET /api/calls` | paginated, filterable calls (redacted excerpts) |
| `GET /api/call/:id` | single call, raw + redacted transcript + PII counts |
| `POST /api/chat` | LLM Q&A (requires token) |

Example:

```bash
curl "http://localhost:5240/api/review?limit=5"
curl "http://localhost:5240/api/data-quality"
```

---

## Privacy

Transcripts are PII-redacted (email, phone, postal code, ID-number, street
address) **before** they are shown in the UI or returned in excerpts. This is a
prototype safeguard, not a certified de-identification pipeline. Details:
[`docs/DATA-AND-PRIVACY.md`](docs/DATA-AND-PRIVACY.md).

## Project layout

```
call-analyzer/
├── src/
│   ├── loader.js              # XLSX → in-memory calls (flexible headers, MIP detection)
│   └── modules/
│       ├── categorize.js      # keyword category rules
│       ├── sentiment.js       # lexicon sentiment + escalation
│       ├── trends.js          # hourly + daily buckets, anomalies
│       ├── agents.js          # rollups + baselines + review packets
│       ├── review.js          # (new) exception-led review queue
│       └── redact.js          # (new) PII redaction
├── workbench/
│   ├── serve.js               # Express server (port 5240) + API
│   ├── index.html, workbench.js, style.css
└── data/                      # synthetic sample only (real logs are gitignored)
```

See [`CHANGELOG.md`](CHANGELOG.md) for what changed in this version.
