// The optimization problem read from the rules: three variables (targets below, in and above) per rule
// with both quartiles, bounded by its quartiles, and where the search starts.
import {isOptimizedRule, TARGET_KEYS} from './targets.ts';

/** The points evaluated to pick the start; on equal values, the first in this order is taken. */
export const START_ORDER = ['lower', 'upper', 'mean', 'initial'] as const;
export type TStartName = typeof START_ORDER[number];

type TRule = Record<string, unknown>;

export interface IProblem {
    lowerBounds: number[];
    upperBounds: number[];
    /** The rules' own targets (the middle of the quartiles for a missing one). */
    initialGuess: number[];
    ruleIds: unknown[];
    firstQuartils: number[];
    thirdQuartils: number[];
    segmentations: unknown[];
    tpMethods: unknown[];
    /** The rules (ids) with both quartiles but not three numeric targets. */
    incompleteRuleIds: unknown[];
}

const isNumber = (value: unknown): value is number => typeof value === 'number';
// A missing key reads as null, as a JSON round trip would give it.
const read = (rule: TRule, key: string): unknown => (Object.hasOwn(rule, key) ? rule[key] : null);

/** The rules having both quartiles, in order: their quartiles as bounds, their targets as the initial guess. */
export function problemFromRules(rules: TRule[]): IProblem {
    const problem: IProblem = {
        lowerBounds: [], upperBounds: [], initialGuess: [], ruleIds: [], firstQuartils: [], thirdQuartils: [],
        segmentations: [], tpMethods: [], incompleteRuleIds: [],
    };
    for (const rule of rules.filter(isOptimizedRule)) {
        const first = rule.atp_benchmark_first_quartil as number;
        const third = rule.atp_benchmark_third_quartil as number;
        problem.lowerBounds.push(first, first, first);
        problem.upperBounds.push(third, third, third);
        problem.ruleIds.push(read(rule, 'id'));
        problem.firstQuartils.push(first);
        problem.thirdQuartils.push(third);
        problem.segmentations.push(read(rule, 'atp_counterpart_entity_segmentation'));
        problem.tpMethods.push(read(rule, 'atp_tp_method'));
        const targets = TARGET_KEYS.map(key => read(rule, key));
        if (targets.every(isNumber)) {
            problem.initialGuess.push(...targets);
        } else {
            problem.incompleteRuleIds.push(read(rule, 'id'));
            const middle = (Number(first) + Number(third)) / 2;
            problem.initialGuess.push(...targets.map(target => (isNumber(target) ? target : middle)));
        }
    }
    if (problem.lowerBounds.length === 0) {
        throw new Error('No rule to optimize: no rule has both benchmark quartiles');
    }
    return problem;
}

/** The rules' targets, both bounds, and their middle. */
export function startingCandidates(problem: IProblem): Record<TStartName, number[]> {
    return {
        initial: problem.initialGuess,
        lower: problem.lowerBounds,
        upper: problem.upperBounds,
        mean: problem.lowerBounds.map((lower, i) => (lower + problem.upperBounds[i]) / 2),
    };
}

/** The candidate with the lowest value; on equality: lower, then upper, then mean, then initial. */
export function selectStart(values: Record<TStartName, number>): TStartName {
    const min = Math.min(...START_ORDER.map(name => values[name]));
    return START_ORDER.find(name => values[name] === min) ?? 'initial';
}
