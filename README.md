# ATP

ATP (transfer-pricing adjustments): the adjustments that bring each entity's KPI to its benchmark
target, their tax effects per taxpayer, and the search of the targets that minimize the total tax expense.

| Project | What it is |
|---|---|
| [`atp-engine/`](atp-engine) | TypeScript library: parsing of the data and rules, rule matching, TPA and tax computation, and the optimization of the benchmark targets. The optimizer's search (atp-cmaes) runs in-process; its evaluations run in worker threads. |
| [`atp-cmaes/`](atp-cmaes) | The search: CMA-ES with active covariance update on the unit cube, driven one generation at a time (ask / tell), written in C++ on [Eigen](https://eigen.tuxfamily.org) and compiled to WebAssembly (Node and browsers). Only what the ATP optimization needs. |

## Prerequisites

- Node.js 24 (see `.nvmrc`)
- Docker, to compile atp-cmaes in the `emscripten/emsdk` image (or `em++` 4.0.10 on the `PATH`)

```bash
git clone --recursive <repository>
# or, in an existing clone:
git submodule update --init --recursive
```

Dependencies never run install scripts (`ignore-scripts=true` in each project's `.npmrc`).

## atp-cmaes

```bash
cd atp-cmaes
npm ci
npm run build         # dist/atp-cmaes.{mjs,wasm}
npm test              # convergence, reproducibility, exact resume, bounds, termination
```

The build downloads Eigen 5.0.1 (headers, MPL-2.0; see `NOTICE`) into `vendor/eigen`, checked against a pinned
SHA-256, and compiles `src/` with `-ffp-contract=off`: a seeded search gives the same candidates on every machine and in
browsers. Each search has its own random generator, and `state()` resumes it exactly.

## atp-engine

```bash
cd atp-engine
npm run build:deps    # atp-cmaes (the engine depends on it as file:../atp-cmaes)
npm ci
npm run typecheck
npm run build
npm test              # specs: the optimizer and the optimization end to end
npm run test:golden   # pre-migration references with explicit corrections and target mapping checks
```

```ts
import {computeAtp, optimizeAndCombine, optimizeAtp} from "@algonomia/atp-engine";

// data: entities (amounts, segmentations), rules: TP method, quartiles, targets..., exchangeRates: currency_in, currency_out, rate
const {dataWithRules, dataOutput} = computeAtp({data, rules, exchangeRates});

// Targets between each rule's quartiles that minimize the total tax expense. Seeded runs are reproducible;
// pass the returned state (bytes) as resumeState to continue a search exactly.
const optimization = await optimizeAtp({data, rules, exchangeRates, reportingCurrency: "EUR", maxTime: 10, seed: 1});
// Each rule with both quartiles is optimized: three targets (below, in, above) between its quartiles.
// A missing target starts at the middle of the quartiles; rules without quartiles keep their targets.
optimization.optimalValues;        // the targets, rule by rule (below, in, above)
optimization.optimalTaxExpense;
optimization.initialTaxExpense;   // computation with the original rules, before filling any missing targets
optimization.summary.reporting_currency;

// The computation with the optimal targets, as atp_optimal_* fields of the baseline output.
const combined = await optimizeAndCombine({data, rules, exchangeRates});
```

### Comparing tax totals

Each run compares the original rules and all candidates in the same currency. Set `reportingCurrency` explicitly
when possible. Otherwise the engine uses the common `currency_out` of the exchange rates, then the alphabetically
first local currency, then the first currency code among the input amounts. Without any currency code, the summary
reports `null` and assumes a single common unit. Amounts without a currency use the entity's local currency when
available and the reporting unit otherwise. An exchange rate gives input units per output unit. For example,
`{currency_in: "JPY", currency_out: "EUR", rate: 160}` converts JPY 100 to EUR 0.625. Each call uses its own rates.

The score includes each output row once, including rows without a taxpayer. Missing optional tax inputs are allowed.
A non-finite amount or an ambiguous tax allocation disqualifies a candidate. An invalid baseline, missing exchange
rate or search without a feasible result fails explicitly. Missing original targets appear as `null` in
`summary.initial_values`. The search can only return feasible targets, so an original rule outside the bounds
or missing a target may cost less than the best feasible result.

At zero net TPA, the fiscal calculation uses the taxpayer rate for any loss adjustment. When the net change
including withholding adjustments is zero, the engine attributes tax and withholding directly to originating
rows and shares usable credit in proportion to positive claims. It preserves period losses separately from
changes in closing balances. It raises `TaxAllocationError` if a group residual cannot be allocated or the
fallback requires a single rate and the rules disagree. For ordinary pro-rata calculations conflicting rates
produce a warning and the last defined rate applies. Supply one consistent rate per taxpayer.

### Search behaviour

The four starting points are the supplied targets (midpoint for missing targets), both bounds and their midpoint.
Each start and trial is rounded to a feasible four-decimal value. A coordinate with one feasible value is fixed.
Reversed intervals or intervals with no grid point are rejected. When all targets are fixed the result needs
zero generations. The winner includes the best starting point and any better point from a resumed search.
Checkpoints from a different input or scoring version start a fresh search.

The search stops after `maxTime` seconds, `maxIterations` generations (at least one, excluding starts), ten
generations without more than `improvementThreshold` percent improvement, or a CMA-ES stopping criterion.
The threshold uses the magnitude of the reference value and an absolute tolerance of 1e-12 at zero.
A negative threshold disables that test. The solver learns from unrounded candidates. Ties among a few
leaders can expand the step size, while the flat-fitness stop requires ten successive non-improving generations
with ties through the 75th percentile.

The search can also minimise a different objective.

```ts
import {Optimizer, problemFromRules, startingCandidates} from "@algonomia/atp-engine";

const problem = problemFromRules(rules);
const {initial} = startingCandidates(problem);
const optimizer = await Optimizer.create(initial, problem.lowerBounds, problem.upperBounds,
    {fbestRef: objective(initial), settings: {maxTime: 60, maxIterations: 1000, improvementThreshold: 0.01}, seed: 1});
while (optimizer.stopReason === undefined) {
    optimizer.tell(optimizer.ask().map(objective));   // targets in, values in the same order
}
const {optimalValues, optimalValue} = optimizer.result();
const state = optimizer.state();                       // pass as {state} to Optimizer.create to continue
optimizer.destroy();                                   // frees the search's WebAssembly memory
```

## License

[AGPL-3.0-only](LICENSE).
