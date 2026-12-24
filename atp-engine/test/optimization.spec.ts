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
    problemFromRules,
    startingCandidates,
    sumTaxExpenses,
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

    it('never resumes a score in a different reporting currency', async () => {
        const options = {...INPUT, ...SETTINGS, maxIterations: 1, numWorkers: 1, reportingCurrency: 'USD'};
        const result = await optimizeAtp({...options, resumeState: first.state});
        expect(result.iterations).toBe(1);
        expect(result.summary.reporting_currency).toBe('USD');
        expect(result.initialTaxExpense).toBeCloseTo(first.initialTaxExpense / 1.08, 7);
        expect(result.optimalTaxExpense).toBe(evaluateTargets(options, result.optimalValues));
    });

    it('keeps the lower-quartile winner even after a worse first generation', async () => {
        const lower = startingCandidates(problemFromRules(INPUT.rules)).lower;
        const result = await optimizeAtp({...INPUT, ...SETTINGS, numWorkers: 1, maxIterations: 1});
        expect(result.optimalValues).toEqual(lower);
        expect(result.optimalTaxExpense).toBeCloseTo(12861.241605518151, 7);
    });

    it('treats a rule with equal quartiles as fixed and optimizes the other nine targets', async () => {
        const rules = structuredClone(INPUT.rules);
        rules[0].atp_benchmark_third_quartil = rules[0].atp_benchmark_first_quartil;
        const result = await optimizeAtp({...INPUT, rules, ...SETTINGS, numWorkers: 1, maxIterations: 1});
        expect(result.optimalValues).toHaveLength(12);
        expect(result.optimalValues.slice(0, 3)).toEqual(Array(3).fill(rules[0].atp_benchmark_first_quartil));
        expect(result.evaluations).toBeGreaterThan(0);
        expect(result.optimalTaxExpense).toBe(evaluateTargets({...INPUT, rules}, result.optimalValues));
    });

    it('uses the original rules for the summary, including targets missing from the input', async () => {
        const input = golden('gen-c0-n9');
        const {dataOutput, optimization} = await optimizeAndCombine({...input, ...SETTINGS, numWorkers: 1, maxIterations: 1, seed: 1});
        expect(optimization.initialTaxExpense).toBeCloseTo(29407.8601310617, 7);
        expect(optimization.summary.initial_tax_expense).toBe(sumTaxExpenses(dataOutput));
        expect(optimization.summary.initial_values).toContain(null);
        expect(optimization.summary.reporting_currency).toBe('EUR');
        expect(optimization.initialTaxExpense).not.toBe(evaluateTargets(input, startingCandidates(problemFromRules(input.rules)).initial));
    });

    it('continues past early ties on the four-tick gen-c1-n9 grid with a common taxpayer rate', async () => {
        const input = golden('gen-c1-n9');
        for (const rule of input.rules) {
            if (rule.atp_tax_rate !== undefined) {
                rule.atp_tax_rate = 0.25;
            }
            if (typeof rule.atp_benchmark_first_quartil === 'number' && 'atp_benchmark_third_quartil' in rule) {
                const lower = rule.atp_benchmark_first_quartil;
                rule.atp_benchmark_third_quartil = lower + 0.0004;
                for (const zone of ['below', 'in', 'above']) {
                    rule[`atp_benchmark_target_${zone}`] = lower + 0.0002;
                }
            }
        }
        const result = await optimizeAtp({...input, ...SETTINGS, numWorkers: 1, maxIterations: 5, seed: 4});
        expect(result.iterations).toBe(5);
        expect(result.optimalTaxExpense).toBe(evaluateTargets(input, result.optimalValues));
    });

    it('optimizes each rule with quartiles, even one missing a target', async () => {
        const rules = structuredClone(INPUT.rules) as Record<string, unknown>[];
        const index = rules.findIndex(rule => 'atp_benchmark_first_quartil' in rule && 'atp_benchmark_third_quartil' in rule);
        const {atp_benchmark_target_above: _above, ...incomplete} = rules[index];
        rules[index] = incomplete;
        const result = await optimizeAtp({...INPUT, rules, ...SETTINGS, maxIterations: 1});
        expect(result.optimalValues).toHaveLength(12);
        expect(result.summary.initial_values.slice(3 * index, 3 * index + 3)).toEqual(
            [incomplete.atp_benchmark_target_below, incomplete.atp_benchmark_target_in, null]);
        expect(messages.some(message => message.startsWith('Rules with quartiles but not three benchmark targets: '))).toBe(true);
        expect(evaluateTargets({...INPUT, rules}, result.optimalValues)).toBe(result.optimalTaxExpense);
    });

    it('reports the original targets and reporting currency', () => {
        expect(Object.keys(first.summary)).toEqual([
            'atp_counterpart_entity_segmentations', 'atp_tp_methods', 'first_quartils', 'third_quartils', 'initial_values',
            'optimal_values', 'initial_tax_expense', 'optimal_tax_expense', 'reporting_currency', 'time_elapsed', 'timestamp', 'rule_ids',
        ]);
        expect(first.summary.initial_values).toEqual(INPUT.rules.flatMap(rule =>
            'atp_benchmark_target_below' in rule && 'atp_benchmark_target_in' in rule && 'atp_benchmark_target_above' in rule
                ? [rule.atp_benchmark_target_below, rule.atp_benchmark_target_in, rule.atp_benchmark_target_above] : []));
        expect(first.summary.reporting_currency).toBe('EUR');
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
    it('keeps both taxpayer groups in the large seed-42 search and reconciles every displayed tax amount', async () => {
        const input = golden('gen-large-single');
        const {dataOutput, optimization} = await optimizeAndCombine({
            ...input, ...SETTINGS, maxIterations: 18, numWorkers: 4, maxTime: 90, reportingCurrency: 'EUR',
        });
        expect(optimization.iterations).toBe(18);
        expect(dataOutput).toHaveLength(60);
        const grouped = dataOutput.filter(row => row.atp_taxpayer);
        expect(grouped).toHaveLength(56);
        for (const row of grouped) {
            expect(row.atp_optimal_tax_expense?.amount.isFinite()).toBe(true);
        }
        // Independent conversion of the fixture's direct, inverse and chained rates.
        const toEUR: Record<string, number> = {EUR: 1, USD: 1.08, GBP: 1.08 * 0.79, JPY: 1 / 0.0062};
        const sum = (field: 'atp_tax_expenses' | 'atp_optimal_tax_expense') => dataOutput.reduce((total, row) => {
            const money = row[field];
            return total + (money?.amount.toNumber() ?? 0) * toEUR[money?.currency ?? row.local_currency ?? 'EUR'];
        }, 0);
        expect(optimization.initialTaxExpense).toBeCloseTo(sum('atp_tax_expenses'), 6);
        expect(optimization.optimalTaxExpense).toBeCloseTo(sum('atp_optimal_tax_expense'), 6);
        expect(optimization.optimalTaxExpense).toBeLessThanOrEqual(optimization.initialTaxExpense);
    });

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
    it('penalizes an unallocatable candidate and refuses to publish an invalid baseline', async () => {
        const input = golden('gen-c1-n9');
        expect(evaluateTargets(input, startingCandidates(problemFromRules(input.rules)).lower)).toBe(Infinity);
        await expect(optimizeAtp(input)).rejects.toThrow('Conflicting tax rates for taxpayer TP-EUR-1');
    });

    it('rejects with the evaluation error', async () => {
        await expect(optimizeAtp({...FAILING, ...SETTINGS})).rejects.toThrow(/^Missing rate for moneys/);
    });

    it('counts both entities on a zero net adjustment', async () => {
        const input = golden('gen-c1-n2');
        const result = await optimizeAtp({...input, ...SETTINGS, maxIterations: 2});
        expect(result.optimalTaxExpense).toBeCloseTo(4198.63 + 134.41916, 8);
        expect(evaluateTargets(input, result.optimalValues)).toBe(result.optimalTaxExpense);
    });

    it('rejects invalid settings before any work', async () => {
        await expect(optimizeAtp({...INPUT, maxTime: Number.NaN})).rejects.toThrow('maxTime must be a finite number');
        await expect(optimizeAtp({...INPUT, maxIterations: 1.5})).rejects.toThrow('maxIterations must be a finite integer');
        await expect(optimizeAtp({...INPUT, maxIterations: 0})).rejects.toThrow('maxIterations must be at least 1');
        await expect(optimizeAtp({...INPUT, seed: 0})).rejects.toThrow('seed must be a positive safe integer');
        await expect(optimizeAtp({...INPUT, numWorkers: NaN})).rejects.toThrow('numWorkers must be a positive safe integer');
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
