// Heuristic sentiment scorer — lexicon-based, no LLM required.
// Returns { label: 'frustrated' | 'neutral' | 'positive', score: -1..+1, signals, escalation }

const NEG = [
  'unacceptable','ridiculous','frustrat','angry','furious','disgust','terrible','awful',
  'pissed','useless','incompetent','complaint','complain','escalate','manager','supervisor',
  'never get','no one','still waiting','third time','again!','again.','wasted','mess',
  'fed up','last straw','threaten','lawsuit','sue','disappointed'
];
const POS = [
  'thank you','thanks so much','appreciate','helpful','great','wonderful','perfect',
  'happy','satisfied','resolved','sorted','excellent','kind','patient','understanding'
];
const ESCALATION = ['supervisor','manager','escalate','complaint','complain'];

function score(transcript) {
  const t = String(transcript || '').toLowerCase();
  if (!t) return { label: 'neutral', score: 0, signals: { neg: [], pos: [] }, escalation: false };

  const neg = NEG.filter(w => t.includes(w));
  const pos = POS.filter(w => t.includes(w));
  const escalation = ESCALATION.some(w => t.includes(w));

  const per1k = (n) => n / Math.max(1, t.length / 1000);
  const negDensity = per1k(neg.length);
  const posDensity = per1k(pos.length);

  const raw = posDensity - negDensity;
  const clamped = Math.max(-1, Math.min(1, raw / 2));
  let label = 'neutral';
  if (clamped <= -0.15) label = 'frustrated';
  else if (clamped >= 0.15) label = 'positive';

  return {
    label,
    score: Number(clamped.toFixed(3)),
    signals: { neg, pos },
    escalation
  };
}

module.exports = { score };
