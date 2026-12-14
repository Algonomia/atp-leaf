// optimizeAtp end to end: the CMA-ES search asks, the worker pool evaluates. Seeded runs are reproducible.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {beforeAll, describe, expect, it} from 'vitest';
import {
    buildOptimizationCombination,
    computeAtp,
    evaluateTargets,
    optimizeAndCombine,
    optimizeAtp,
    setLogger,
    updateRulesWithParameters,
    type IAtpInput,
    type IOptimizationResult,
} from '../src/index.ts';
import {EvaluationPool} from '../src/optimization/pool.ts';

const golden = (name: string): IAtpInput => {
    const {data, rules, exchangeRates} = JSON.parse(gunzipSync(readFileSync(new URL(`golden/inputs/${name}.json.gz`, import.meta.url))).toString('utf8')) as IAtpInput;
    return {data, rules, exchangeRates};
};

// 5 entities, 12 targets, three currencies; and one whose evaluations fail (a missing exchange rate).
const INPUT = golden('gen-c6-n5');
const FAILING = golden('gen-c3-n5');
// A negative improvement threshold never stalls: runs stop at the iteration limit.
const SETTINGS = {maxTime: 60, maxIterations: 15, improvementThreshold: -1, seed: 42};

const comparable = ({summary, state: _state, ...rest}: IOptimizationResult): unknown => {
    const {time_elapsed: _time, timestamp: _timestamp, ...stable} = summary;
    return {...rest, summary: stable};
};

const messages: string[] = [];
let onMessage: (message: string) => void = () => undefined;
beforeAll(() => {
    const log = (message: string): void => {
        messages.push(message);
        onMessage(message);
    };
    setLogger({info: log, warn: log, error: () => undefined});
});

describe('optimizeAtp', () => {
    let first: IOptimizationResult;

    beforeAll(async () => {
        first = await optimizeAtp({...INPUT, ...SETTINGS});
    });

    it('finds targets within the quartiles that do not increase the tax expense', () => {
        expect(first.optimalValues).toHaveLength(12);
        const lower = first.summary.first_quartils.flatMap(q => [q, q, q]);
        const upper = first.summary.third_quartils.flatMap(q => [q, q, q]);
        first.optimalValues.forEach((value, i) => {
            expect(value).toBeGreaterThanOrEqual(lower[i]);
            expect(value).toBeLessThanOrEqual(upper[i]);
            expect(Math.round(value * 1e4) / 1e4).toBe(value);
        });
        expect(first.optimalTaxExpense).toBeLessThanOrEqual(first.initialTaxExpense);
        // The value reported is the value of the targets reported.
        expect(evaluateTargets(INPUT, first.optimalValues)).toBe(first.optimalTaxExpense);
        // maxIterations counts CMA-ES generations, the 4 starting points evaluated before excluded.
        expect(first.iterations).toBe(15);
        expect(first.stopReason).toBe('Stopping early: iteration limit reached (15 iterations)');
        expect(messages.some(message => message.startsWith('Iteration 14, Best result so far: '))).toBe(true);
        expect(messages.some(message => message.startsWith('Iteration 15,'))).toBe(false);
    });

    it('is reproducible with a seed, whatever the number of workers', async () => {
        const again = await optimizeAtp({...INPUT, ...SETTINGS, numWorkers: 1});
        expect(comparable(again)).toEqual(comparable(first));
    });

    it('runs concurrent optimizations independently', async () => {
        const [a, b] = await Promise.all([optimizeAtp({...INPUT, ...SETTINGS}), optimizeAtp({...INPUT, ...SETTINGS, seed: 7})]);
        expect(comparable(a)).toEqual(comparable(first));
        expect(comparable(b)).toEqual(comparable(await optimizeAtp({...INPUT, ...SETTINGS, seed: 7})));
    });

    it('resumes from a returned state', async () => {
        const resumed = await optimizeAtp({...INPUT, ...SETTINGS, maxIterations: 2, resumeState: first.state});
        expect(resumed.iterations).toBe(first.iterations + 2);
        expect(resumed.evaluations).toBeGreaterThan(first.evaluations);
        expect(resumed.optimalTaxExpense).toBeLessThanOrEqual(first.optimalTaxExpense);
        // The resumed search is the same, whatever the seed.
        const again = await optimizeAtp({...INPUT, ...SETTINGS, seed: 5, maxIterations: 2, resumeState: first.state});
        expect(comparable(again)).toEqual(comparable(resumed));
    });

    it('starts afresh from an unreadable state', async () => {
        const fresh = await optimizeAtp({...INPUT, ...SETTINGS, maxIterations: 1, resumeState: new Uint8Array([1, 2, 3])});
        expect(fresh.iterations).toBe(1);
        expect(messages.some(message => message.startsWith('Cannot resume the previous optimization'))).toBe(true);
    });

    it('optimizes each rule with quartiles, even one missing a target', async () => {
        const rules = structuredClone(INPUT.rules) as Record<string, unknown>[];
        const index = rules.findIndex(rule => 'atp_benchmark_first_quartil' in rule && 'atp_benchmark_third_quartil' in rule);
        const {atp_benchmark_target_above: _above, ...incomplete} = rules[index];
        rules[index] = incomplete;
        const result = await optimizeAtp({...INPUT, rules, ...SETTINGS, maxIterations: 1});
        const first = Number(incomplete.atp_benchmark_first_quartil);
        const third = Number(incomplete.atp_benchmark_third_quartil);
        expect(result.optimalValues).toHaveLength(12);
        expect(result.summary.initial_values.slice(3 * index, 3 * index + 3)).toEqual(
            [incomplete.atp_benchmark_target_below, incomplete.atp_benchmark_target_in, (first + third) / 2]);
        expect(messages.some(message => message.startsWith('Rules with quartiles but not three benchmark targets: '))).toBe(true);
        expect(evaluateTargets({...INPUT, rules}, result.optimalValues)).toBe(result.optimalTaxExpense);
    });

    it('fills the summary as the former optimizer did', () => {
        expect(Object.keys(first.summary)).toEqual([
            'atp_counterpart_entity_segmentations', 'atp_tp_methods', 'first_quartils', 'third_quartils', 'initial_values',
            'optimal_values', 'initial_tax_expense', 'optimal_tax_expense', 'time_elapsed', 'timestamp', 'rule_ids',
        ]);
        expect(first.summary.initial_values).toEqual(INPUT.rules.flatMap(rule =>
            'atp_benchmark_target_below' in rule && 'atp_benchmark_target_in' in rule && 'atp_benchmark_target_above' in rule
                ? [rule.atp_benchmark_target_below, rule.atp_benchmark_target_in, rule.atp_benchmark_target_above] : []));
        expect(first.summary.timestamp).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    });
});

describe('updateRulesWithParameters', () => {
    const quartiles = (first: number, third: number): Record<string, number> =>
        ({atp_benchmark_first_quartil: first, atp_benchmark_third_quartil: third});
    const targets = (below: number, inside: number, above: number): Record<string, number> =>
        ({atp_benchmark_target_below: below, atp_benchmark_target_in: inside, atp_benchmark_target_above: above});

    it('gives each rule with quartiles its own three targets, and leaves the others', () => {
        const rules = [
            {id: 'r1', ...quartiles(0.02, 0.08), ...targets(0.03, 0.05, 0.07)},
            {id: 'r2', ...targets(0.1, 0.1, 0.1)},
            {id: 'r3', ...quartiles(0.04, 0.1), atp_benchmark_target_in: 0.06},
        ];
        const before = structuredClone(rules);
        expect(updateRulesWithParameters([0.021, 0.051, 0.079, 0.041, 0.061, 0.099], rules)).toEqual([
            {id: 'r1', ...quartiles(0.02, 0.08), ...targets(0.021, 0.051, 0.079)},
            {id: 'r2', ...targets(0.1, 0.1, 0.1)},
            {id: 'r3', ...quartiles(0.04, 0.1), ...targets(0.041, 0.061, 0.099)},
        ]);
        expect(rules).toEqual(before);
    });

    it('needs three targets per rule with quartiles', () => {
        expect(() => updateRulesWithParameters([0.1, 0.2], [{...quartiles(0, 1)}]))
            .toThrow('2 targets for 1 rules with quartiles (3 targets each)');
    });
});

describe('optimizeAndCombine', () => {
    it('adds the optimal values to the baseline output', async () => {
        const combined = await optimizeAndCombine({...INPUT, ...SETTINGS, maxIterations: 3});
        const baseline = computeAtp(INPUT);
        const expected = buildOptimizationCombination(INPUT.data, updateRulesWithParameters(combined.optimization.optimalValues, INPUT.rules), baseline.dataOutput, INPUT.exchangeRates);
        expect(JSON.stringify({dataWithRules: combined.dataWithRules, dataOutput: combined.dataOutput}))
            .toBe(JSON.stringify({dataWithRules: expected.dataWithRulesUpdated, dataOutput: expected.dataOutputCombined}));
        expect(combined.dataOutput.some(entry => entry.atp_optimal_tax_expense !== undefined)).toBe(true);
    });
});

describe('failures', () => {
    it('rejects with the evaluation error', async () => {
        await expect(optimizeAtp({...FAILING, ...SETTINGS})).rejects.toThrow(/^Missing rate for moneys/);
    });

    it('leaves non-finite tax expenses out of the objective, as the former optimizer did', async () => {
        // Every computation of gen-c1-n2 gives a non-finite tax expense, whatever the targets (see the golden gate).
        const input = golden('gen-c1-n2');
        const result = await optimizeAtp({...input, ...SETTINGS, maxIterations: 2});
        expect(Number.isFinite(result.optimalTaxExpense)).toBe(true);
        expect(evaluateTargets(input, result.optimalValues)).toBe(result.optimalTaxExpense);
    });

    it('rejects invalid settings before any work', async () => {
        await expect(optimizeAtp({...INPUT, maxTime: Number.NaN})).rejects.toThrow('maxTime must be a finite number');
        await expect(optimizeAtp({...INPUT, maxIterations: 1.5})).rejects.toThrow('maxIterations must be a finite integer');
        await expect(optimizeAtp({...INPUT, maxIterations: 0})).rejects.toThrow('maxIterations must be at least 1');
        await expect(optimizeAtp({...INPUT, seed: 0})).rejects.toThrow('seed must be a positive safe integer');
        await expect(optimizeAtp({...INPUT, data: {} as unknown as IAtpInput['data']})).rejects.toThrow('data must be an array of objects');
    });

    it('stops when aborted', async () => {
        const controller = new AbortController();
        const from = messages.length;
        onMessage = message => {
            if (message.startsWith('Iteration 1,')) {
                controller.abort(new Error('client went away'));
            }
        };
        try {
            await expect(optimizeAtp({...INPUT, ...SETTINGS, maxIterations: 1000, signal: controller.signal})).rejects.toThrow('client went away');
            expect(messages.slice(from).some(message => message.startsWith('Iteration 2,'))).toBe(false);
        } finally {
            onMessage = () => undefined;
        }
    });

    it('rejects pending evaluations when the pool closes', async () => {
        const pool = new EvaluationPool(INPUT, 2);
        const pending = expect(pool.evaluate([[0.1, 0.1, 0.1]])).rejects.toThrow('Evaluation pool closed');
        await pool.close();
        await pending;
        await expect(pool.evaluate([[0.1]])).rejects.toThrow('Evaluation pool closed');
    });
});
