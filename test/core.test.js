import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WEIGHTS, CEILING, EFFLUX_PENALTY, LYSOSOME_PENALTY, penalty, dlvoFactor, classify, physicsSteps, blend, waterfall, round4, round5,
  validateCompounds,
} from '../src/core.js';

const golden = JSON.parse(readFileSync(new URL('./golden.json', import.meta.url), 'utf8'));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);

test('constants are those of the original calculation', () => {
  assert.deepEqual({ ...WEIGHTS }, golden.weights);
  assert.equal(CEILING, golden.ceiling);
  assert.equal(WEIGHTS.physics + WEIGHTS.ml, 1);
});

test('penalty tables: labels, a missing label, and a label that is not in the table', () => {
  assert.equal(penalty('HIGH', EFFLUX_PENALTY), 0.25);
  assert.equal(penalty('MODERATE', EFFLUX_PENALTY), 0.6);
  assert.equal(penalty('LOW', EFFLUX_PENALTY), 1);
  assert.equal(penalty(undefined, EFFLUX_PENALTY), 1); // absent counts as LOW
  assert.equal(penalty(null, LYSOSOME_PENALTY), 1);
  assert.equal(penalty('UNKNOWN', LYSOSOME_PENALTY), 0.85);
  assert.equal(penalty('weird', EFFLUX_PENALTY), 0.8);
  assert.equal(penalty('toString', EFFLUX_PENALTY), 0.8); // not read from the object prototype
});

test('DLVO factor lowers the estimate only for a negative total', () => {
  assert.equal(dlvoFactor(0), 1);
  assert.equal(dlvoFactor(2), 1);
  assert.equal(dlvoFactor(null), 1);
  near(dlvoFactor(-2), Math.exp(-0.1), 1e-15);
  assert.ok(dlvoFactor(-0.17) > 0.99); // the whole range of a drug-sized molecule changes the estimate by under one percent
});

test('classes: HIGH from 0.3, MODERATE from 0.1', () => {
  assert.equal(classify(0.3), 'HIGH');
  assert.equal(classify(0.2999), 'MODERATE');
  assert.equal(classify(0.1), 'MODERATE');
  assert.equal(classify(0.0999), 'LOW');
});

test('a chain of factors multiplies, step by step', () => {
  const { steps, physics } = physicsSteps({ pbpk_kpuu: 0.4, fu_ratio: 1.5, dlvo_v_total_kT: -2, efflux_risk: 'MODERATE', lyso_risk: 'HIGH' });
  assert.deepEqual(steps.map((s) => s.key), ['base', 'fu', 'dlvo', 'efflux', 'lysosome', 'ceiling']);
  near(steps[1].after, 0.6, 1e-12);
  near(steps[2].after, 0.6 * Math.exp(-0.1), 1e-12);
  near(steps[3].after, 0.6 * Math.exp(-0.1) * 0.6, 1e-12);
  assert.equal(physics, round4(0.4 * 1.5 * Math.exp(-0.1) * 0.6 * 0.45));
  steps.slice(1).forEach((s) => near(s.after, s.before * s.factor, 1e-12));
  steps.slice(2).forEach((s, i) => assert.equal(s.before, steps[i + 1].after)); // each step starts where the one before ended
});

test('the ratio of unbound fractions is clamped, and the ceiling cuts the top', () => {
  assert.equal(physicsSteps({ pbpk_kpuu: 0.2, fu_ratio: 50 }).steps[1].factor, 10);
  assert.equal(physicsSteps({ pbpk_kpuu: 0.2, fu_ratio: 0.001 }).steps[1].factor, 0.01);
  const capped = physicsSteps({ pbpk_kpuu: 3, fu_ratio: 4 });
  assert.equal(capped.physics, 5);
  near(capped.steps.at(-1).factor, 5 / 12, 1e-12);
  assert.equal(physicsSteps({ pbpk_kpuu: 1 }).steps.at(-1).factor, 1);
});

test('missing values take the defaults', () => {
  assert.equal(physicsSteps({}).physics, 0.05);
  assert.equal(physicsSteps({ pbpk_kpuu: null, fu_ratio: NaN }).physics, 0.05);
  assert.equal(physicsSteps({ pbpk_kpuu: 0.4, pgp_penalty: 0.5 }).physics, 0.2); // a given penalty is used as it is
  assert.equal(physicsSteps({ pbpk_kpuu: 0.4, lyso_penalty: 0.5, lyso_risk: 'HIGH' }).physics, 0.2);
});

test('the blend: 0.6 physics + 0.4 ML, ML falls back to physics, negatives are cut at zero', () => {
  assert.equal(blend(5, 1.5).hybrid, 3.6);
  assert.equal(blend(0.3, undefined).hybrid, 0.3);
  assert.equal(blend(0.3, -1).hybrid, round5(0.6 * 0.3));
  assert.equal(blend(0.3, 0).ml, 0);
});

test('waterfall bars follow each other and end at the results', () => {
  const w = waterfall({ pbpk_kpuu: 0.8, fu_ratio: 1.2, dlvo_v_total_kT: -0.09, efflux_risk: 'HIGH', lyso_risk: 'HIGH', kpuu_ml: 0.5, ci_low: 0.2, ci_high: 1.1 });
  assert.deepEqual(w.bars.map((b) => b.key), ['base', 'fu', 'dlvo', 'efflux', 'lysosome', 'ceiling', 'physics', 'weight', 'ml', 'hybrid']);
  const run = w.bars.filter((b) => ['step', 'weight', 'ml'].includes(b.kind));
  // the blend starts from the physics value rounded to four decimals, as the original calculation does
  run.slice(1).forEach((b, i) => near(b.from, run[i].to, 5e-5, `bar ${b.key} starts where the last ended`));
  near(w.bars.at(-1).to, w.hybrid, 1e-12);
  assert.equal(w.bars.find((b) => b.key === 'physics').to, w.physics);
  near(w.bars.find((b) => b.key === 'ml').to, w.shares.physics + w.shares.ml, 1e-12);
  assert.equal(w.mlSupplied, true);
  assert.equal(w.ifMl.low, round5(0.6 * w.physics + 0.4 * 0.2));
  assert.equal(w.ifMl.high, round5(0.6 * w.physics + 0.4 * 1.1));
  assert.equal(waterfall({ pbpk_kpuu: 0.8 }).mlSupplied, false);
  assert.equal(waterfall({ pbpk_kpuu: 0.8 }).ifMl, undefined);
});

// Reference values: the physics modules and the composer of the original calculation were run on these molecules.
test('physics values reproduce the reference for 13 molecules', () => {
  assert.equal(golden.compounds.length, 13);
  for (const c of golden.compounds) {
    const { physics } = physicsSteps(c);
    assert.equal(physics, c.kpuu_physics, c.name);
    near(penalty(c.efflux_risk, EFFLUX_PENALTY), c.pgp_penalty, 0, c.name);
    near(penalty(c.lyso_risk, LYSOSOME_PENALTY), c.lyso_penalty, 0, c.name);
  }
});

test('blends and classes reproduce the reference for four machine-learning values per molecule', () => {
  for (const c of golden.compounds) {
    for (const [ml, ref] of Object.entries(c.blend)) {
      const w = waterfall({ ...c, kpuu_ml: Number(ml) });
      // the reference rounds to four decimals, the tool to five
      near(w.hybrid, ref.hybrid, 5e-5, `${c.name} with ML ${ml}`);
      assert.equal(round4(w.hybrid), ref.hybrid, `${c.name} with ML ${ml}`);
      assert.equal(w.class, ref.class, `${c.name} with ML ${ml}`);
    }
  }
});

test('edge cases reproduce the reference: clamps, ceiling, missing values, penalties, unknown labels', () => {
  assert.equal(golden.edge.length, 12);
  for (const e of golden.edge) {
    const { physics } = physicsSteps(e);
    assert.equal(physics, e.kpuu_physics, e.label);
    assert.equal(penalty(e.efflux_risk, EFFLUX_PENALTY), e.pgp_penalty, e.label);
    assert.equal(penalty(e.lyso_risk, LYSOSOME_PENALTY), e.lyso_penalty, e.label);
  }
});

test('validateCompounds accepts the file format and says what is wrong otherwise', () => {
  const ok = validateCompounds([{ name: 'a', pbpk_kpuu: 0.2, fu_ratio: 1.1, efflux_risk: 'HIGH' }, { name: 'b', pbpk_kpuu: null }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.compounds.length, 2);
  const bad = validateCompounds([
    { pbpk_kpuu: 1 }, { name: 'x', pbpk_kpuu: -1 }, { name: 'y', fu_ratio: 'a' }, { name: 'z', pgp_penalty: 2 },
    { name: 'w', ci_low: 2, ci_high: 1 }, { name: 'v', fu_ratio: 0 }, { name: 'u', efflux_risk: 3 }, 7,
  ]);
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 8);
  assert.match(bad.errors[0], /name is needed/);
  assert.match(bad.errors[1], /cannot be negative/);
  assert.match(bad.errors[2], /must be a number/);
  assert.match(bad.errors[3], /between 0 and 1/);
  assert.match(bad.errors[4], /above ci_high/);
  assert.equal(validateCompounds('x').ok, false);
});
