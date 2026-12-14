import type {IDataOutput} from '../interfaces/data.interface.ts';
import {EAccountingImpact, ETPMethod, type IRules} from '../interfaces/rules.interface.ts';
import {add, bignumberOf, divide, multiply, subtract} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import {MoneyType} from '../money/money-type.ts';

/** The transfer-pricing adjustment that brings the KPI of `data` to `target`. */
export function computeTPA(data: IDataOutput, rule: IRules, target: number, currencyChange: CurrencyChange): MoneyType | undefined {
    switch (rule.atp_tp_method) {
        case ETPMethod.TNMM_ROA:
            return onBase(data, data.atp_assets, target, currencyChange);
        case ETPMethod.TNMM_ROCE:
            return onBase(data, data.atp_capital_employed, target, currencyChange);
        case ETPMethod.TNMM_ROS:
            return returnOnSales(data, rule, target, currencyChange);
        case ETPMethod.TNMM_ROOGS:
            return onBase(data, data.atp_og_sales, target, currencyChange);
        case ETPMethod.TNMM_ROCOGS:
            return onBase(data, data.atp_cogs, target, currencyChange);
        case ETPMethod.TNMM_ROOE:
            return onBase(data, data.atp_operating_expenses, target, currencyChange);
        case ETPMethod.TNMM_ROC:
            return returnOnCosts(data, rule, target, currencyChange);
        case ETPMethod.ROYALTY:
            return royalty(data, target, currencyChange);
        default:
            return undefined;
    }
}

// target × base − profit indicator
function onBase(data: IDataOutput, base: MoneyType | undefined, target: number, currencyChange: CurrencyChange): MoneyType {
    const homogenizeMoney = currencyChange
        .homogenizeMoney(data.local_currency, {profit_indicator: data.atp_profit_indicator, base});
    return new MoneyType(
        subtract(
            multiply(bignumberOf(target), homogenizeMoney.convertedMoney.base.amount),
            homogenizeMoney.convertedMoney.profit_indicator.amount,
        ),
        homogenizeMoney.sharedCurrency,
    );
}

function returnOnSales(data: IDataOutput, rule: IRules, target: number, currencyChange: CurrencyChange): MoneyType {
    const homogenizeMoney = currencyChange
        .homogenizeMoney(data.local_currency, {profit_indicator: data.atp_profit_indicator, before_sales: data.atp_before_sales});
    const difference = subtract(
        multiply(bignumberOf(target), homogenizeMoney.convertedMoney.before_sales.amount),
        homogenizeMoney.convertedMoney.profit_indicator.amount,
    );
    if (rule.atp_accounting_impact_for_declaring === EAccountingImpact.SALES) {
        return new MoneyType(divide(difference, subtract(1, bignumberOf(target))), homogenizeMoney.sharedCurrency);
    }
    return new MoneyType(difference, homogenizeMoney.sharedCurrency);
}

function returnOnCosts(data: IDataOutput, rule: IRules, target: number, currencyChange: CurrencyChange): MoneyType {
    const homogenizeMoney = currencyChange
        .homogenizeMoney(data.local_currency, {profit_indicator: data.atp_profit_indicator, before_sales: data.atp_before_sales});
    if (rule.atp_accounting_impact_for_declaring === EAccountingImpact.SALES) {
        return new MoneyType(
            subtract(
                multiply(bignumberOf(target), homogenizeMoney.convertedMoney.before_sales.amount),
                multiply(homogenizeMoney.convertedMoney.profit_indicator.amount, add(1, bignumberOf(target))),
            ),
            homogenizeMoney.sharedCurrency,
        );
    }
    return new MoneyType(
        subtract(
            multiply(
                divide(bignumberOf(target), add(1, bignumberOf(target))),
                homogenizeMoney.convertedMoney.before_sales.amount,
            ),
            homogenizeMoney.convertedMoney.profit_indicator.amount,
        ),
        homogenizeMoney.sharedCurrency,
    );
}

// −royalty paid − target × base royalty
function royalty(data: IDataOutput, target: number, currencyChange: CurrencyChange): MoneyType {
    const homogenizeMoney = currencyChange
        .homogenizeMoney(data.local_currency, {base_royalty: data.atp_base_royalty, royalty_paid: data.atp_royalty_paid});
    return new MoneyType(
        subtract(
            homogenizeMoney.convertedMoney.royalty_paid.invert().amount,
            multiply(bignumberOf(target), homogenizeMoney.convertedMoney.base_royalty.amount),
        ),
        homogenizeMoney.sharedCurrency,
    );
}
