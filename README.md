# score-waterfall

A web component that shows how a physics-informed hybrid score for the unbound brain-to-plasma ratio Kp,uu is built, step by step: a permeability estimate, the factors that scale it, a plausibility ceiling, and the 60/40 blend with a machine-learning estimate, drawn as a waterfall. Every input can be changed, so it is possible to see which step moves the score and which does not. I wrote it to make the arithmetic of the score visible, including the steps that turn out to matter little.

```html
<score-waterfall src="examples.json"></score-waterfall>

<script type="module" src="https://cdn.jsdelivr.net/gh/mohamedtalaat-gif/score-waterfall@1.0.0/src/score-waterfall.js"></script>
```

The demo in `demo/` draws seven invented examples, one for each thing that can happen to a score. It must be served over HTTP, because modules and `fetch` do not work from `file://`:

```bash
python3 -m http.server 8000   # then open http://localhost:8000/demo/
```

## What it draws

```
physics = min( base x fu_ratio x dlvo_factor x efflux_penalty x lysosome_penalty , 5 )
hybrid  = 0.6 x physics + 0.4 x ml
```

| Step | What it does |
|---|---|
| base | The permeability estimate of Kp,uu. If it is missing, 0.05 is used. |
| fu ratio | The ratio of the unbound fraction in brain to that in plasma, clamped to 0.01 to 10. If it is missing, 1. |
| DLVO | `exp(0.05 x V)` for a negative DLVO total V (in kT) at contact, and 1 otherwise. A missing total counts as 0. |
| efflux | A penalty for the risk label of an efflux pre-screen: HIGH 0.25, MODERATE 0.6, LOW 1, UNKNOWN 0.8. A missing label counts as LOW, a label that is not in the table as UNKNOWN. |
| lysosome | A penalty for the risk label of a lysosomal-trapping estimate: HIGH 0.45, MODERATE 0.75, LOW 1, UNKNOWN 0.85. |
| ceiling | The physics value is cut at 5. |
| blend | 0.6 times the physics value plus 0.4 times the machine-learning estimate. Without an estimate, the physics value stands in for it. |

The class follows from the hybrid value: HIGH from 0.3, MODERATE from 0.1, otherwise LOW. The physics value is rounded to four decimals and the hybrid value to five, as the original calculation does.

The scale is logarithmic by default. The factors multiply, so on a logarithmic scale each is a step of the same kind wherever it falls, and the sizes of the steps add up. On the linear scale the size of a step depends on the order of the steps, which is why the order is fixed. Hover or focus a bar to read what the step does, with its numbers. The bars are focusable, and the chart scrolls sideways on a narrow screen.

## Attributes

| Attribute | Meaning | Default |
|---|---|---|
| `src` | URL of a JSON list of compounds (see below) | none |
| `scale` | `log` or `linear` | `log` |
| `pbpk` | Starting value of the permeability estimate, without `src` | `0.5` |
| `fu` | Starting ratio of unbound fractions | `1.2` |
| `dlvo` | Starting DLVO total, kT | `-0.08` |
| `efflux`, `lysosome` | Starting risk labels | `MODERATE`, `LOW` |
| `ml` | Starting machine-learning estimate | none |
| `theme` | `light` for a light card; dark is the default | dark |

With `src`, the values come from the chosen compound. Colours, font and background come from custom properties: `--sw-bg`, `--sw-text`, `--sw-muted`, `--sw-rule`, `--sw-up`, `--sw-down`, `--sw-ml`, `--sw-total`, `--sw-font`.

## The list of compounds

```json
[
  { "name": "compound A", "pbpk_kpuu": 0.9, "fu_ratio": 1.1, "dlvo_v_total_kT": -0.05,
    "efflux_risk": "LOW", "lyso_risk": "LOW", "kpuu_ml": 0.6, "ci_low": 0.3, "ci_high": 1.0 },
  { "name": "compound B", "pbpk_kpuu": 0.35 }
]
```

Only `name` is required. A value that is missing takes the default given above. `pgp_penalty` and `lyso_penalty` (numbers from 0 to 1) can be given in place of the labels. `ci_low` and `ci_high` are the ends of an interval for the machine-learning estimate; the component shows the hybrid value at both ends, and does not compute an interval of its own for the hybrid value. The file is checked when it loads, and the component prints what is wrong with it (the first three problems) instead of drawing from bad input.

## Script access

```js
const el = document.querySelector('score-waterfall');
el.addEventListener('score-waterfall-change', (e) => console.log(e.detail));
// { name, physics, ml, hybrid, class, steps }
el.set({ kpuu_ml: 0.8, efflux_risk: 'HIGH' });     // the field names of the list above
el.setCompounds([{ name: 'x', pbpk_kpuu: 0.4 }]);
el.getState();                                       // the bars, the results and the class
```

`src/core.js` holds the arithmetic without any DOM, so it runs in Node (`npm install github:mohamedtalaat-gif/score-waterfall#1.0.0`):

```js
import { waterfall, physicsSteps, blend, classify } from 'score-waterfall/core';
waterfall({ pbpk_kpuu: 0.8, fu_ratio: 1.2, efflux_risk: 'HIGH', kpuu_ml: 0.5 }).hybrid;
```

`npm test` runs its tests. They check the arithmetic against reference values for thirteen drugs with four machine-learning values each, and against twelve edge cases (a clamped ratio, the ceiling, missing values, the penalty tables, labels that are not in a table).

## Limits

- The component does not compute the inputs. The permeability estimate, the ratio of unbound fractions, the DLVO total and the two risk labels come from the file or the sliders, and the score is only as good as they are. The class limits, penalty tables, weights and the ceiling are fixed values taken over from the original calculation. This component does not fit or check them. The picture shows how they combine, not whether they are right.
- The blend is a weighted mean of two estimates. It is not a calibrated probability, and the weight of 0.6 for the physics value is a choice.
- The ceiling of 5 is above every value in the reference assay data of the original calculation. It exists so that a rare runaway value of the permeability model cannot dominate the weighted mean.
- The interval shown for the hybrid value is the machine-learning interval carried through the blend with the physics value held fixed. The uncertainty of the physics value is not in it.
- The machine-learning estimate has no meaning without the model behind it. In the demo it is a number typed into the file.
- The class limits of 0.1 and 0.3 are cut points on one scale, not a result of this component.

## Data and credits

The demo examples are invented numbers that show the arithmetic. They are not predictions for any molecule. The reference values in `test/golden.json` are the outputs of the physics modules and of the scoring arithmetic of the Gabr Lab BBB Engine (Gabr Lab, Columbia University), run on thirteen drugs with public structures (caffeine, diazepam, morphine, haloperidol, fluoxetine, imipramine, carbamazepine, loperamide, atenolol, levodopa, phenytoin, dopamine, ibuprofen) and on twelve constructed inputs, with machine-learning values that I chose for the test. They are used only by the tests. The SMILES strings of the drugs are in that file.

The expressions, tables and constants are those of the scoring arithmetic of the Gabr Lab BBB Engine. I checked that the code here reproduces the stored physics value, hybrid value and class for every row of the engine's compound table. The DLVO total that enters the DLVO step is the quantity drawn by [dlvo-curve](https://github.com/mohamedtalaat-gif/dlvo-curve), a separate component of mine.

## Licence

MIT. See `LICENSE`.
