import type {IData} from '../interfaces/data.interface.ts';
import {ETPMethod, type IRules} from '../interfaces/rules.interface.ts';
import {type BigNumber, divide, subtract} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import type {MoneyType} from '../money/money-type.ts';

/** The KPI of the rule's TP method: profit indicator over its base (undefined when the base is 0). */
export function kpiComputation(data: IData, rule: IRules, currencyChange: CurrencyChange): BigNumber | undefined {
    switch (rule.atp_tp_method) {
        case ETPMethod.TNMM_ROA:
            return ratio(data, data.atp_assets, currencyChange);
        case ETPMethod.TNMM_ROCE:
            return ratio(data, data.atp_capital_employed, currencyChange);
        case ETPMethod.TNMM_ROS:
            return ratio(data, data.atp_before_sales, currencyChange);
        case ETPMethod.TNMM_ROOGS:
            return ratio(data, data.atp_og_sales, currencyChange);
        case ETPMethod.TNMM_ROCOGS:
            return ratio(data, data.atp_cogs, currencyChange);
        case ETPMethod.TNMM_ROOE:
            return ratio(data, data.atp_operating_expenses, currencyChange);
        case ETPMethod.TNMM_ROC:
            return returnOnCosts(data, currencyChange);
        case ETPMethod.ROYALTY:
            return ratio(data, data.atp_operating_expenses, currencyChange);
        default:
            return undefined;
    }
}

function ratio(data: IData, base: MoneyType | undefined, currencyChange: CurrencyChange): BigNumber | undefined {
    const convertedMoney = currencyChange
        .homogenizeMoney(data.local_currency, {profit_indicator: data.atp_profit_indicator, base}).convertedMoney;
    if (convertedMoney.base.amount.equals(0)) {
        return undefined;
    }
    return divide(convertedMoney.profit_indicator.amount, convertedMoney.base.amount);
}

function returnOnCosts(data: IData, currencyChange: CurrencyChange): BigNumber | undefined {
    const convertedMoney = currencyChange
        .homogenizeMoney(data.local_currency, {profit_indicator: data.atp_profit_indicator, before_sales: data.atp_before_sales}).convertedMoney;
    if (subtract(convertedMoney.before_sales.amount, convertedMoney.profit_indicator.amount).equals(0)) {
        return undefined;
    }
    return divide(
        convertedMoney.profit_indicator.amount,
        subtract(convertedMoney.before_sales.amount, convertedMoney.profit_indicator.amount),
    );
}
