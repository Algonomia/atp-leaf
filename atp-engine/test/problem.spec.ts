// Problem extraction, rounding of the targets (half to even), scaling of the start and start selection,
// against the values the former Python optimizer (numpy) gave (test/golden/optimizer, recorded from it).
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {describe, expect, it} from 'vitest';
import {expand, scale} from '../src/optimization/bounds.ts';
import {problemFromRules, selectStart, startingCandidates} from '../src/optimization/problem.ts';
import {isOptimizedRule as isOptimized} from '../src/optimization/targets.ts';

type TRule = Record<string, unknown>;
interface ICase {
    rules: TRule[];
    extract: Record<string, unknown[]>;
    unscale: {scaled: number[]; unscaled_rounded: number[]}[];
    scale_initial?: number[] | {error: string};
}

const golden = new URL('golden/optimizer/', import.meta.url);
const problems = JSON.parse(gunzipSync(readFileSync(new URL('problems.json.gz', golden))).toString('utf8')) as Record<string, ICase>;
const selections = JSON.parse(readFileSync(new URL('selections.json', golden), 'utf8')) as Record<string, string>;
const TARGET_KEYS = ['atp_benchmark_target_below', 'atp_benchmark_target_in', 'atp_benchmark_target_above'];

const valid = Object.keys(problems).filter(name => problems[name].extract.lower_bounds.length > 0).sort();
const empty = Object.keys(problems).filter(name => problems[name].extract.lower_bounds.length === 0).sort();
const isComplete = (rules: TRule[]): boolean =>
    rules.every(rule => TARGET_KEYS.filter(key => key in rule).length === (isOptimized(rule) ? 3 : 0));

it('has every kind of case', () => {
    expect(valid.length).toBeGreaterThan(50);
    expect(empty.length).toBeGreaterThanOrEqual(5);
});

describe.each(valid)('%s', name => {
    const {rules, extract, unscale, scale_initial: scaleInitial} = problems[name];

    it('extracts the problem', () => {
        const problem = problemFromRules(rules);
        expect(problem.lowerBounds).toEqual(extract.lower_bounds);
        expect(problem.upperBounds).toEqual(extract.upper_bounds);
        expect(problem.ruleIds).toEqual(extract.rule_ids);
        expect(problem.firstQuartils).toEqual(extract.first_quartils);
        expect(problem.thirdQuartils).toEqual(extract.third_quartils);
        expect(problem.segmentations).toEqual(extract.atp_counterpart_entity_segmentations);
        expect(problem.tpMethods).toEqual(extract.atp_tp_methods);
        if (isComplete(rules)) {
            expect(problem.initialGuess).toEqual(extract.initial_guess);
        }
    });

    it('rounds the targets as numpy', () => {
        const lower = extract.lower_bounds as number[];
        const upper = extract.upper_bounds as number[];
        for (const {scaled, unscaled_rounded: expected} of unscale) {
            expect(expand(scaled.filter((_, i) => lower[i] !== upper[i]), lower, upper)).toEqual(expected);
        }
        if (Array.isArray(scaleInitial)) {
            // The former optimizer divided by zero for fixed coordinates (null in the capture).
            expect(scale(extract.initial_guess as number[], lower, upper)).toEqual(scaleInitial.map(v => v ?? 0));
        }
    });
});

it.each(empty)('rejects %s: no rule with quartiles', name => {
    expect(() => problemFromRules(problems[name].rules)).toThrow('No rule to optimize');
});

it('selects the start as the former optimizer', () => {
    for (const [values, expected] of Object.entries(selections)) {
        const [initial, lower, upper, mean] = values.slice(1, -1).split(',').map(Number);
        expect(selectStart({initial, lower, upper, mean})).toBe(expected);
    }
});

it('ignores all non-finite starts, with midpoint as a seed if none is eligible', () => {
    expect(selectStart({lower: NaN, upper: -Infinity, mean: Infinity, initial: 9})).toBe('initial');
    expect(selectStart({lower: NaN, upper: -Infinity, mean: Infinity, initial: Infinity})).toBe('mean');
});

it('projects every start onto the feasible grid, including a target outside the quartiles', () => {
    const problem = problemFromRules([{
        atp_benchmark_first_quartil: 0.02004, atp_benchmark_third_quartil: 0.02014, atp_benchmark_target_below: -1,
    }]);
    for (const point of Object.values(startingCandidates(problem))) {
        expect(point).toEqual([0.0201, 0.0201, 0.0201]);
    }
});
