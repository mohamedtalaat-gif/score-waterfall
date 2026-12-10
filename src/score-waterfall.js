/*!
 * score-waterfall: how a physics-informed hybrid score is built, drawn as a waterfall.
 * The permeability estimate, then each factor that scales it, the plausibility ceiling, and the 60/40 blend with a
 * machine-learning estimate. The scale is logarithmic by default, where every factor is the same kind of step, or linear.
 * Each input can be changed to see what it does. The arithmetic is in core.js. No dependencies. MIT licence.
 */
import { waterfall, validateCompounds, CEILING, CLASS_LIMITS, WEIGHTS, RISKS, FU_RANGE } from './core.js';

const W = 720, H = 380, M = { l: 64, r: 88, t: 26, b: 84 };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v) => (v === 0 ? '0' : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : Math.abs(v) >= 0.01 ? v.toFixed(3) : v.toPrecision(2));
const fac = (f) => `×${f >= 0.9995 && f <= 1.0005 ? '1' : f.toFixed(f < 0.1 ? 3 : 2)}`;

const NOTES = {
  base: 'The starting value: the permeability estimate of the three-compartment model, the ratio of mean brain to mean plasma concentration over the last fifth of 24 hours.',
  fu: 'The ratio of the unbound fraction in brain to that in plasma, from the solvation estimate. It is clamped to 0.01 to 10 before it multiplies.',
  dlvo: 'The DLVO total at contact enters as exp(0.05 x V) for a negative V and as 1 otherwise, so it can lower the estimate by under one percent for drug-sized molecules.',
  efflux: 'The efflux pre-screen gives a risk label and the label a penalty: HIGH 0.25, MODERATE 0.6, LOW 1, UNKNOWN 0.8.',
  lysosome: 'The lysosomal-trapping estimate gives a risk label and the label a penalty: HIGH 0.45, MODERATE 0.75, LOW 1, UNKNOWN 0.85.',
  ceiling: `The physics estimate is cut at ${CEILING}, above any value seen in assay data, so that a rare runaway value cannot dominate the 60% weight.`,
  physics: 'The physics estimate of Kp,uu after the chain above.',
  weight: `The physics estimate counts with the weight ${WEIGHTS.physics}; the rest of the weight goes to the machine-learning estimate.`,
  ml: `The machine-learning estimate counts with the weight ${WEIGHTS.ml}. When none is supplied the physics value stands in for it.`,
  hybrid: 'The blend: 0.6 x physics + 0.4 x machine learning, and the class it falls in.',
};

const CSS = `
:host { display: block; font-family: var(--sw-font, system-ui, sans-serif); color: var(--sw-text, #e1e8f2); --_up: var(--sw-up, #6c97ff); --_down: var(--sw-down, #e8575d); --_ml: var(--sw-ml, #e8cf5a); --_total: var(--sw-total, #93a3ba); }
:host([theme='light']) { color: var(--sw-text, #0e1726); --_up: var(--sw-up, #2c54c9); --_down: var(--sw-down, #c43c42); --_ml: var(--sw-ml, #8f7a10); --_total: var(--sw-total, #51627b); }
.card { border: 1px solid var(--sw-rule, #2b3d57); border-radius: 8px; background: var(--sw-bg, #162234); padding: 1rem 1.1rem 0.9rem; }
:host([theme='light']) .card { border-color: var(--sw-rule, #cdd6e3); background: var(--sw-bg, #ffffff); }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.2rem 1rem; margin-bottom: 0.5rem; }
h3 { margin: 0; font-size: 1.1rem; font-weight: 600; }
.sub, .note { color: var(--sw-muted, #93a3ba); font-size: 0.85rem; }
:host([theme='light']) .sub, :host([theme='light']) .note { color: var(--sw-muted, #51627b); }
.pick { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0 0 0.6rem; font-size: 0.9rem; }
select, button, input { font: inherit; color: inherit; }
select { background: transparent; border: 1px solid var(--sw-rule, #2b3d57); border-radius: 5px; padding: 0.2rem 0.4rem; max-width: 100%; min-width: 0; }
select option { color: #0e1726; }
.chart { overflow-x: auto; }
.chart:focus-visible { outline: 2px solid var(--_ml); outline-offset: 2px; }
svg { display: block; width: 100%; min-width: 560px; height: auto; }
svg text { font-family: inherit; font-size: 11.5px; fill: var(--sw-muted, #93a3ba); }
:host([theme='light']) svg text { fill: var(--sw-muted, #51627b); }
svg text.val { fill: var(--sw-text, #e1e8f2); font-size: 12px; }
:host([theme='light']) svg text.val { fill: var(--sw-text, #0e1726); }
.grid { stroke: var(--sw-rule, #2b3d57); stroke-opacity: 0.6; }
.axis { stroke: var(--sw-muted, #93a3ba); }
.lim { stroke: var(--sw-muted, #93a3ba); stroke-dasharray: 3 4; stroke-opacity: 0.8; }
.link { stroke: var(--sw-muted, #93a3ba); stroke-opacity: 0.7; stroke-dasharray: 2 2; }
.bar { cursor: default; outline: none; }
.bar rect { transition: opacity 0.15s; }
.bar:hover rect, .bar:focus rect, .bar.on rect { opacity: 0.8; stroke: var(--sw-text, #e1e8f2); stroke-width: 1.5; }
.up { fill: var(--_up); } .down { fill: var(--_down); } .flat { fill: var(--sw-muted, #93a3ba); fill-opacity: 0.55; }
.tot { fill: var(--_total); } .mlb { fill: var(--_ml); }
.whisker { stroke: var(--sw-text, #e1e8f2); stroke-width: 1.5; }
.readout { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0.4rem 1rem; margin: 0.6rem 0 0.3rem; }
.readout div { font-size: 0.85rem; color: var(--sw-muted, #93a3ba); }
:host([theme='light']) .readout div { color: var(--sw-muted, #51627b); }
.readout strong { display: block; font-size: 1.15rem; font-weight: 600; color: var(--sw-text, #e1e8f2); font-variant-numeric: tabular-nums; }
:host([theme='light']) .readout strong { color: var(--sw-text, #0e1726); }
.tip { margin: 0.2rem 0 0.7rem; font-size: 0.9rem; min-height: 2.8em; }
.controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.55rem 1.4rem; }
.controls label { display: grid; grid-template-columns: 1fr auto; gap: 0.1rem 0.6rem; font-size: 0.88rem; align-items: center; }
.controls output { font-variant-numeric: tabular-nums; color: var(--sw-muted, #93a3ba); }
.controls input[type=range] { grid-column: 1 / -1; width: 100%; accent-color: var(--_ml); }
.row { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin: 0.8rem 0 0.2rem; font-size: 0.88rem; }
.btn { background: transparent; border: 1px solid var(--sw-rule, #2b3d57); border-radius: 5px; padding: 0.15rem 0.7rem; cursor: pointer; }
.btn[aria-pressed='true'] { border-color: var(--_ml); }
.btn:focus-visible, .bar:focus-visible { outline: 2px solid var(--_ml); outline-offset: 2px; }
details { margin-top: 0.6rem; font-size: 0.85rem; }
summary { cursor: pointer; color: var(--sw-muted, #93a3ba); }
table { border-collapse: collapse; margin-top: 0.4rem; font-variant-numeric: tabular-nums; }
th, td { padding: 0.15rem 0.9rem 0.15rem 0; text-align: right; }
th:first-child, td:first-child { text-align: left; }
.note { margin: 0.7rem 0 0; }
.err { color: var(--_down); font-size: 0.9rem; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

class ScoreWaterfall extends HTMLElement {
  static get observedAttributes() { return ['src', 'scale']; }

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.compounds = [];
    this.current = null;
    this.input = { name: 'example', pbpk_kpuu: 0.5, fu_ratio: 1.2, dlvo_v_total_kT: -0.08, efflux_risk: 'MODERATE', lyso_risk: 'LOW' };
    this.scale = 'log';
    this.error = '';
    this.built = false;
    this.focusKey = null;
  }

  connectedCallback() {
    this.scale = this.getAttribute('scale') === 'linear' ? 'linear' : 'log';
    for (const k of ['pbpk', 'fu', 'dlvo', 'ml']) {
      const a = this.getAttribute(k);
      const map = { pbpk: 'pbpk_kpuu', fu: 'fu_ratio', dlvo: 'dlvo_v_total_kT', ml: 'kpuu_ml' };
      if (a !== null && Number.isFinite(Number(a))) this.input[map[k]] = Number(a);
    }
    for (const [a, k] of [['efflux', 'efflux_risk'], ['lysosome', 'lyso_risk']]) {
      if (this.hasAttribute(a)) this.input[k] = this.getAttribute(a).toUpperCase();
    }
    this.build();
    this.update();
    if (this.getAttribute('src')) this.loadSrc(this.getAttribute('src'));
  }

  attributeChangedCallback(name, _old, value) {
    if (!this.built || value === null) return;
    if (name === 'src') return this.loadSrc(value);
    this.scale = value === 'linear' ? 'linear' : 'log';
    this.update();
  }

  async loadSrc(src) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(`${src} answered ${res.status}`);
      this.setCompounds(await res.json());
    } catch (e) {
      this.error = `The compounds could not be loaded: ${e.message}`;
      this.update();
    }
  }

  /** Give the component a list of compounds (see validateCompounds in core.js for the format). */
  setCompounds(list) {
    const v = validateCompounds(list);
    this.error = v.ok ? '' : `The list of compounds has problems: ${v.errors.slice(0, 3).join('; ')}${v.errors.length > 3 ? '; ...' : ''}`;
    this.compounds = v.compounds;
    this.current = null;
    if (this.compounds.length) this.choose(0, false);
    this.build();
    this.update();
  }

  /** Change inputs from script, with the field names of the file format, for example { kpuu_ml: 0.8, efflux_risk: 'HIGH' }. */
  set(values) {
    Object.assign(this.input, values);
    this.update();
  }

  getState() {
    return { name: this.input.name, ...waterfall(this.input) };
  }

  choose(i, rerender = true) {
    if (!this.compounds[i]) return;
    this.current = i;
    this.input = { ...this.compounds[i] };
    if (rerender) this.update();
  }

  build() {
    this.built = true;
    const pick = this.compounds.length
      ? `<label class="pick">Compound <select aria-label="Compound">${this.compounds.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('')}</select></label>`
      : '';
    const risk = (k, label) => `<label><span>${label}</span><span></span><select data-r="${k}" aria-label="${label}"><option value="" hidden>custom penalty</option>${RISKS.map((r) => `<option>${r}</option>`).join('')}</select></label>`;
    const slider = (k, label, min, max, step) => `<label><span>${label}</span><output data-o="${k}"></output><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" aria-label="${label}"></label>`;
    this.root.innerHTML = `<style>${CSS}</style>
      <div class="card">
        <header><h3>How the score is built</h3><span class="sub">Kp,uu: permeability, modifiers, ceiling, blend</span></header>
        ${pick}
        <div class="err" role="alert"></div>
        <div class="chart" tabindex="0" aria-label="Chart, scrolls sideways on narrow screens"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Waterfall of the score"></svg></div>
        <div class="readout" aria-live="polite"></div>
        <p class="tip" aria-live="polite"></p>
        <div class="controls">
          ${slider('base', 'Permeability estimate (log scale)', -4, 1.5, 0.01)}
          ${slider('fu', 'Ratio of unbound fractions (log scale)', -2.5, 1.5, 0.01)}
          ${slider('dlvo', 'DLVO total at contact', -2, 2, 0.01)}
          ${risk('efflux', 'Efflux risk')}${risk('lysosome', 'Lysosomal-trapping risk')}
          ${slider('ml', 'Machine-learning estimate', 0, 6, 0.01)}
          <label><span>A machine-learning estimate is supplied</span><input type="checkbox" data-mlon aria-label="A machine-learning estimate is supplied"></label>
        </div>
        <div class="row"><span>Scale</span><button type="button" class="btn" data-scale="log">logarithmic</button><button type="button" class="btn" data-scale="linear">linear</button><button type="button" class="btn" data-reset>reset</button></div>
        <details><summary>The steps as numbers</summary><div class="tbl"></div></details>
        <p class="note">Each bar is the running value. On the logarithmic scale a factor is the same size of step wherever it falls; on the linear scale the size of a step depends on the order of the steps. The model's inputs are estimates, not measurements.</p>
      </div>`;
    const $ = (q) => this.root.querySelector(q);
    this.svg = $('svg');
    const log = { base: 'pbpk_kpuu', fu: 'fu_ratio' };
    this.root.querySelectorAll('input[type=range]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const k = inp.dataset.k, v = Number(inp.value);
        if (k === 'base' || k === 'fu') this.input[log[k]] = 10 ** v;
        else if (k === 'dlvo') this.input.dlvo_v_total_kT = v;
        else this.input.kpuu_ml = v;
        this.update(k);
      });
    });
    this.root.querySelectorAll('select[data-r]').forEach((s) => s.addEventListener('change', () => {
      const [k, p] = s.dataset.r === 'efflux' ? ['efflux_risk', 'pgp_penalty'] : ['lyso_risk', 'lyso_penalty'];
      this.input[k] = s.value; delete this.input[p]; this.update();
    }));
    const pickEl = $('.pick select');
    if (pickEl) pickEl.addEventListener('change', () => this.choose(Number(pickEl.value)));
    $('[data-mlon]').addEventListener('change', (e) => {
      if (e.target.checked) { this.input.kpuu_ml = this.input.kpuu_ml ?? waterfall(this.input).physics; } else { delete this.input.kpuu_ml; delete this.input.ci_low; delete this.input.ci_high; }
      this.update();
    });
    this.root.querySelectorAll('[data-scale]').forEach((b) => b.addEventListener('click', () => { this.scale = b.dataset.scale; this.update(); }));
    $('[data-reset]').addEventListener('click', () => { if (this.current !== null) this.choose(this.current); });
  }

  update(skip) {
    if (!this.built) return;
    const $ = (q) => this.root.querySelector(q);
    $('.err').textContent = this.error;
    const inp = this.input;
    const w = waterfall(inp);
    const logScale = this.scale === 'log';

    // controls
    const base = w.steps[0].after;
    const set = (k, v) => { const el = $(`input[data-k="${k}"]`); if (el && k !== skip) el.value = v; };
    set('base', Math.log10(Math.max(base, 1e-6)));
    set('fu', Math.log10(Math.max(inp.fu_ratio ?? 1, 1e-6)));
    set('dlvo', inp.dlvo_v_total_kT ?? 0);
    set('ml', w.ml);
    const out = (k, t) => { const o = $(`[data-o="${k}"]`); if (o) o.textContent = t; };
    out('base', num(base));
    out('fu', `${num(inp.fu_ratio ?? 1)}${w.steps[1].factor !== (inp.fu_ratio ?? 1) ? ` (used as ${num(w.steps[1].factor)}, clamped to ${FU_RANGE[0]} to ${FU_RANGE[1]})` : ''}`);
    out('dlvo', `${(inp.dlvo_v_total_kT ?? 0).toFixed(2)} kT`);
    out('ml', w.mlSupplied ? num(w.ml) : `not supplied, physics ${num(w.ml)} stands in`);
    // a penalty given as a number shows as custom; a label that is not in the table counts as UNKNOWN
    const shown = (k, p) => (Number.isFinite(inp[p]) ? '' : RISKS.includes(inp[k] ?? 'LOW') ? (inp[k] ?? 'LOW') : 'UNKNOWN');
    $('select[data-r=efflux]').value = shown('efflux_risk', 'pgp_penalty');
    $('select[data-r=lysosome]').value = shown('lyso_risk', 'lyso_penalty');
    $('input[data-mlon]').checked = w.mlSupplied;
    $('input[data-k=ml]').disabled = !w.mlSupplied;
    const sel = $('.pick select'); if (sel && this.current !== null) sel.value = String(this.current);
    this.root.querySelectorAll('[data-scale]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scale === this.scale)));

    // scale of the picture
    const vals = w.bars.flatMap((b) => [b.from, b.to]).filter((v) => v > 0);
    const top = Math.max(...vals, 1e-6);
    let y, ticks;
    if (logScale) {
      const lo = Math.floor(Math.log10(Math.max(Math.min(...vals) / 1.5, 1e-6))), hi = Math.ceil(Math.log10(Math.max(top * 1.3, 1)));
      y = (v) => M.t + ((hi - Math.log10(Math.max(v, 10 ** lo))) / (hi - lo)) * (H - M.t - M.b);
      ticks = []; for (let e = lo; e <= hi; e++) ticks.push([10 ** e, String(+(10 ** e).toFixed(8))]);
      this.floor = 10 ** lo;
    } else {
      const raw = top * 1.15, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => raw / s <= 6) ?? mag * 10;
      const max = Math.ceil(raw / step) * step;
      y = (v) => M.t + ((max - v) / max) * (H - M.t - M.b);
      ticks = []; for (let v = 0; v <= max + step / 2; v += step) ticks.push([v, num(+v.toFixed(6))]);
      this.floor = 0;
    }
    const slot = (W - M.l - M.r) / w.bars.length, bw = slot * 0.62;
    const x = (i) => M.l + slot * i + (slot - bw) / 2;
    const yb = y(this.floor || 1e-12);
    let g = '';
    ticks.forEach(([v, t]) => { const yy = y(v); g += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${yy}" y2="${yy}"/><text x="${M.l - 8}" y="${yy + 4}" text-anchor="end">${t}</text>`; });
    g += `<line class="axis" x1="${M.l}" x2="${W - M.r}" y1="${yb}" y2="${yb}"/>`;
    const limits = [[CLASS_LIMITS.moderate, 'MODERATE 0.1'], [CLASS_LIMITS.high, 'HIGH 0.3']];
    const crowded = Math.abs(y(limits[0][0]) - y(limits[1][0])) < 13; // on a linear scale the two limits can sit on top of each other
    limits.forEach(([lim, name], k) => {
      if (!logScale && lim > top * 1.15) return;
      g += `<line class="lim" x1="${M.l}" x2="${W - M.r + 6}" y1="${y(lim)}" y2="${y(lim)}"/>`;
      if (!crowded || k === 1) g += `<text x="${W - M.r + 9}" y="${y(lim) + 3.5 - (crowded ? 6 : 0)}" style="font-size:10px">${crowded ? 'limits 0.1, 0.3' : name}</text>`;
    });
    const detail = { fu: w.steps[1] && `${num(w.steps[1].factor)}`, dlvo: `${(inp.dlvo_v_total_kT ?? 0).toFixed(2)} kT`, efflux: inp.pgp_penalty !== undefined ? `penalty ${inp.pgp_penalty}` : (inp.efflux_risk ?? 'LOW'), lysosome: inp.lyso_penalty !== undefined ? `penalty ${inp.lyso_penalty}` : (inp.lyso_risk ?? 'LOW'), ceiling: String(CEILING) };
    w.bars.forEach((b, i) => {
      const x0 = x(i), lo = Math.min(b.from, b.to), hi = Math.max(b.from, b.to);
      const yTop = y(hi), yBot = Math.max(y(lo || this.floor || 1e-12), yTop + 1.5);
      const cls = b.kind === 'total' || b.kind === 'start' ? 'tot' : b.kind === 'ml' ? 'mlb' : b.to > b.from + 1e-12 ? 'up' : b.to < b.from - 1e-12 ? 'down' : 'flat';
      const lab = b.kind === 'step' || b.kind === 'weight' ? fac(b.factor) : b.kind === 'ml' ? `+${num(b.to - b.from)}` : num(b.to);
      const aria = `${b.label}: ${b.kind === 'step' || b.kind === 'weight' ? `${fac(b.factor)}, from ${num(b.from)} to ${num(b.to)}` : num(b.to)}`;
      g += `<g class="bar" tabindex="0" data-key="${b.key}" role="img" aria-label="${esc(aria)}"><rect class="${cls}" x="${x0}" y="${yTop}" width="${bw}" height="${yBot - yTop}" rx="2"/></g>`;
      let yLab = yTop;
      if (b.key === 'ml' && inp.ci_low !== undefined && inp.ci_high !== undefined) yLab = Math.min(yTop, y(b.from + WEIGHTS.ml * Math.max(0, inp.ci_high)));
      g += `<text class="val" x="${x0 + bw / 2}" y="${yLab - 5}" text-anchor="middle">${lab}</text>`;
      g += `<text x="${x0 + bw / 2}" y="${H - M.b + 16}" text-anchor="middle">${esc(b.label)}</text>`;
      const d2 = detail[b.key]; if (d2) g += `<text x="${x0 + bw / 2}" y="${H - M.b + 30}" text-anchor="middle" style="font-size:10.5px">${esc(d2)}</text>`;
      if (i < w.bars.length - 1 && b.kind !== 'total') g += `<line class="link" x1="${x0 + bw}" x2="${x(i + 1)}" y1="${y(b.to)}" y2="${y(b.to)}"/>`;
      if (b.key === 'ml' && inp.ci_low !== undefined && inp.ci_high !== undefined) {
        const lo2 = b.from + WEIGHTS.ml * Math.max(0, inp.ci_low), hi2 = b.from + WEIGHTS.ml * Math.max(0, inp.ci_high);
        g += `<line class="whisker" x1="${x0 + bw / 2}" x2="${x0 + bw / 2}" y1="${y(hi2)}" y2="${y(lo2)}"/><line class="whisker" x1="${x0 + bw / 2 - 5}" x2="${x0 + bw / 2 + 5}" y1="${y(hi2)}" y2="${y(hi2)}"/><line class="whisker" x1="${x0 + bw / 2 - 5}" x2="${x0 + bw / 2 + 5}" y1="${y(lo2)}" y2="${y(lo2)}"/>`;
      }
    });
    g += `<text x="14" y="${(M.t + H - M.b) / 2}" transform="rotate(-90 14 ${(M.t + H - M.b) / 2})" text-anchor="middle">Kp,uu${logScale ? ' (log scale)' : ''}</text>`;
    this.svg.innerHTML = g;
    const show = (key) => {
      const b = w.bars.find((q) => q.key === key); if (!b) return;
      this.focusKey = key;
      const extra = b.kind === 'step' || b.kind === 'weight' ? ` ${num(b.from)} becomes ${num(b.to)} (${fac(b.factor)}).` : b.kind === 'ml' ? ` It adds ${num(b.to - b.from)}.` : '';
      $('.tip').textContent = `${b.label}.${extra} ${NOTES[b.key]}`;
      this.root.querySelectorAll('.bar').forEach((n) => n.classList.toggle('on', n.dataset.key === key));
    };
    this.root.querySelectorAll('.bar').forEach((n) => {
      n.addEventListener('pointerenter', () => show(n.dataset.key));
      n.addEventListener('focus', () => show(n.dataset.key));
    });
    show(w.bars.some((b) => b.key === this.focusKey) ? this.focusKey : 'hybrid');

    // numbers and words
    $('.readout').innerHTML = `<div>physics<strong>${num(w.physics)}</strong></div><div>machine learning<strong>${w.mlSupplied ? num(w.ml) : 'not supplied'}</strong></div><div>hybrid<strong>${num(w.hybrid)}</strong></div><div>class<strong>${w.class}</strong></div>${w.ifMl ? `<div>hybrid if the ML estimate is at its interval ends<strong>${num(w.ifMl.low)} to ${num(w.ifMl.high)}</strong></div>` : ''}`;
    $('.tbl').innerHTML = `<table><thead><tr><th>step</th><th>factor</th><th>before</th><th>after</th></tr></thead><tbody>${
      w.steps.map((s) => `<tr><td>${esc(s.label)}</td><td>${s.factor === null ? '' : fac(s.factor)}</td><td>${s.key === 'base' ? '' : num(s.before)}</td><td>${num(s.after)}</td></tr>`).join('')}<tr><td>physics</td><td></td><td></td><td>${num(w.physics)}</td></tr><tr><td>hybrid</td><td></td><td></td><td>${num(w.hybrid)}</td></tr></tbody></table>`;
    this.dispatchEvent(new CustomEvent('score-waterfall-change', { detail: { name: inp.name, physics: w.physics, ml: w.ml, hybrid: w.hybrid, class: w.class, steps: w.steps }, bubbles: true, composed: true }));
  }
}

if (!customElements.get('score-waterfall')) customElements.define('score-waterfall', ScoreWaterfall);
export { ScoreWaterfall };
