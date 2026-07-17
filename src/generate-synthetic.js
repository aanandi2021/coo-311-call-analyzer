// Generate synthetic 311 calls for the CoO 311 Call Analyzer.
// Outputs data/sample-311-calls.json with ~120 records spanning Jan-May 2026,
// including deliberate spikes so trend/anomaly detection has something to find:
//   - Pothole spike: weeks of Mar 9 + Mar 16 (post-thaw)
//   - By-law: Noise spike: week of May 4 (warm weather + patio season)
//   - Snow spike: week of Feb 9 (storm)

const fs = require('fs');
const path = require('path');

const WARDS = [
  'Rideau-Vanier', 'Capital', 'Somerset', 'Kitchissippi', 'Bay',
  'Orleans East-Cumberland', 'Kanata North', 'Stittsville',
  'Barrhaven East', 'Gloucester-Southgate', 'River', 'Knoxdale-Merivale'
];

// Templates per category — each emits a realistic-sounding call narrative.
// {ward}, {street} are placeholder tokens.
const TEMPLATES = {
  garbage: [
    "Garbage was not picked up today on {street} in {ward}. Bins were out by 6am as usual. This is the second week in a row.",
    "My green bin has been sitting at the curb since Tuesday. Crew skipped our whole block on {street}.",
    "Recycling truck dropped paper all over the road on {street} and didn't come back to clean it.",
    "Need bulky-item pickup arranged for an old couch — when can someone come to {street} in {ward}?",
    "Contamination tag on my blue bin but I don't know what was wrong. Can someone explain the rules?"
  ],
  pothole: [
    "Massive pothole on {street} just east of the intersection. Hit it this morning and dented my rim. Please fix urgently.",
    "There's a sinkhole forming on {street} in {ward}. Getting bigger every day, going to swallow a car soon.",
    "Multiple potholes on the {ward} stretch of {street}. The whole road needs repaving honestly.",
    "Reported a pothole here three weeks ago and nothing has been done. {street} near the park.",
    "Dangerous pothole right at a crosswalk on {street}. Cyclist nearly went over the bars yesterday."
  ],
  snow: [
    "Sidewalk on {street} in {ward} hasn't been cleared since the storm. Seniors can't get to the bus stop.",
    "Plow buried my driveway again with a huge windrow. {street}. This is unacceptable.",
    "No salt put down on {street} hill — completely sheet of ice this morning.",
    "When is the residential plow coming to {ward}? It's been 36 hours since the storm ended.",
    "City plow took out my mailbox on {street}. Need someone to assess damage."
  ],
  streetlight: [
    "Streetlight at {street} and the corner has been out for over a week. Very dark, feels unsafe.",
    "Three streetlights in a row out on {street} in {ward}.",
    "Pedestrian crossing signal at {street} is stuck on red — never changes for walkers.",
    "Traffic signal flashing red at {street} intersection — needs maintenance.",
    "New LED streetlight on {street} is way too bright, shines straight into bedroom window."
  ],
  'bylaw-noise': [
    "Construction crew on {street} started jackhammering at 6:30am. By-law says 7am earliest.",
    "Loud party next door on {street} in {ward}. Bass thumping, can't sleep, it's past 1am.",
    "Dog barking non-stop in backyard on {street} for 3+ hours every day. Owner does nothing.",
    "Outdoor patio at the bar on {street} has live music until 2am — way past noise limits.",
    "Leaf blower at 6am on {street}. Every single morning this week."
  ],
  'bylaw-parking': [
    "Car has been parked on {street} for 4+ days, blocking my driveway access.",
    "Snow route violation — vehicle parked on {street} in {ward}, plow can't get through.",
    "Abandoned vehicle on {street} — flat tires, expired plates, hasn't moved in a month.",
    "People parking on the lawn at the corner of {street}. Damaging the boulevard.",
    "Cars constantly parked too close to the fire hydrant on {street}."
  ],
  'bylaw-animal': [
    "Off-leash dog at the playground on {street} chased my kids. Owner refuses to leash it.",
    "Coyote sighting near the {ward} community pathway. Should be flagged for safety.",
    "Dead raccoon on {street} for days, smell is awful. Needs pickup.",
    "Aggressive dog on {street} lunging at the fence whenever anyone walks by.",
    "Skunk family living under my porch on {street} — who do I call about this?"
  ],
  park: [
    "Playground swings broken at the park on {street}. Chains snapped, dangerous for kids.",
    "Huge tree branch fell across the path in the park near {street} in {ward}.",
    "Park bench at the lookout in {ward} has been smashed for weeks.",
    "Tree on city boulevard at {street} has dead branches hanging over the sidewalk.",
    "Splash pad at the {ward} park isn't working. Water just trickles."
  ],
  water: [
    "Water main break on {street} — water gushing into the street, please respond.",
    "Sewer backup in the basement of property on {street}. Need emergency service.",
    "Water pressure has been very low for two days on {street} in {ward}.",
    "Fire hydrant leaking on {street} — small but constant flow.",
    "Storm drain blocked on {street}, road floods every rain."
  ],
  graffiti: [
    "Graffiti tagging on the bus shelter at {street}. Needs to be cleaned up.",
    "Vandalism on the city sign at {ward} — spray painted over.",
    "Public washroom at the park near {street} has graffiti inside and out.",
    "Underpass on {street} in {ward} has fresh graffiti every week.",
    "Park bench tagged with offensive language on {street}, kids walk by every day."
  ],
  transit: [
    "Bus stop on {street} has no shelter and no schedule posted.",
    "OC Transpo route past {ward} keeps skipping my stop on {street}.",
    "Accessibility ramp at the bus stop on {street} is broken — wheelchair users stuck.",
    "Bus shelter on {street} is full of garbage, hasn't been cleaned in weeks.",
    "Bus stop sign at {street} and the side road has been knocked over since last week."
  ],
  other: [
    "Just trying to find out what time the city hall is open this week.",
    "Question about my property tax bill — who do I talk to?",
    "Need information about the building permit process for a backyard shed in {ward}.",
    "How do I sign up for emergency alerts for the city?",
    "Where can I view minutes from the latest council meeting?"
  ]
};

const STREETS = [
  'Bank St', 'Bronson Ave', 'Wellington St W', 'Carling Ave', 'Baseline Rd',
  'Innes Rd', 'Hunt Club Rd', 'Merivale Rd', 'Riverside Dr', 'Heron Rd',
  'Russell Rd', 'St-Laurent Blvd', 'Walkley Rd', 'Greenbank Rd', 'Cyrville Rd',
  'Iris St', 'Smyth Rd', 'Booth St', 'Preston St', 'Somerset St W'
];

// Sentiment hints — when the LLM analyzes these later, we want some variety baked into language
const TONE_PREFIXES = ['', '', '', '', // mostly neutral
  'I am extremely frustrated. ',
  'This is unacceptable. ',
  'Honestly, just venting at this point — ',
  'Please help, ',
  'Quick note — '
];

// Date helpers
function ymd(d) { return d.toISOString().slice(0,10); }
function addDays(base, n) { const x = new Date(base); x.setDate(x.getDate() + n); return x; }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function fillTpl(tpl, ward, street) {
  return tpl.replace(/\{ward\}/g, ward).replace(/\{street\}/g, street);
}

// Build call distribution by week.
// Baseline ~3-5 calls/category/week, with deliberate spikes.
const START = new Date('2026-01-05');  // Mon
const END   = new Date('2026-05-11');  // Mon (week of May 11)
const WEEKS = [];
for (let d = new Date(START); d <= END; d = addDays(d, 7)) WEEKS.push(new Date(d));

// Per-category baseline call count per week
const BASELINE = {
  garbage: 2, pothole: 2, snow: 1, streetlight: 1,
  'bylaw-noise': 2, 'bylaw-parking': 1, 'bylaw-animal': 1,
  park: 1, water: 1, graffiti: 1, transit: 1, other: 1
};

// Spikes — extra calls in addition to baseline for a specific (category, weekStart) combo
function isSameWeek(d, weekStart) {
  const t = new Date(weekStart);
  return d >= t && d < addDays(t, 7);
}
function spikesFor(catId, weekStart) {
  // Pothole post-thaw: weeks of Mar 9 + Mar 16
  if (catId === 'pothole' && (isSameWeek(weekStart, '2026-03-09') || isSameWeek(weekStart, '2026-03-16'))) return 9;
  // Snow storm: week of Feb 9
  if (catId === 'snow' && isSameWeek(weekStart, '2026-02-09')) return 8;
  // Noise spike: week of May 4
  if (catId === 'bylaw-noise' && isSameWeek(weekStart, '2026-05-04')) return 7;
  return 0;
}

// Deterministic pseudo-random for reproducibility
let rngState = 311;
function rand() {
  rngState = (rngState * 1664525 + 1013904223) % 0x100000000;
  return rngState / 0x100000000;
}
function pickFrom(arr) { return arr[Math.floor(rand() * arr.length)]; }

const calls = [];
let nextId = 100001;
let nextTime = new Date(START);

for (const weekStart of WEEKS) {
  for (const [catId, baseN] of Object.entries(BASELINE)) {
    const total = baseN + spikesFor(catId, weekStart);
    for (let i = 0; i < total; i++) {
      const dayOffset = Math.floor(rand() * 7);
      const hour = 7 + Math.floor(rand() * 14);   // calls between 7am - 9pm
      const minute = Math.floor(rand() * 60);
      const date = addDays(weekStart, dayOffset);
      date.setHours(hour, minute, 0, 0);

      const ward = pickFrom(WARDS);
      const street = pickFrom(STREETS);
      const tpl = pickFrom(TEMPLATES[catId]);
      const tone = pickFrom(TONE_PREFIXES);
      const text = (tone + fillTpl(tpl, ward, street)).trim();

      calls.push({
        id: 'SR-' + (nextId++),
        received_at: date.toISOString(),
        ward,
        channel: pickFrom(['phone', 'phone', 'phone', 'web', 'email', 'mobile-app']),
        // intentionally leave category blank — the LLM will fill it
        reported_category: '',
        text
      });
    }
  }
}

// Sort by received_at ascending
calls.sort((a,b) => a.received_at.localeCompare(b.received_at));

const outPath = path.join(__dirname, '..', 'data', 'sample-311-calls.json');
fs.writeFileSync(outPath, JSON.stringify(calls, null, 2));
console.log(`Generated ${calls.length} synthetic 311 calls → ${outPath}`);
console.log(`Date range: ${calls[0].received_at.slice(0,10)} → ${calls[calls.length-1].received_at.slice(0,10)}`);
