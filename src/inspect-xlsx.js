// Quick schema dump of the source XLSX so we can design the ingest correctly.
const path = require('path');
const XLSX = require('xlsx');

const SRC = path.resolve(__dirname, '..', '..', '311 Transcripts March 18 2026 1.xlsx');
console.log('Reading:', SRC);
const wb = XLSX.readFile(SRC);
console.log('\nSheet names:', wb.SheetNames);

for (const name of wb.SheetNames) {
  const sh = wb.Sheets[name];
  const range = XLSX.utils.decode_range(sh['!ref'] || 'A1');
  const rows = XLSX.utils.sheet_to_json(sh, { defval: '', header: 1 });
  console.log(`\n── Sheet "${name}" — ${rows.length} rows × ${range.e.c + 1} cols ──`);
  if (rows.length > 0) {
    console.log('Header row:', rows[0]);
    console.log('\nFirst 3 data rows:');
    rows.slice(1, 4).forEach((r, i) => {
      console.log(`  [${i+1}]`, r.map(c => String(c).slice(0, 80)));
    });
    console.log('\nLast row:');
    console.log('  ', rows[rows.length - 1].map(c => String(c).slice(0, 80)));
  }
}
