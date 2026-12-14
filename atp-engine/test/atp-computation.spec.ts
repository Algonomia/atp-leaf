import {describe, expect, it} from 'vitest';
import {AtpComputation} from '../src/controller/atp-computation.ts';
import {dataParser} from '../src/controller/parsers/data-parser.ts';
import {rulesParser} from '../src/controller/parsers/rules-parser.ts';
import {bestRuleAffectation} from '../src/controller/rules-affectation.ts';
import {CurrencyChange} from '../src/money/currency-change.ts';
import dataJson from './fixtures/data.json' with {type: 'json'};
import dataJsonSpecs from './fixtures/data-specs.json' with {type: 'json'};
import rulesJson from './fixtures/rules.json' with {type: 'json'};
import rulesJsonSpecs from './fixtures/rules-specs.json' with {type: 'json'};

// The fixtures' rules say "ROS", which the parser rejects: the TP method is "TNMM ROS".
const withMethod = (rules: Record<string, unknown>[]): Record<string, unknown>[] =>
    rules.map(rule => ({...rule, atp_tp_method: 'TNMM ROS'}));

describe('ATP computation', () => {
    it('rejects an unknown TP method', () => {
        expect(() => rulesParser(rulesJson)).toThrow();
    });

    it('parses json rules', () => {
        expect(rulesParser(withMethod(rulesJson))).toHaveLength(1);
    });

    it('parses json data', () => {
        expect(dataParser(dataJson)).toHaveLength(2);
    });

    it('gets the best matching rules for data', () => {
        const bestMatching = bestRuleAffectation(dataParser(dataJson), rulesParser(withMethod(rulesJson)));
        expect(bestMatching).toHaveLength(2);
        expect(bestMatching.map(([_data, rule]) => rule).filter(rule => rule)).toHaveLength(1);
    });

    it('computes the TPAs', () => {
        const atpComputed = new AtpComputation(bestRuleAffectation(dataParser(dataJson), rulesParser(withMethod(rulesJson))), new CurrencyChange()).getAtpComputations();
        expect(atpComputed).toHaveLength(2);
    });
});

describe('ATP rules matching', () => {
    // Values the engine gave before the migration (test/golden); the spec's former values were stale.
    it('gets the best rules matching', () => {
        const bestMatching = bestRuleAffectation(dataParser(dataJsonSpecs), rulesParser(withMethod(rulesJsonSpecs)));
        expect(bestMatching).toHaveLength(6);
        expect(bestMatching[0][1]?.atp_benchmark_target_below).toEqual(0.9);
        expect(bestMatching[0][1]?.atp_benchmark_target_in).toEqual(0.05);
        expect(bestMatching[0][1]?.atp_benchmark_target_above).toEqual(0.105);
        expect(bestMatching[1][1]?.atp_benchmark_target_below).toEqual(0.6);
        expect(bestMatching[1][1]?.atp_benchmark_target_in).toEqual(0.005);
        expect(bestMatching[1][1]?.atp_benchmark_target_above).toEqual(0.205);
    });
});
