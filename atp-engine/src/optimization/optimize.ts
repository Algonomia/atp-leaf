import {computeAtp, type IAtpInput, type IAtpResult} from '../compute.ts';
import {logger} from '../logger.ts';
import {buildOptimizationCombination, ensureRecordArray, type IDataOutputCombined} from './combination.ts';
import {DEFAULT_WORKERS, EvaluationPool} from './pool.ts';
import {Optimizer} from './optimizer.ts';
import {problemFromRules, selectStart, START_ORDER, startingCandidates, type TStartName} from './problem.ts';
import {updateRulesWithParameters} from './targets.ts';

export interface IOptimizationOptions {
    /** Wall-time limit in seconds (checked after each generation). Default 10. */
    maxTime?: number;
    /** CMA-ES generations, at least 1, after the evaluation of the 4 starting points: 1 is one generation. Default 10000. */
    maxIterations?: number;
    /** Stop when the best value improved by less than this many percent over 10 generations. Default 0.01. */
    improvementThreshold?: number;
    /** A state returned by an earlier run on the same rules: the search continues from it (and seed is ignored). An unreadable state is logged and the search starts afresh. */
    resumeState?: Uint8Array;
    /** Seed of the search, a positive safe integer; without one, every run differs. */
    seed?: number;
    /** Parallel evaluations (worker threads), at most the available parallelism. Default 8. */
    numWorkers?: number;
    signal?: AbortSignal;
}

export type TOptimizationInput = IAtpInput & IOptimizationOptions;

export interface IOptimizationSummary {
    atp_counterpart_entity_segmentations: unknown[];
    atp_tp_methods: unknown[];
    first_quartils: number[];
    third_quartils: number[];
    initial_values: number[];
    optimal_values: number[];
    initial_tax_expense: number;
    optimal_tax_expense: number;
    time_elapsed: number;
    timestamp: string;
    rule_ids: unknown[];
}

export interface IOptimizationResult {
    optimalValues: number[];
    optimalTaxExpense: number;
    initialTaxExpense: number;
    evaluations: number;
    iterations: number;
    stopReason: string;
    summary: IOptimizationSummary;
    /** The search state, to pass back as resumeState. */
    state: Uint8Array;
}

export interface IOptimizationCombinedResult {
    dataWithRules: IAtpResult['dataWithRules'];
    dataOutput: IDataOutputCombined[];
    optimization: IOptimizationResult;
}

function checkNumber(name: string, value: number, isInteger = false): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (isInteger && !Number.isInteger(value))) {
        throw new TypeError(`${name} must be a finite ${isInteger ? 'integer' : 'number'} >= 0, not ${JSON.stringify(value)}`);
    }
    return value;
}

// "YYYY-MM-DD HH:MM:SS", local time.
function timestamp(date = new Date()): string {
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Searches the rules' benchmark targets (each between its rule's quartiles) that minimize the total
 * tax expense, with CMA-ES (compiled to WebAssembly, run in-process). Evaluations run in worker threads.
 */
export async function optimizeAtp(input: TOptimizationInput): Promise<IOptimizationResult> {
    const data = ensureRecordArray(input.data, 'data');
    const rules = ensureRecordArray(input.rules, 'rules');
    const settings = {
        maxTime: checkNumber('maxTime', input.maxTime ?? 10),
        maxIterations: checkNumber('maxIterations', input.maxIterations ?? 10000, true),
        improvementThreshold: input.improvementThreshold ?? 1e-2,
    };
    if (settings.maxIterations < 1) {
        throw new TypeError(`maxIterations must be at least 1, not ${settings.maxIterations}`);
    }
    if (!Number.isFinite(settings.improvementThreshold)) {
        throw new TypeError(`improvementThreshold must be a finite number, not ${JSON.stringify(input.improvementThreshold)}`);
    }
    if (input.seed !== undefined && !(Number.isSafeInteger(input.seed) && input.seed > 0)) {
        throw new TypeError(`seed must be a positive safe integer, not ${JSON.stringify(input.seed)}`);
    }
    input.signal?.throwIfAborted();
    const problem = problemFromRules(rules);
    const candidates = startingCandidates(problem);
    if (problem.incompleteRuleIds.length > 0) {
        logger.warn(`Rules with quartiles but not three benchmark targets: ${JSON.stringify(problem.incompleteRuleIds)}; `
            + 'the middle of their quartiles stands for each missing target in the initial values');
    }
    const pool = new EvaluationPool({data, rules, exchangeRates: input.exchangeRates}, input.numWorkers ?? DEFAULT_WORKERS);
    try {
        const startValues = await pool.evaluate(START_ORDER.map(name => candidates[name]));
        const values = Object.fromEntries(START_ORDER.map((name, i) => [name, startValues[i]])) as Record<TStartName, number>;
        const start = selectStart(values);
        const optimizer = await Optimizer.create(candidates[start], problem.lowerBounds, problem.upperBounds, {
            fbestRef: values[start],
            settings,
            seed: input.seed,
            state: input.resumeState,
            log: message => logger.info(message),
        });
        try {
            let stop = optimizer.stopReason;
            while (stop === undefined) {
                input.signal?.throwIfAborted();
                const generationValues = await pool.evaluate(optimizer.ask());
                input.signal?.throwIfAborted();
                stop = optimizer.tell(generationValues);
            }
            logger.info(stop);
            const result = optimizer.result();
            return {
                optimalValues: result.optimalValues,
                optimalTaxExpense: result.optimalValue,
                initialTaxExpense: values.initial,
                evaluations: result.evaluations,
                iterations: result.iterations,
                stopReason: result.stopReason,
                summary: {
                    atp_counterpart_entity_segmentations: problem.segmentations,
                    atp_tp_methods: problem.tpMethods,
                    first_quartils: problem.firstQuartils,
                    third_quartils: problem.thirdQuartils,
                    initial_values: problem.initialGuess,
                    optimal_values: result.optimalValues,
                    initial_tax_expense: values.initial,
                    optimal_tax_expense: result.optimalValue,
                    time_elapsed: result.timeElapsed,
                    timestamp: timestamp(),
                    rule_ids: problem.ruleIds,
                },
                state: optimizer.state(),
            };
        } finally {
            optimizer.destroy();
        }
    } finally {
        await pool.close();
    }
}

/**
 * optimizeAtp, then the baseline computation combined with the one on the optimal targets: the
 * baseline output gets atp_optimal_sales, _pbt, _tpa and _tax_expense (see buildOptimizationCombination).
 */
export async function optimizeAndCombine(input: TOptimizationInput): Promise<IOptimizationCombinedResult> {
    const data = ensureRecordArray(input.data, 'data');
    const rules = ensureRecordArray(input.rules, 'rules');
    const baseline = computeAtp({data, rules, exchangeRates: input.exchangeRates});
    const optimization = await optimizeAtp({...input, data, rules});
    const {dataWithRulesUpdated, dataOutputCombined} = buildOptimizationCombination(
        data, updateRulesWithParameters(optimization.optimalValues, rules), baseline.dataOutput, input.exchangeRates);
    return {dataWithRules: dataWithRulesUpdated, dataOutput: dataOutputCombined, optimization};
}
