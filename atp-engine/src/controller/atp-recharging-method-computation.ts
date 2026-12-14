import type {IDataOutput} from '../interfaces/data.interface.ts';
import type {ERechargingMethod, IRules, TRechargingMethods} from '../interfaces/rules.interface.ts';
import {subtract} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import {MoneyType} from '../money/money-type.ts';

/**
 * The recharging method for the sign of the TPA: [above, equal, below] the rule's KPI amount when the
 * rule names one, otherwise the method itself when the three are the same.
 */
export function rechargingMethodComputation(data: IDataOutput, rule: IRules, currencyChange: CurrencyChange): ERechargingMethod | undefined {
    let rechargingMethodToApply: TRechargingMethods | undefined;
    if (data.atp_tpa_adj_amount?.amount.isZero()) {
        rechargingMethodToApply = rule.atp_recharging_method_tpa_null;
    } else if (data.atp_tpa_adj_amount?.amount.isPositive()) {
        rechargingMethodToApply = rule.atp_recharging_method_tpa_positive;
    } else if (data.atp_tpa_adj_amount?.amount.isNegative()) {
        rechargingMethodToApply = rule.atp_recharging_method_tpa_negative;
    }
    if (!rechargingMethodToApply) {
        return undefined;
    }
    const kpiValue = rule.atp_recharging_method_kpi ? data[rule.atp_recharging_method_kpi] : undefined;
    if (kpiValue instanceof MoneyType) {
        const convertedMoney = currencyChange.homogenizeMoney(
            data.local_currency,
            {kpi_value: kpiValue, tpa: data.atp_tpa_adj_amount},
        ).convertedMoney;
        const delta = subtract(convertedMoney.kpi_value.amount, convertedMoney.tpa.amount);
        if (delta.isZero()) {
            return rechargingMethodToApply[1];
        } else if (delta.isPositive()) {
            return rechargingMethodToApply[0];
        }
        return rechargingMethodToApply[2];
    }
    const [first] = rechargingMethodToApply;
    if (rechargingMethodToApply.every(method => method === first)) {
        return first;
    }
    return undefined;
}
