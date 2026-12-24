import {
    MAX_ITERATIONS_MULTIPLIER,
    PERCENT_DECREASE_THRESHOLD,
    PERCENT_NUMBER_OF_ITERATIONS,
    SUM_TPA_THRESHOLD,
} from '../constants.ts';
import type {IData, IDataOutput, IDataOutputWHT, TDataWithRule} from '../interfaces/data.interface.ts';
import {ENoTPARuleApplicationModulation, ERuleApplicationModulation, type IRules} from '../interfaces/rules.interface.ts';
import {add, type BigNumber, divide, toNumber} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import type {MoneyType} from '../money/money-type.ts';
import {AtpFiscalComputation, type IDataOutputWithRule} from './atp-fiscal-computation.ts';
import {kpiComputation} from './atp-kpi-computation.ts';
import {rechargingMethodComputation} from './atp-recharging-method-computation.ts';
import {allocateAtZeroPbt, type TTaxShare} from './atp-tax-allocation.ts';
import {computeTPA} from './atp-tpa-computation.ts';
import {updateValues} from './atp-update-values.ts';
import {updateWHT} from './atp-update-wht.ts';
import {getCounterpart} from './rules-affectation.ts';

type TDataOutputWithRule = [IDataOutputWHT, IRules | undefined];
type TDataOutputWithRuleAndCounterpart = [IDataOutputWHT, IRules, IDataOutputWHT | undefined];

interface IKPIAndTarget {
    kpi?: BigNumber;
    target?: number;
    actualRuleApplicationModulation?: ERuleApplicationModulation;
}

/**
 * Applies the rules to the data: TPAs iterated to a fixed point (entities are each other's
 * counterparts), then taxes per taxpayer, then the post-TPA KPI and recharging method.
 */
export class AtpComputation {

    private readonly _currencyChange: CurrencyChange;
    private readonly _atpComputations: IDataOutput[];

    /** currencyChange: the exchange rates of this computation. */
    constructor(dataWithRule: TDataWithRule[], currencyChange: CurrencyChange) {
        this._currencyChange = currencyChange;
        this._atpComputations = this._atpComputation(dataWithRule);
    }

    public getAtpComputations(): IDataOutput[] {
        return this._atpComputations;
    }

    private _atpComputation(dataWithRule: TDataWithRule[]): IDataOutputWHT[] {
        const dataOutputWithRule: TDataOutputWithRule[] = dataWithRule.map(([data, rule]) => {
            const dataOutput: IDataOutputWHT = Object.assign({
                atp_sales: data.atp_before_sales?.copy(),
                atp_pbt: data.atp_before_pbt?.copy(),
                atp_tax_expenses: data.atp_before_tax_expenses?.copy(),
                atp_royalty_paid: data.atp_before_royalty_paid?.copy(),
            }, data);
            return [dataOutput, rule];
        });
        const allOutputs = dataOutputWithRule.map(dataWRule => dataWRule[0]);
        const dataWithRuleAndCounterpart: TDataOutputWithRuleAndCounterpart[] = dataOutputWithRule
            .filter((entry): entry is [IDataOutputWHT, IRules] => entry[1] !== undefined)
            .map(([data, rule]) => [data, rule, getCounterpart(allOutputs, rule)]);
        let remainingIterations = dataWithRule.length * MAX_ITERATIONS_MULTIPLIER;
        let sumTpa = this._iterateComputation(dataWithRuleAndCounterpart);
        let previousSumTpa = Infinity;
        const decreaseThreshold = Math.ceil(PERCENT_DECREASE_THRESHOLD * dataWithRule.length / 100);
        let decreaseRemaining = decreaseThreshold;
        while (remainingIterations > 0 && sumTpa > SUM_TPA_THRESHOLD) {
            if (sumTpa < previousSumTpa) {
                decreaseRemaining--;
            } else {
                if (decreaseRemaining < 1) {
                    remainingIterations = Math.min(remainingIterations, Math.ceil(PERCENT_NUMBER_OF_ITERATIONS * dataWithRule.length / 100));
                } else {
                    decreaseRemaining = decreaseThreshold;
                }
            }
            previousSumTpa = sumTpa;
            remainingIterations--;
            sumTpa = this._iterateComputation(dataWithRuleAndCounterpart);
        }
        const withRules: IDataOutputWithRule[] = dataWithRuleAndCounterpart.map(entry => ({dataOutput: entry[0], rule: entry[1]}));
        this._applyTax(withRules);
        this._setKPIPostTPA(withRules);
        return this._getUniqueData(dataWithRuleAndCounterpart.flatMap(d => (d[2] ? [d[0], d[2]] : [d[0]])));
    }

    // One pass over the rules; returns the sum of |TPA| (the convergence measure).
    private _iterateComputation(dataWithRule: TDataOutputWithRuleAndCounterpart[]): number {
        return dataWithRule.map(([data, rule, counterpart]) => {
            const {kpi, target, actualRuleApplicationModulation} = this._getKPIAndTarget(data, rule);
            if (data !== counterpart && kpi !== undefined) {
                let tpa: MoneyType | undefined = undefined;
                if (target !== undefined) {
                    tpa = computeTPA(data, rule, target, this._currencyChange);
                }
                updateValues(data, counterpart, tpa, kpi, actualRuleApplicationModulation, target, rule, this._currencyChange);
                updateWHT(data, counterpart, tpa, rule, this._currencyChange);
                return tpa?.amount;
            }
            return undefined;
        }).reduce<number>((a, b) => Math.abs(a) + Math.abs(b ? toNumber(b) : 0), 0);
    }

    private _getKPIAndTarget(data: IData, rule: IRules): IKPIAndTarget {
        const kpi = kpiComputation(data, rule, this._currencyChange);
        let target: number | undefined = undefined;
        let actualRuleApplicationModulation: ERuleApplicationModulation | undefined = undefined;
        if (kpi !== undefined) {
            const numKPI = toNumber(kpi);
            if (numKPI < (rule.atp_benchmark_first_quartil ?? 0)) {
                if (rule.atp_rule_application_modulation?.includes(ERuleApplicationModulation.APPLY_IF_INFERIOR)) {
                    target = rule.atp_benchmark_target_below;
                }
                actualRuleApplicationModulation = ERuleApplicationModulation.APPLY_IF_INFERIOR;
            } else if (numKPI > (rule.atp_benchmark_third_quartil ?? 0)) {
                if (rule.atp_rule_application_modulation?.includes(ERuleApplicationModulation.APPLY_IF_SUPERIOR)) {
                    target = rule.atp_benchmark_target_above;
                }
                actualRuleApplicationModulation = ERuleApplicationModulation.APPLY_IF_SUPERIOR;
            } else {
                if (rule.atp_rule_application_modulation?.includes(ERuleApplicationModulation.APPLY_IF_INSIDE)) {
                    target = rule.atp_benchmark_target_in;
                }
                actualRuleApplicationModulation = ERuleApplicationModulation.APPLY_IF_INSIDE;
            }
        }
        return {kpi, target, actualRuleApplicationModulation};
    }

    private _applyTax(dataOutputWithRule: IDataOutputWithRule[]): void {
        const atpFiscalComputations = new AtpFiscalComputation(dataOutputWithRule, this._currencyChange).getATPFiscalComputations();
        atpFiscalComputations.forEach(dataTaxPayer => {
            let zeroPbtShares: TTaxShare[] | undefined;
            dataTaxPayer.from_data_output.forEach((dataOutput, index) => {
                const homogenizeMoney = this._currencyChange.homogenizeMoney(dataOutput.local_currency, {
                    delta_pbt_tp: dataTaxPayer.atp_delta_pbt,
                    delta_pbt_tp_wht_paid: dataTaxPayer.delta_pbt_wht_royalty_paid,
                    delta_pbt_tp_wht_received: dataTaxPayer.delta_pbt_wht_royalty_received,
                    delta_pbt: dataOutput.atp_tpa_adj_amount,
                    delta_pbt_wht_paid: dataOutput.delta_pbt_wht_royalty_paid,
                    delta_pbt_wht_received: dataOutput.delta_pbt_wht_royalty_received,
                });
                const converted = homogenizeMoney.convertedMoney;
                // This entry's share of the taxpayer's PBT change.
                const total = add(converted.delta_pbt_tp.amount, add(converted.delta_pbt_tp_wht_paid.amount, converted.delta_pbt_tp_wht_received.amount));
                let share: TTaxShare;
                if (total.isZero()) {
                    zeroPbtShares ??= allocateAtZeroPbt(dataTaxPayer, this._currencyChange);
                    share = zeroPbtShares[index];
                } else {
                    const key = divide(add(converted.delta_pbt.amount, add(converted.delta_pbt_wht_paid.amount, converted.delta_pbt_wht_received.amount)), total);
                    share = {
                        atp_delta_tax: dataTaxPayer.atp_delta_tax?.weight(key),
                        atp_new_tlcf_n: dataTaxPayer.atp_new_tlcf_n?.weight(key),
                        atp_taxes_losses_generated_consumed: dataTaxPayer.atp_taxes_losses_generated_consumed?.weight(key),
                    };
                }
                dataOutput.atp_pbt = dataOutput.atp_pbt?.add([dataOutput.atp_tpa_adj_amount, dataOutput.delta_pbt_wht_royalty_paid, dataOutput.delta_pbt_wht_royalty_received], {currencyChange: this._currencyChange})
                    ?? dataOutput.atp_tpa_adj_amount?.add([dataOutput.delta_pbt_wht_royalty_paid, dataOutput.delta_pbt_wht_royalty_received], {currencyChange: this._currencyChange});
                dataOutput.atp_tax_expenses = dataOutput.atp_tax_expenses?.add([share.atp_delta_tax], {currencyChange: this._currencyChange})
                    ?? share.atp_delta_tax;
                dataOutput.atp_tax_losses_carryforward_n = dataOutput.atp_tax_losses_carryforward_n?.subtract([share.atp_new_tlcf_n], {currencyChange: this._currencyChange})
                    ?? share.atp_new_tlcf_n?.invert();
                dataOutput.atp_taxes_losses_generated_consumed = share.atp_taxes_losses_generated_consumed;
                dataOutput.atp_wht_paid = dataOutput.delta_wht_royalty_paid;
            });
        });
    }

    private _getDataInputFromOutput(dataOutput: IDataOutput): IData {
        return {
            id: dataOutput.id,
            atp_taxpayer: dataOutput.atp_taxpayer,
            atp_assets: dataOutput.atp_assets?.copy(),
            atp_capital_employed: dataOutput.atp_capital_employed?.copy(),
            atp_before_sales: dataOutput.atp_sales?.copy(),
            atp_og_sales: dataOutput.atp_og_sales?.copy(),
            atp_cogs: dataOutput.atp_cogs?.copy(),
            atp_before_royalty_paid: dataOutput.atp_royalty_paid?.copy(),
            atp_operating_expenses: dataOutput.atp_operating_expenses?.copy(),
            atp_profit_indicator: dataOutput.atp_profit_indicator?.copy(),
            atp_before_pbt: dataOutput.atp_pbt?.copy(),
            atp_before_tax_expenses: dataOutput.atp_tax_expenses?.copy(),
            atp_tax_losses_carryforward_n: dataOutput.atp_tax_losses_carryforward_n?.copy(),
            atp_tax_losses_carryforward_n1: dataOutput.atp_tax_losses_carryforward_n1?.copy(),
            atp_firm_creation_date: dataOutput.atp_firm_creation_date,
            atp_base_royalty: dataOutput.atp_base_royalty?.copy(),
            local_currency: dataOutput.local_currency,
        };
    }

    private _setKPIPostTPA(dataOutputWithRule: IDataOutputWithRule[]): void {
        dataOutputWithRule.forEach(({dataOutput, rule}) => {
            if (rule) {
                dataOutput.atp_kpi_post_tpa_value = kpiComputation(this._getDataInputFromOutput(dataOutput), rule, this._currencyChange)?.toNumber();
                dataOutput.atp_actual_recharging_method = rechargingMethodComputation(dataOutput, rule, this._currencyChange);
            }
        });
    }

    private _getUniqueData(dataOutputs: IDataOutputWHT[]): IDataOutputWHT[] {
        const uniqueDataOutputs = [...new Set(dataOutputs)];
        uniqueDataOutputs.forEach(dataOutput => {
            dataOutput.atp_actual_rule_application_modulation = dataOutput.atp_actual_rule_application_modulation ?? ENoTPARuleApplicationModulation.NO_TPA;
        });
        return uniqueDataOutputs;
    }

}
