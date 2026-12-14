import {AtpComputation} from './controller/atp-computation.ts';
import {dataParser} from './controller/parsers/data-parser.ts';
import {rulesParser} from './controller/parsers/rules-parser.ts';
import {bestRuleAffectation} from './controller/rules-affectation.ts';
import type {IDataOutput, TDataWithRule} from './interfaces/data.interface.ts';
import {CurrencyChange} from './money/currency-change.ts';
import {exchangesRatesParser} from './money/exchanges-rates.ts';

export interface IAtpInput {
    data: Record<string, unknown>[];
    rules: Record<string, unknown>[];
    exchangeRates?: Record<string, unknown>[];
}

export interface IAtpResult {
    dataWithRules: TDataWithRule[];
    dataOutput: IDataOutput[];
}

/**
 * Parses the input, picks the best rule for each data entry and computes the TPAs and taxes, converting
 * currencies with `exchangeRates`.
 */
export function computeAtp({data, rules, exchangeRates}: IAtpInput): IAtpResult {
    const currencyChange = new CurrencyChange(exchangesRatesParser(exchangeRates));
    const dataWithRules = bestRuleAffectation(dataParser(data), rulesParser(rules));
    const dataOutput = new AtpComputation(dataWithRules, currencyChange).getAtpComputations();
    return {dataWithRules, dataOutput};
}
