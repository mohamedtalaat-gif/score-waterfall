/*!
 * score-waterfall, the arithmetic. No DOM, so it runs in Node and in the browser alike.
 *
 * A physics estimate of the unbound brain-to-plasma ratio Kp,uu is built from a permeability estimate by
 * a chain of factors, and is then blended with a machine-learning estimate:
 *   physics = min( base x fu_ratio x dlvo_factor x efflux_penalty x lysosome_penalty , ceiling )
 *   hybrid  = 0.6 x physics + 0.4 x ml      (physics and ml to four decimals, the hybrid to five)
 * The rules (limits, tables, weights) are the ones of the original calculation, so that its numbers are reproduced.
 * MIT licence.
 */

export const WEIGHTS = Object.freeze({ physics: 0.6, ml: 0.4 });
export const CEILING = 5.0; // plausibility ceiling on the physics estimate
export const FU_RANGE = Object.freeze([0.01, 10]); // the unbound-fraction ratio is clamped to this range
export const DLVO_SLOPE = 0.05; // factor = exp(slope x min(0, V_total in kT))
export const BASE_DEFAULT = 0.05; // used when the permeability estimate is missing
export const CLASS_LIMITS = Object.freeze({ high: 0.3, moderate: 0.1 });

// Penalty by the risk label of the efflux pre-screen and of the lysosomal-trapping estimate.
export const EFFLUX_PENALTY = Object.freeze({ HIGH: 0.25, MODERATE: 0.6, LOW: 1.0, UNKNOWN: 0.8 });
export const LYSOSOME_PENALTY = Object.freeze({ HIGH: 0.45, MODERATE: 0.75, LOW: 1.0, UNKNOWN: 0.85 });
export const RISKS = Object.freeze(['LOW', 'MODERATE', 'HIGH', 'UNKNOWN']);

const missing = (x) => x === null || x === undefined || (typeof x === 'number' && Number.isNaN(x));
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
/** Round to four decimals, as the original calculation does for the physics estimate and the machine-learning estimate. */
export const round4 = (x) => Number(x.toFixed(4));
/** Round to five decimals, as the final tables do for the blend. */
export const round5 = (x) => Number(x.toFixed(5));

/** Penalty for a risk label. A missing label counts as LOW; a label that is not in the table gets the UNKNOWN value. */
export function penalty(risk, table) {
  if (missing(risk)) return table.LOW;
  return Object.hasOwn(table, risk) ? table[risk] : table.UNKNOWN;
}

/** The factor the DLVO total (kT) applies: only a negative total lowers the estimate. A missing total counts as zero. */
export function dlvoFactor(vTotalKT) {
  const v = missing(vTotalKT) ? 0 : vTotalKT;
  return Math.exp(DLVO_SLOPE * Math.min(0, v));
}

/** The class of a hybrid value: HIGH from 0.3, MODERATE from 0.1, otherwise LOW. */
export function classify(hybrid) {
  return hybrid >= CLASS_LIMITS.high ? 'HIGH' : hybrid >= CLASS_LIMITS.moderate ? 'MODERATE' : 'LOW';
}

/**
 * The physics chain for one compound. Input fields (missing values take the defaults of the original calculation):
 *   pbpk_kpuu, fu_ratio, dlvo_v_total_kT, efflux_risk or pgp_penalty, lyso_risk or lyso_penalty.
 * Returns { steps, physics } where each step is { key, label, factor, before, after }, the first one the starting value.
 */
export function physicsSteps(c) {
  const base = missing(c.pbpk_kpuu) ? BASE_DEFAULT : c.pbpk_kpuu;
  const fu = missing(c.fu_ratio) ? 1 : Math.max(FU_RANGE[0], Math.min(FU_RANGE[1], c.fu_ratio));
  const factors = [
    ['fu', 'fu ratio', fu],
    ['dlvo', 'DLVO', dlvoFactor(c.dlvo_v_total_kT)],
    ['efflux', 'efflux', finite(c.pgp_penalty) ? c.pgp_penalty : penalty(c.efflux_risk, EFFLUX_PENALTY)],
    ['lysosome', 'lysosome', finite(c.lyso_penalty) ? c.lyso_penalty : penalty(c.lyso_risk, LYSOSOME_PENALTY)],
  ];
  const steps = [{ key: 'base', label: 'permeability', factor: null, before: 0, after: base }];
  let v = base;
  for (const [key, label, f] of factors) {
    steps.push({ key, label, factor: f, before: v, after: v * f });
    v *= f;
  }
  const capped = Math.min(v, CEILING);
  steps.push({ key: 'ceiling', label: 'ceiling', factor: v === 0 ? 1 : capped / v, before: v, after: capped });
  return { steps, physics: round4(capped) };
}

/** The blend. A missing ML estimate falls back to the physics value, as the original calculation does. */
export function blend(physics, ml, weights = WEIGHTS) {
  const m = missing(ml) ? physics : Math.max(0, ml);
  const p = Math.max(0, physics);
  return { ml: m, hybrid: round5(weights.physics * p + weights.ml * m), physicsPart: weights.physics * p, mlPart: weights.ml * m };
}

/**
 * Everything the picture needs: the bars of the waterfall in order, and the three results.
 * Bars run from `from` to `to`; kind is start, step, total, weight or ml.
 */
export function waterfall(c, weights = WEIGHTS) {
  const { steps, physics } = physicsSteps(c);
  const b = blend(physics, c.kpuu_ml, weights);
  const bars = steps.map((s, i) => ({
    key: s.key, label: s.label, factor: s.factor, from: s.before, to: s.after, kind: i === 0 ? 'start' : 'step',
  }));
  bars.push({ key: 'physics', label: 'physics', factor: null, from: 0, to: physics, kind: 'total' });
  bars.push({ key: 'weight', label: `x ${weights.physics}`, factor: weights.physics, from: physics, to: b.physicsPart, kind: 'weight' });
  bars.push({ key: 'ml', label: `+ ${weights.ml} ML`, factor: null, from: b.physicsPart, to: b.physicsPart + b.mlPart, kind: 'ml' });
  bars.push({ key: 'hybrid', label: 'hybrid', factor: null, from: 0, to: b.hybrid, kind: 'total' });
  const out = {
    bars, steps, physics, ml: b.ml, mlSupplied: !missing(c.kpuu_ml), hybrid: b.hybrid, class: classify(b.hybrid),
    shares: { physics: b.physicsPart, ml: b.mlPart },
  };
  if (finite(c.ci_low) && finite(c.ci_high)) {
    // The interval of the ML estimate carried through the blend; the interval of the hybrid itself is not computed by the original calculation.
    out.ifMl = { low: round5(weights.physics * physics + weights.ml * Math.max(0, c.ci_low)), high: round5(weights.physics * physics + weights.ml * Math.max(0, c.ci_high)) };
  }
  return out;
}

/**
 * Check a list of compounds: each needs a name and, apart from missing values, numbers where numbers belong.
 * Returns { ok, errors, compounds }.
 */
export function validateCompounds(list) {
  const errors = [];
  const compounds = [];
  if (!Array.isArray(list)) return { ok: false, errors: ['the file must hold a list of compounds'], compounds };
  const numeric = ['pbpk_kpuu', 'fu_ratio', 'dlvo_v_total_kT', 'kpuu_ml', 'ci_low', 'ci_high', 'pgp_penalty', 'lyso_penalty'];
  list.forEach((c, i) => {
    const at = `entry ${i + 1}${c && c.name ? ` (${c.name})` : ''}`;
    if (!c || typeof c !== 'object') return errors.push(`${at}: not an object`);
    if (typeof c.name !== 'string' || !c.name.trim()) return errors.push(`${at}: a name is needed`);
    for (const k of numeric) {
      if (!missing(c[k]) && !finite(c[k])) return errors.push(`${at}: ${k} must be a number`);
    }
    if (!missing(c.pbpk_kpuu) && c.pbpk_kpuu < 0) return errors.push(`${at}: pbpk_kpuu cannot be negative`);
    if (!missing(c.kpuu_ml) && c.kpuu_ml < 0) return errors.push(`${at}: kpuu_ml cannot be negative`);
    if (!missing(c.fu_ratio) && !(c.fu_ratio > 0)) return errors.push(`${at}: fu_ratio must be positive`);
    for (const k of ['pgp_penalty', 'lyso_penalty']) {
      if (!missing(c[k]) && !(c[k] >= 0 && c[k] <= 1)) return errors.push(`${at}: ${k} must be between 0 and 1`);
    }
    for (const k of ['efflux_risk', 'lyso_risk']) {
      if (!missing(c[k]) && typeof c[k] !== 'string') return errors.push(`${at}: ${k} must be a text label`);
    }
    if (finite(c.ci_low) && finite(c.ci_high) && c.ci_low > c.ci_high) return errors.push(`${at}: ci_low is above ci_high`);
    compounds.push({ ...c, name: c.name.trim() });
  });
  return { ok: errors.length === 0, errors, compounds };
}
