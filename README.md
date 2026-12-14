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
npm run test:golden   # parity gate: every output identical to the reference recorded before the migration
```

```ts
import {computeAtp, optimizeAndCombine, optimizeAtp} from "@algonomia/atp-engine";

// data: entities (amounts, segmentations), rules: TP method, quartiles, targets..., exchangeRates: currency_in, currency_out, rate
const {dataWithRules, dataOutput} = computeAtp({data, rules, exchangeRates});

// Targets between each rule's quartiles that minimize the total tax expense. Seeded runs are reproducible;
// pass the returned state (bytes) as resumeState to continue a search exactly.
const optimization = await optimizeAtp({data, rules, exchangeRates, maxTime: 10, seed: 1});
// Each rule with both quartiles is optimized: three targets (below, in, above) between its quartiles.
// A missing target starts at the middle of the quartiles; rules without quartiles keep their targets.
optimization.optimalValues;        // the targets, rule by rule (below, in, above)
optimization.optimalTaxExpense;

// The computation with the optimal targets, as atp_optimal_* fields of the baseline output.
const combined = await optimizeAndCombine({data, rules, exchangeRates});
```

Each call converts currencies with its own `exchangeRates`: there is no shared state, so computations and optimizations can run concurrently.

The search stops after `maxTime` seconds, after `maxIterations` generations (at least 1, after the evaluation of the
4 starting points: the rules' targets, every lower bound, every upper bound, their middle), when the best value has
improved by less than `improvementThreshold` percent over the last 10 generations, or on CMA-ES's own criteria
(`cma: tolfun`, `cma: tolx`...). The search learns from the candidates at full precision; the targets evaluated are
their copies rounded to 4 decimals. Each search has its own random generator, so concurrent searches do not disturb
each other.

The search alone, for another objective:

```ts
import {Optimizer, problemFromRules} from "@algonomia/atp-engine";

const problem = problemFromRules(rules);
const optimizer = await Optimizer.create(problem.initialGuess, problem.lowerBounds, problem.upperBounds,
    {fbestRef: objective(problem.initialGuess), settings: {maxTime: 60, maxIterations: 1000, improvementThreshold: 0.01}, seed: 1});
while (optimizer.stopReason === undefined) {
    optimizer.tell(optimizer.ask().map(objective));   // targets in, values in the same order
}
const {optimalValues, optimalValue} = optimizer.result();
const state = optimizer.state();                       // pass as {state} to Optimizer.create to continue
optimizer.destroy();                                   // frees the search's WebAssembly memory
```

## License

[AGPL-3.0-only](LICENSE).
