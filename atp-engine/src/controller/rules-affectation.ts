import type {IData, TDataWithRule} from '../interfaces/data.interface.ts';
import type {IRules} from '../interfaces/rules.interface.ts';
import {logger} from '../logger.ts';
import {rulesApplication} from './rules-application.ts';

const DECLARING_SEGMENTATION = 'atp_declaring_entity_segmentation';
const COUNTERPART_SEGMENTATION = 'atp_counterpart_entity_segmentation';

export type TDataWithCompatibleRules = [IData, IRules[]];

/** `value?.toString()` on an input value of unknown type. */
function asText(value: unknown): string | undefined {
    return value === undefined || value === null ? undefined : String(value);
}

function segmentationScore(rule: IRules): number {
    return Object.keys(rule).filter(key => key.startsWith(DECLARING_SEGMENTATION))
        .reduce((score, key) => Math.min(score, Number(key.split('_').pop())), Infinity);
}

/** For each data entry, the rules whose declaring segmentations all match it. Sorts `rules` in place. */
export function rulesAffectation(data: IData[], rules: IRules[]): TDataWithCompatibleRules[] {
    const ret: TDataWithCompatibleRules[] = data.map(d => [d, []]);
    const orderedRules = rules.sort((a, b) => (segmentationScore(a) > segmentationScore(b) ? 1 : -1));
    orderedRules.forEach(rule => {
        const segmentationKeys = Object.keys(rule).filter(key => key.startsWith(DECLARING_SEGMENTATION));
        ret.forEach(entry => {
            if (segmentationKeys.every(segKey => asText(entry[0][segKey]) === asText(rule[segKey]))) {
                entry[1].push(rule);
            }
        });
    });
    return ret;
}

export function bestRuleResolution(dataWithCompatibleRules: TDataWithCompatibleRules[]): TDataWithRule[] {
    return dataWithCompatibleRules.map(([data, rules]) => [data, rulesApplication(rules, data.atp_firm_creation_date)]);
}

export function bestRuleAffectation(data: IData[], rules: IRules[]): TDataWithRule[] {
    return bestRuleResolution(rulesAffectation(data, rules));
}

/** The entry whose declaring segmentations match the rule's counterpart segmentations (the first one). */
export function getCounterpart<T extends IData>(data: T[], rule: IRules): T | undefined {
    const segmentationKeys = [...Object.keys(data), ...Object.keys(rule)].filter(key => key.startsWith(COUNTERPART_SEGMENTATION));
    const matchingCounterparts = data.filter(datum => segmentationKeys.every(segKey =>
        asText(datum[segKey.replace(COUNTERPART_SEGMENTATION, DECLARING_SEGMENTATION)]) === asText(rule[segKey])));
    if (matchingCounterparts.length === 0) {
        logger.error(`No counterpart matching for rule:${String(rule)}`);
    } else if (matchingCounterparts.length > 1) {
        logger.error(`Too many counterparts matching for rule:${String(rule)}`);
    }
    return matchingCounterparts[0];
}
