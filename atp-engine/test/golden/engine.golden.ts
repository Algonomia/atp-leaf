// Parity gate: on every input in inputs/, each engine path must give exactly the output the engine gave
// before the migration (reference/, recorded with the former code and toolchain), byte for byte, errors
// included. Outputs are serialized as the HTTP layer sends them (JSON.stringify, MoneyType.toJSON).
//   parseData, parseRules, affectation, atpComputation   the HTTP routes
//   evaluations    one optimizer evaluation per target vector: the output as it was printed for Python,
//                  and the objective (sumTaxExpenses) against the value the former Python code computed
//   combinations   the optimization route's final step, for each target vector
// One intended change: a target vector now goes to the rules having both quartiles (the rules the optimizer
// bounds), three targets each. Where the former mapping (every rule's target keys, in order) put the
// targets elsewhere, the reference does not apply: those vectors are counted (REMAPPED), not compared.
// Inputs are the spec fixtures, parser error cases and seeded synthetic groups: no customer data.
import {readdirSync, readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {describe, expect, it} from 'vitest';
import {
    AtpComputation,
    CurrencyChange,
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

// The only accepted differences, both in error messages of malformed inputs (never in results):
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
const REMAPPED = 291;
let remapped = 0;
// Target vectors whose computation gives a non-finite tax expense (a taxpayer whose PBT change is 0):
// all those of gen-c1-n2 and gen-c4-n2, whatever the targets.
const NON_FINITE = 10;
let nonFinite = 0;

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

it('sums tax expenses as the former Python objective did', () => {
    for (const {input, sum} of sumCases) {
        expect(sumTaxExpenses(input)).toBe(sum);
    }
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
        expect(run(() => computeAtp({data: clone(input.data), rules: clone(input.rules), exchangeRates: clone(input.exchangeRates)})))
            .toBe(reference.atpComputation);
    });

    it('evaluations', () => {
        input.targets.forEach((targets, i) => {
            if (!isSameMapping(targets, input.rules)) {
                remapped++;
                return;
            }
            const expected = reference.evaluations[i];
            let actual: TRecord;
            let isNonFinite = false;
            try {
                const currencyChange = new CurrencyChange(exchangesRatesParser(clone(input.exchangeRates)));
                const rules = updateRulesWithParameters(targets, clone(input.rules));
                const dataOutput = new AtpComputation(bestRuleAffectation(dataParser(clone(input.data)), rulesParser(rules)), currencyChange).getAtpComputations();
                actual = {stdout: JSON.stringify(dataOutput, null, 2)};
                isNonFinite = dataOutput.some(entry => entry.atp_tax_expenses && !entry.atp_tax_expenses.amount.isFinite());
            } catch (e) {
                actual = JSON.parse(normalized(JSON.stringify(errorOf(e)))) as TRecord;
            }
            expect(actual).toEqual(expected);
            const pythonSum = pythonSums[name][i];
            if (isNonFinite) {
                // As the former objective: the non-finite amounts (null in JSON) are left out of the sum.
                nonFinite++;
            }
            if (pythonSum === null) {
                expect(() => evaluateTargets({data: clone(input.data), rules: clone(input.rules), exchangeRates: clone(input.exchangeRates)}, targets)).toThrow();
            } else {
                expect(evaluateTargets({data: clone(input.data), rules: clone(input.rules), exchangeRates: clone(input.exchangeRates)}, targets)).toBe(pythonSum);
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
            })).toBe(reference.combinations[i]);
        });
    });
});

it('places differently only the expected target vectors', () => {
    expect(remapped).toBe(REMAPPED);
});

it('meets a non-finite tax expense only in the expected target vectors', () => {
    expect(nonFinite).toBe(NON_FINITE);
});
