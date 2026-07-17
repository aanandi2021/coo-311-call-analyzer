// CoO 311 — XLSX loader + in-memory call store.
// Source columns: ContactId, CreatedDateTime, TranscriptText, TranscriptStatus,
//                 TranscriptLanguage, OriginalHandlingAgentID, OriginalHandlingAgentName

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const HEADER_ALIASES = {
  ContactId: ['contactid', 'contact_id', 'contact id', 'id'],
  CreatedDateTime: ['createddatetime', 'created_datetime', 'created date time', 'created', 'createddate'],
  TranscriptText: ['transcripttext', 'transcript_text', 'transcript text', 'transcript', 'text'],
  TranscriptStatus: ['transcriptstatus', 'transcript_status', 'transcript status', 'status'],
  TranscriptLanguage: ['transcriptlanguage', 'transcript_language', 'transcript language', 'language', 'lang'],
  OriginalHandlingAgentID: ['originalhandlingagentid', 'original_handling_agent_id', 'original handling agent id', 'agentid', 'agent id', 'agent'],
  OriginalHandlingAgentName: ['originalhandlingagentname', 'original_handling_agent_name', 'original handling agent name', 'agentname', 'agent name'],
};

// Excel serial date → JS Date (UTC). Excel epoch is 1899-12-30 (Lotus 1900 bug aware).
function excelSerialToDate(serial) {
  if (typeof serial !== 'number') return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86400000));
}

function parseCreatedDateTime(raw) {
  if (raw == null || raw === '') return null;
  if (raw instanceof Date && !isNaN(raw.getTime())) return raw;
  if (typeof raw === 'number') return excelSerialToDate(raw);

  const s = String(raw).trim();
  if (!s) return null;

  // Common export shape in this dataset: "YYYY-MM-DD HH:mm:ss"
  // Treat as UTC to avoid local timezone shifts in hourly analytics.
  const isoish = s.includes('T') ? s : s.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(isoish) ? isoish : `${isoish}Z`;
  const dt = new Date(withZone);
  if (!isNaN(dt.getTime())) return dt;

  const fallback = new Date(s);
  if (!isNaN(fallback.getTime())) return fallback;
  return null;
}

function normalizeCall(row, idx, parseStats = null) {
  const dt = parseCreatedDateTime(row.CreatedDateTime);
  if (!dt && parseStats) parseStats.datetime_parse_fail_count++;
  const agentRaw = String(row.OriginalHandlingAgentID || '').trim();
  const transcript = String(row.TranscriptText || '');
  if (!transcript.trim() && parseStats) parseStats.empty_transcript_count++;
  if (!agentRaw && parseStats) parseStats.unknown_agent_count++;
  if (String(row.OriginalHandlingAgentName || '').trim() && parseStats) parseStats.named_agent_count++;
  return {
    id: String(row.ContactId || `row-${idx}`),
    received_at: dt ? dt.toISOString() : null,
    received_hour: dt ? dt.getUTCHours() : null,
    received_date: dt ? dt.toISOString().slice(0, 10) : null,
    transcript,
    transcript_chars: transcript.length,
    status: String(row.TranscriptStatus || ''),
    language: String(row.TranscriptLanguage || ''),
    agent_id: agentRaw || 'unknown',
    agent_name: String(row.OriginalHandlingAgentName || '').trim() || null,
    // enrichment slots — filled by analysis modules
    enrichment: {
      category: null,        // { id, name, confidence }
      sentiment: null,       // { label, score, intensity }
      topics: [],            // [string]
      resolution: null,      // { status, confidence }
    }
  };
}

function canonicalHeaderKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildHeaderMap(headerRow) {
  const normalized = (headerRow || []).map(canonicalHeaderKey);
  const map = {};
  const missing = [];
  for (const [target, aliases] of Object.entries(HEADER_ALIASES)) {
    let foundAt = -1;
    for (const alias of aliases) {
      foundAt = normalized.indexOf(alias);
      if (foundAt >= 0) break;
    }
    if (foundAt >= 0) map[target] = foundAt;
    else missing.push(target);
  }
  return {
    map,
    missing,
    normalized,
    required_ok: missing.length === 0,
  };
}

function rowsFromSheetWithHeaderMapping(sheet) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const headerRow = matrix[0] || [];
  const rows = matrix.slice(1);
  const headerInfo = buildHeaderMap(headerRow);
  const objects = rows.map((r) => {
    const o = {};
    for (const key of Object.keys(HEADER_ALIASES)) {
      const idx = headerInfo.map[key];
      o[key] = idx == null ? '' : r[idx];
    }
    return o;
  });
  return {
    rows: objects,
    header_row: headerRow,
    header_info: headerInfo,
  };
}

function loadFromXlsx(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Source XLSX not found: ${filePath}`);
  }
  // Detect MIP / DRM-encrypted XLSX (CFBF wrapper with EncryptedPackage stream).
  // These can't be opened by xlsx; the user must Save As without the label.
  const head = fs.readFileSync(filePath, { length: 8 });
  const buf4 = Buffer.from(head).slice(0, 4);
  if (buf4[0] === 0xD0 && buf4[1] === 0xCF && buf4[2] === 0x11 && buf4[3] === 0xE0) {
    // OLE2/CFBF — likely MIP-protected. Try once anyway, then surface a clear error.
    try {
      const wb = XLSX.readFile(filePath);
      const sheetName = wb.SheetNames[0];
      const parsed = rowsFromSheetWithHeaderMapping(wb.Sheets[sheetName]);
      const parseStats = {
        datetime_parse_fail_count: 0,
        empty_transcript_count: 0,
        unknown_agent_count: 0,
        named_agent_count: 0,
      };
      const calls = parsed.rows.map((row, i) => normalizeCall(row, i, parseStats));
      return {
        calls,
        meta: {
          sheet_name: sheetName,
          raw_headers: parsed.header_row,
          header_map: parsed.header_info.map,
          missing_headers: parsed.header_info.missing,
          required_headers_ok: parsed.header_info.required_ok,
          parse_stats: parseStats,
        },
      };
    } catch (e) {
      const err = new Error(
        `XLSX appears to be Microsoft Information Protection (sensitivity label) encrypted.\n` +
        `  → Open in Excel, click File → Info → Sensitivity → "No label", Save As → keep .xlsx.\n` +
        `  → Or export to CSV from Excel and we'll add CSV support.\n` +
        `Underlying error: ${e.message}`
      );
      err.code = 'MIP_ENCRYPTED';
      throw err;
    }
  }
  const wb = XLSX.readFile(filePath);
  const sheetName = wb.SheetNames[0];
  const parsed = rowsFromSheetWithHeaderMapping(wb.Sheets[sheetName]);
  const parseStats = {
    datetime_parse_fail_count: 0,
    empty_transcript_count: 0,
    unknown_agent_count: 0,
    named_agent_count: 0,
  };
  const calls = parsed.rows.map((row, i) => normalizeCall(row, i, parseStats));
  return {
    calls,
    meta: {
      sheet_name: sheetName,
      raw_headers: parsed.header_row,
      header_map: parsed.header_info.map,
      missing_headers: parsed.header_info.missing,
      required_headers_ok: parsed.header_info.required_ok,
      parse_stats: parseStats,
    },
  };
}

// Synthetic-fallback loader for the JSON file generated by src/generate-synthetic.js.
// Maps the synthetic call schema → the same Call shape as XLSX rows.
function loadFromSyntheticJson(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const calls = raw.map((r, i) => {
    const dt = new Date(r.received_at);
    return {
      id: r.id || `syn-${i}`,
      received_at: r.received_at,
      received_hour: isNaN(dt) ? null : dt.getUTCHours(),
      received_date: isNaN(dt) ? null : dt.toISOString().slice(0, 10),
      transcript: r.text || '',
      transcript_chars: (r.text || '').length,
      status: 'Completed',
      language: 'en-US',
      agent_id: r.agent_id || 'synthetic',
      agent_name: null,
      enrichment: { category: null, sentiment: null, topics: [], resolution: null }
    };
  });
  return {
    calls,
    meta: {
      sheet_name: 'synthetic',
      raw_headers: ['id', 'received_at', 'text', 'ward', 'channel'],
      header_map: {},
      missing_headers: Object.keys(HEADER_ALIASES),
      required_headers_ok: false,
      parse_stats: {
        datetime_parse_fail_count: 0,
        empty_transcript_count: calls.filter(c => !c.transcript.trim()).length,
        unknown_agent_count: calls.filter(c => c.agent_id === 'unknown').length,
        named_agent_count: 0,
      },
    },
  };
}

function loadDefault() {
  const envCandidate = process.env.COO311_SOURCE_XLSX
    ? path.resolve(__dirname, '..', process.env.COO311_SOURCE_XLSX)
    : null;
  const xlsxCandidates = [
    envCandidate,
    // Clean copy staged outside OneDrive (OneDrive re-applies MIP labels to synced files).
    'C:\\311-analyzer-data\\Transcripts_2026-07-11_1104.xlsx',
    // Updated 28-day export (2026-06-14 → 2026-07-11), used from Workshop 2 onward.
    path.resolve(__dirname, '..', 'data', 'Transcripts_2026-07-11_1104.xlsx'),
    path.resolve(__dirname, '..', '..', 'workshop-deck', 'Transcripts_2026-07-11_1104.xlsx'),
    path.resolve(__dirname, '..', '..', 'Transcripts_2026-07-11_1104.xlsx'),
    // Legacy single-day exports (March 18 2026).
    path.resolve(__dirname, '..', '..', '311 Transcripts March 18 2026 EXT.xlsx'),
    path.resolve(__dirname, '..', 'data', '311 Transcripts March 18 2026 EXT.xlsx'),
    path.resolve(__dirname, '..', '..', '311 Transcripts March 18 2026 1.xlsx'),
    path.resolve(__dirname, '..', 'data', '311 Transcripts March 18 2026 1.xlsx'),
  ].filter(Boolean);
  const uniqueCandidates = [...new Set(xlsxCandidates)];
  for (const c of uniqueCandidates) {
    if (!fs.existsSync(c)) continue;
    try {
      const loaded = loadFromXlsx(c);
      return { source: c, calls: loaded.calls, kind: 'xlsx', meta: loaded.meta };
    } catch (e) {
      console.warn('  ⚠ Could not load', path.basename(c) + ':', e.message.split('\n')[0]);
      if (e.code === 'MIP_ENCRYPTED') {
        console.warn('     → Falling back to synthetic dataset until file is unprotected.');
      }
    }
  }
  // Fallback: synthetic JSON
  const syn = path.resolve(__dirname, '..', 'data', 'sample-311-calls.json');
  if (fs.existsSync(syn)) {
    const loaded = loadFromSyntheticJson(syn);
    return { source: syn, calls: loaded.calls, kind: 'synthetic', meta: loaded.meta };
  }
  throw new Error('No 311 dataset found (neither XLSX nor synthetic JSON).');
}

module.exports = { loadFromXlsx, loadDefault, excelSerialToDate, normalizeCall };

if (require.main === module) {
  const { source, calls } = loadDefault();
  console.log('Loaded', calls.length, 'calls from', source);
  console.log('First call:', JSON.stringify({ ...calls[0], transcript: calls[0].transcript.slice(0, 200) + '…' }, null, 2));
}
