# Data & Privacy

## Handling summary

- **Local only.** Transcripts are read from a local file into memory. Nothing is
  written to disk by the app, and no transcript data is sent to any third party
  except the optional LLM calls you explicitly trigger (Ask / LLM Analyze).
- **No real logs in this repo.** Call-log workbooks are gitignored. The
  repository ships a synthetic sample so the app runs without real data.

## PII redaction

`src/modules/redact.js` masks the following before any transcript text is shown
in the UI or returned in an API excerpt:

| Type | Masked as | Notes |
| --- | --- | --- |
| Email address | `[email]` | |
| Phone number | `[phone]` | NA formats incl. Ottawa 613/343 |
| Canadian postal code | `[postal-code]` | `A1A 1A1` / `A1A1A1` |
| ID-like 9-digit (e.g. SIN) | `[id-number]` | |
| Street address | `[address]` | number + name + street type |

- Calls list excerpts, review-queue evidence, and agent review packets are
  redacted server-side.
- The call detail modal shows the **redacted** transcript by default; a
  **Show raw** control reveals the original on explicit user action only.
- The **Data Quality** tab reports how many calls contained PII and how many
  items were masked, per type.

### Limitations (important)

This is a **prototype safeguard, not certified de-identification**:

- Regex patterns will miss names, informal identifiers, and context-dependent PII.
- No guarantee of completeness or recall.
- Do not treat redacted output as safe for external distribution without a
  proper de-identification and review process.

## Confidential context

The workshop flagged transcripts and QA/committee discussions as confidential and
subject to security review. Before any shared or multi-user deployment:

1. Run a security/privacy review of transcript ingestion and storage.
2. Add authentication and role-based access.
3. Replace prototype redaction with a certified pipeline + audit trail.
