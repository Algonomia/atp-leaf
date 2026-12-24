// Parity gate: on every input in inputs/, each engine path must give exactly the output the engine gave
// before the migration (reference/, recorded with the former code and toolchain), byte for byte, errors
// included. Outputs are serialized as the HTTP layer sends them (JSON.stringify, MoneyType.toJSON).
//   parseData, parseRules, affectation, atpComputation   the HTTP routes
//   evaluations    one optimizer evaluation per target vector: the output as it was printed for Python,
//                  and the objective (sumTaxExpenses) against the value the former Python code computed
//   combinations   the optimization route's final step, for each target vector
// Exceptions are pinned below for zero denominators, missing rates and currency conversion.
// Vectors the old optimizer mapped to different rules are checked against explicit rule assignments.
// Inputs are the spec fixtures, parser error cases and seeded synthetic groups: no customer data.
import {readdirSync, readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {describe, expect, it} from 'vitest';
import {
    AtpComputation,
    CurrencyChange,
    TaxAllocationError,
    bestRuleAffectation,
    buildOptimizationCombination,
    computeAtp,
    dataParser,
    evaluateTargets,
    exchangesRatesParser,
    rulesAffectation,
    rulesParser,
    setLogger,
    sumTaxExpenses,
    updateRulesWithParameters,
} from '../../src/index.ts';

type TRecord = Record<string, unknown>;

interface IInput {
    data: TRecord[];
    rules: TRecord[];
    exchangeRates: TRecord[];
    targets: number[][];
}

interface IReference {
    parseData: string;
    parseRules: string;
    affectation: string;
    atpComputation: string;
    evaluations: ({stdout: string} | {error: string; paths?: string[]})[];
    combinations: string[];
}

const here = new URL('./', import.meta.url);
const read = <T>(path: string): T => JSON.parse(gunzipSync(readFileSync(new URL(path, here))).toString('utf8')) as T;
const cases = readdirSync(new URL('inputs/', here)).filter(file => file.endsWith('.json.gz'))
    .map(file => file.slice(0, -'.json.gz'.length)).sort();
const pythonSums = read<Record<string, (number | null)[]>>('reference/python-sums.json.gz');
const sumCases = read<{input: TRecord[]; sum: number}[]>('reference/python-sum-cases.json.gz');

setLogger({info: () => undefined, warn: () => undefined, error: () => undefined});

// Toolchain differences in error messages of malformed inputs:
// mathjs 15 lists bigint among bignumber()'s argument types, and a TypeError message quotes a variable
// that the former framework bundle had minified to "r".
const KNOWN_DEVIATIONS: [RegExp, string][] = [
    [/(Unexpected type of argument in function \w+ \(expected: [^)]*?)bigint or /g, '$1'],
    [/money\.amount\.equals is not a function/g, 'r.amount.equals is not a function'],
];

function normalized(text: string): string {
    return KNOWN_DEVIATIONS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

// As the recorder did: inputs go through a JSON round trip (as they did through HTTP and files).
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function errorOf(e: unknown): TRecord {
    if (e instanceof Error && e.name === 'ZodError' && 'issues' in e && Array.isArray(e.issues)) {
        return {error: 'ZodError', paths: e.issues.map((issue: {path: PropertyKey[]}) => issue.path.join('.'))};
    }
    return {error: e instanceof Error ? e.message : String(e)};
}

// The former mapping: each target key present in a rule, rule after rule, until the vector runs out.
function formerUpdate(parameters: number[], rules: TRecord[]): TRecord[] {
    let paramIndex = 0;
    return rules.map(rule => {
        const updated = {...rule};
        for (const key of ['atp_benchmark_target_below', 'atp_benchmark_target_in', 'atp_benchmark_target_above']) {
            if (paramIndex < parameters.length && Object.hasOwn(updated, key)) {
                updated[key] = parameters[paramIndex++];
            }
        }
        return updated;
    });
}

function isSameMapping(targets: number[], rules: TRecord[]): boolean {
    try {
        return JSON.stringify(updateRulesWithParameters(targets, rules)) === JSON.stringify(formerUpdate(targets, rules));
    } catch {
        return false;
    }
}

// Target vectors the new mapping places differently, all in the cases whose rules are inconsistent (a rule
// with quartiles but not three targets, or targets without quartiles); every other vector is compared.
const remapped = {wrongLength: 0, invalidInput: 0, rateConflict: 0, scored: 0};

// Keep the pre-migration captures intact. Pin only the amounts affected by zero denominators,
// a missing final rate or a previously unconverted first operand in a mixed-currency total.
const corrections: Record<string, [index: number, tax?: number, closing?: number, period?: number][]> = {
    'gen-c1-n2': [[0, 597.95 * 0.2248, 3802.21, 0]],
    'gen-c4-n2': [[0, 2117.92, 0, -5733.18]],
    'gen-method-royalty-plain': [[3, 5855.54, 0, -9729.78], [4, 0, 3557.03, -2469.19]],
    'gen-method-tnmm-roa-plain': [[1, -1432.85, -1845.34, -3560.69254], [4, 0, 6718.5, -366.81868]],
    'gen-method-tnmm-roc': [[2, 0, 0, 0], [5, 9423.93, -3277.25, 0]],
    'gen-method-tnmm-roce': [[4, 1264.02, 0, -2453.68]],
    'gen-large-plain': [[3, 767.4682729959475], [10, 5120.242487770281], [32, 8687.0242564337], [38, 8759.437366701466]],
    // FX conversion of the running taxpayer balances (including loss carryforwards).
    'gen-method-tnmm-ros': [[2, undefined, undefined, -7922.456847245455], [4, 4433, 0, -2808.36388]],
    'gen-method-tnmm-ros-single': [[0, 1220.28002284, -6291.903690909091]],
    'gen-c6-n14': [
        [1, undefined, undefined, -5179.453050804301], [2, 144861.41448222037, 129.36243822857406, 0],
        [3, undefined, undefined, -191.47674442442909], [6, 47338.95984503471, -169717.90767782586, 0],
        [7, undefined, undefined, -1755.8574047712698], [11, -39929.69019167274, 152993.83769870206, 0],
    ],
    'gen-large-single': [
        [1, -112.21610477456647, 0, 687366.1910569314], [3, 3176.3549291782583, -1675.76, -1725978.2826510454],
        [18, 570.7913700864, 8580.36, -558336.7039140888], [28, -63.07017531089184, 6590.39, 386328.7382843317],
    ],
};

function corrected(name: string, text: string): string {
    if (!corrections[name]) {
        return text;
    }
    type TRow = Record<string, {amount: number}>;
    const result = JSON.parse(text) as {dataOutput: TRow[]} | TRow[];
    const rows = Array.isArray(result) ? result : result.dataOutput;
    for (const [i, tax, closing, period] of corrections[name]) {
        const row = rows[i];
        if (tax !== undefined) {
            row.atp_tax_expenses.amount = tax;
        }
        if (tax !== undefined && row.atp_optimal_tax_expense) {
            row.atp_optimal_tax_expense.amount = tax;
        }
        if (closing !== undefined) {
            row.atp_tax_losses_carryforward_n.amount = closing;
        }
        if (period !== undefined) {
            row.atp_taxes_losses_generated_consumed.amount = period;
        }
    }
    return JSON.stringify(result, null, Array.isArray(result) ? 2 : undefined);
}

// Old results contained nulls or used a rate chosen by row order at a zero denominator.
const conflicts: Record<string, string> = {
    'gen-method-royalty-single': 'TP-EUR-1', // rate validation now precedes the missing FX error
    'gen-c1-n9': 'TP-EUR-1', 'gen-c7-n14': 'TP-USD-0', 'gen-c8-n14': 'TP-GBP-0',
    'gen-method-tnmm-roa-single': 'TP-EUR-0', 'gen-method-tnmm-roce-plain': 'TP-X-1',
    'gen-method-tnmm-rocogs-plain': 'TP-X-0', 'gen-method-tnmm-rocogs-single': 'TP-EUR-0',
    'gen-method-tnmm-rocogs': 'TP-EUR-1', 'gen-method-tnmm-rooe-plain': 'TP-X-1',
    'gen-method-tnmm-rooe-single': 'TP-EUR-1', 'gen-method-tnmm-rooe': 'TP-USD-0',
    'gen-method-tnmm-roogs-single': 'TP-EUR-1', 'gen-method-tnmm-ros-plain': 'TP-X-0',
};

// Verify both the target mapping and the resulting score independently of the optimizer.
function checkRemapped(input: IInput, targets: number[]): void {
    const expected = clone(input.rules);
    const bounded = expected.filter(r => 'atp_benchmark_first_quartil' in r && 'atp_benchmark_third_quartil' in r);
    if (targets.length !== 3 * bounded.length) {
        remapped.wrongLength++;
        expect(() => evaluateTargets(input, targets)).toThrow(/targets for .* rules with quartiles/);
        return;
    }
    bounded.forEach((rule, i) => {
        [rule.atp_benchmark_target_below, rule.atp_benchmark_target_in, rule.atp_benchmark_target_above] = targets.slice(3 * i, 3 * i + 3);
    });
    expect(updateRulesWithParameters(targets, input.rules)).toEqual(expected);
    let rows;
    try {
        rows = computeAtp({...input, rules: expected}).dataOutput;
    } catch (error) {
        if (error instanceof TaxAllocationError) {
            remapped.rateConflict++;
            expect(error.message).toMatch(/^Conflicting tax rates for taxpayer/);
            expect(evaluateTargets(input, targets)).toBe(Infinity);
        } else {
            remapped.invalidInput++;
            expect(() => evaluateTargets(input, targets)).toThrow((error as Error).message);
        }
        return;
    }
    // The mixed-unit synthetic cases use one of these two FX tables, with EUR as reporting currency.
    const chained = input.exchangeRates.some(rate => rate.currency_in === 'JPY');
    const inEUR: Record<string, number> = chained
        ? {EUR: 1, USD: 1.08, GBP: 1.08 * 0.79, CHF: 1.08 * 0.79 * 1.12, JPY: 1 / 0.0062}
        : {EUR: 1, USD: 1.1, GBP: 0.85};
    const currencies = new Set(rows.map(r => r.atp_tax_expenses?.currency ?? r.local_currency).filter(Boolean));
    const total = rows.reduce((sum, row) => {
        const money = row.atp_tax_expenses;
        const currency = money?.currency ?? row.local_currency;
        return sum + (money?.amount.toNumber() ?? 0) * (currency && currencies.size > 1 ? inEUR[currency] : 1);
    }, 0);
    expect(evaluateTargets(input, targets)).toBeCloseTo(total, 6);
    remapped.scored++;
}

function run(compute: () => unknown): string {
    try {
        return JSON.stringify(compute());
    } catch (e) {
        return normalized(JSON.stringify(errorOf(e)));
    }
}

it('covers the recorded cases', () => {
    expect(cases.length).toBeGreaterThan(80);
    expect(Object.keys(pythonSums).sort()).toEqual(cases);
});

it('counts distinct rows, rejects null amounts, and sums before rounding to double precision', () => {
    expect(sumCases.map(({input}) => sumTaxExpenses(input))).toEqual([0, 3, 6, Infinity, 0.6, 1]);
});

describe.each(cases)('%s', name => {
    const input = read<IInput>(`inputs/${name}.json.gz`);
    const reference = read<IReference>(`reference/${name}.json.gz`);

    it('parseData', () => {
        expect(run(() => dataParser(clone(input.data)))).toBe(reference.parseData);
    });

    it('parseRules', () => {
        expect(run(() => rulesParser(clone(input.rules)))).toBe(reference.parseRules);
    });

    it('affectation', () => {
        expect(run(() => rulesAffectation(dataParser(clone(input.data)), rulesParser(clone(input.rules))))).toBe(reference.affectation);
    });

    it('atpComputation', () => {
        if (conflicts[name]) {
            expect(() => computeAtp(input)).toThrow(`Conflicting tax rates for taxpayer ${conflicts[name]}:`);
            return;
        }
        expect(run(() => computeAtp({data: clone(input.data), rules: clone(input.rules), exchangeRates: clone(input.exchangeRates)})))
            .toBe(corrected(name, reference.atpComputation));
    });

    it('evaluations', () => {
        input.targets.forEach((targets, i) => {
            if (!isSameMapping(targets, input.rules)) {
                checkRemapped(input, targets);
                return;
            }
            const expected = reference.evaluations[i];
            let actual: TRecord;
            try {
                const currencyChange = new CurrencyChange(exchangesRatesParser(clone(input.exchangeRates)));
                const rules = updateRulesWithParameters(targets, clone(input.rules));
                const dataOutput = new AtpComputation(bestRuleAffectation(dataParser(clone(input.data)), rulesParser(rules)), currencyChange).getAtpComputations();
                actual = {stdout: JSON.stringify(dataOutput, null, 2)};
            } catch (e) {
                actual = JSON.parse(normalized(JSON.stringify(errorOf(e)))) as TRecord;
            }
            expect(actual).toEqual('stdout' in expected ? {stdout: corrected(name, expected.stdout)} : expected);
            const pythonSum = pythonSums[name][i];
            if (pythonSum === null) {
                expect(() => evaluateTargets({data: clone(input.data), rules: clone(input.rules), exchangeRates: clone(input.exchangeRates)}, targets)).toThrow();
            } else {
                let expectedTotal = pythonSum;
                if (name === 'gen-c1-n2' || name === 'gen-c4-n2') {
                    expectedTotal += name === 'gen-c1-n2' ? 597.95 * 0.2248 : 2117.92;
                } else if (name === 'gen-c2-n2' && 'stdout' in expected) {
                    const [gbp, eur] = JSON.parse(expected.stdout);
                    expectedTotal = gbp.atp_tax_expenses.amount * 0.85 + eur.atp_tax_expenses.amount;
                }
                expect(evaluateTargets(input, targets)).toBeCloseTo(expectedTotal, 7);
            }
        });
    });

    it('combinations', () => {
        input.targets.forEach((targets, i) => {
            if (!isSameMapping(targets, input.rules)) {
                return;
            }
            expect(run(() => {
                const exchangeRates = clone(input.exchangeRates);
                const rulesInput = clone(input.rules);
                const dataInput = clone(input.data);
                const baseline = new AtpComputation(bestRuleAffectation(dataParser(dataInput), rulesParser(rulesInput)),
                    new CurrencyChange(exchangesRatesParser(exchangeRates))).getAtpComputations();
                const {dataWithRulesUpdated, dataOutputCombined} = buildOptimizationCombination(dataInput, updateRulesWithParameters(targets, rulesInput), baseline, exchangeRates);
                return {dataWithRules: dataWithRulesUpdated, dataOutput: dataOutputCombined};
            })).toBe(corrected(name, reference.combinations[i]));
        });
    });
});

it('checks the expected outcome categories for all 291 remapped vectors', () => {
    expect(remapped).toEqual({wrongLength: 55, invalidInput: 100, rateConflict: 53, scored: 83});
});
