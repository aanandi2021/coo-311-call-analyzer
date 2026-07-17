// Heuristic categorizer — keyword-based, no LLM required.
// When GITHUB_TOKEN is configured the workbench will be able to upgrade
// individual records via the LLM endpoint.

const path = require('path');
const fs = require('fs');
const CATEGORIES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'categories.json'), 'utf-8'));

// Keyword → category mapping. First match wins (ordered by specificity).
const RULES = [
  { id: 'water',         kws: ['water main', 'sewer', 'sewage', 'water pressure', 'hydrant', 'storm drain', 'flood', 'no water', 'leak'] },
  { id: 'snow',          kws: ['snow', 'plow', 'plowed', 'plowing', 'windrow', 'salt', 'icy', 'ice on', 'sidewalk clearing'] },
  { id: 'pothole',       kws: ['pothole', 'sinkhole', 'road damage', 'pavement', 'cracked road', 'rim damage'] },
  { id: 'garbage',       kws: ['garbage', 'recycling', 'green bin', 'blue bin', 'black bin', 'compost', 'trash', 'collection', 'pickup'] },
  { id: 'streetlight',   kws: ['streetlight', 'street light', 'traffic light', 'traffic signal', 'pedestrian signal', 'lamp post'] },
  { id: 'bylaw-noise',   kws: ['noise', 'loud', 'music', 'party', 'barking', 'jackhammer', 'leaf blower'] },
  { id: 'bylaw-parking', kws: ['parked', 'parking', 'tow', 'towed', 'blocked driveway', 'snow route'] },
  { id: 'bylaw-animal',  kws: ['dog', 'cat', 'raccoon', 'skunk', 'coyote', 'wildlife', 'off leash', 'off-leash', 'dead animal'] },
  { id: 'park',          kws: ['park ', 'playground', 'tree', 'branch', 'park bench', 'splash pad', 'trail'] },
  { id: 'graffiti',      kws: ['graffiti', 'tagged', 'tagging', 'vandal', 'vandalism', 'spray paint'] },
  { id: 'transit',       kws: ['oc transpo', 'bus stop', 'bus shelter', 'bus route', 'transit', 'o-train', 'lrt', 'para transpo', 'paratranspo'] },
];

function quickCategorize(transcript) {
  const t = String(transcript || '').toLowerCase();
  if (!t) return { id: 'other', name: lookupName('other'), method: 'empty', matched: [] };

  const hits = [];
  for (const rule of RULES) {
    for (const kw of rule.kws) {
      if (t.includes(kw)) {
        hits.push({ id: rule.id, kw });
        break;
      }
    }
  }

  if (hits.length === 0) {
    return { id: 'other', name: lookupName('other'), method: 'heuristic', matched: [] };
  }
  return {
    id: hits[0].id,
    name: lookupName(hits[0].id),
    method: 'heuristic',
    matched: hits.map(h => h.kw),
    multi: hits.length > 1,
  };
}

function lookupName(id) {
  const c = CATEGORIES.find(c => c.id === id);
  return c ? c.name : id;
}

module.exports = { quickCategorize, CATEGORIES };
