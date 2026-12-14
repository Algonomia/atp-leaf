import {AtpComputation} from '../controller/atp-computation.ts';
import {dataParser} from '../controller/parsers/data-parser.ts';
import {rulesParser} from '../controller/parsers/rules-parser.ts';
import {bestRuleAffectation} from '../controller/rules-affectation.ts';
import type {IDataOutput, TDataWithRule} from '../interfaces/data.interface.ts';
import {CurrencyChange} from '../money/currency-change.ts';
import {exchangesRatesParser} from '../money/exchanges-rates.ts';
import {MoneyType} from '../money/money-type.ts';

type TJsonRecord = Record<string, unknown>;

export interface IDataOutputCombined extends IDataOutput {
    atp_optimal_sales?: MoneyType;
    atp_optimal_pbt?: MoneyType;
    atp_optimal_tpa?: MoneyType;
}

export interface IOptimizationCombination {
    dataWithRulesUpdated: TDataWithRule[];
    dataOutputCombined: IDataOutputCombined[];
}

export function ensureRecordArray(value: unknown, name: string): TJsonRecord[] {
    if (!Array.isArray(value) || value.some(entry => entry === null || typeof entry !== 'object' || Array.isArray(entry))) {
        throw new TypeError(`${name} must be an array of objects`);
    }
    return value as TJsonRecord[];
}

function copyOf(money: MoneyType | undefined): MoneyType | undefined {
    return money ? new MoneyType(money.amount, money.currency) : undefined;
}

/**
 * Computes the data with the updated rules (currencies converted with exchangeRates), and adds its sales,
 * PBT, TPA and tax expense to the baseline output as atp_optimal_* (entries matched by position).
 */
export function buildOptimizationCombination(data: unknown, updatedRules: unknown, baselineOutput: IDataOutput[],
                                             exchangeRates?: Record<string, unknown>[]): IOptimizationCombination {
    const parsedDataInput = ensureRecordArray(data, 'data');
    const parsedRulesInput = ensureRecordArray(updatedRules, 'updatedRules');
    const parsedData = dataParser(parsedDataInput);
    const parsedRules = rulesParser(parsedRulesInput);
    const dataWithRulesUpdated = bestRuleAffectation(parsedData, parsedRules);
    const dataOutputUpdated = new AtpComputation(dataWithRulesUpdated, new CurrencyChange(exchangesRatesParser(exchangeRates))).getAtpComputations();

    const dataOutputCombined = baselineOutput.map((item, index): IDataOutputCombined => {
        const newItem = dataOutputUpdated.at(index);
        if (!newItem) {
            return item;
        }
        return {
            ...item,
            atp_optimal_sales: copyOf(newItem.atp_sales),
            atp_optimal_pbt: copyOf(newItem.atp_pbt),
            atp_optimal_tpa: copyOf(newItem.atp_tpa_adj_amount),
            atp_optimal_tax_expense: copyOf(newItem.atp_tax_expenses),
        };
    });

    return {dataWithRulesUpdated, dataOutputCombined};
}
