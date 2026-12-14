import type {IDataOutput} from '../interfaces/data.interface.ts';
import {
    EAccountingImpact,
    EKPIName,
    type ERuleApplicationModulation,
    ETPMethod,
    type IRules,
} from '../interfaces/rules.interface.ts';
import {add, type BigNumber, bignumberOf, prod, subtract} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import {MoneyType} from '../money/money-type.ts';

/** Records the KPI, modulation and target, then applies the TPA to `data` and its counterpart. */
export function updateValues(data: IDataOutput, counterpart: IDataOutput | undefined, tpa: MoneyType | undefined,
                             kpi: BigNumber | undefined, actualRuleApplicationModulation: ERuleApplicationModulation | undefined,
                             actualTarget: number | undefined, rule: IRules, currencyChange: CurrencyChange): void {
    if (kpi) {
        updateKPI(data, rule, kpi);
    }
    if (actualRuleApplicationModulation) {
        updateActualModulation(data, actualRuleApplicationModulation);
    }
    if (actualTarget !== undefined) {
        updateActualTarget(data, actualTarget);
    }
    if (tpa !== undefined && !tpa.amount.equals(0)) {
        updateTPA(data, counterpart, tpa, currencyChange);
        updateProfitIndicator(data, counterpart, tpa, currencyChange);
        if (rule.atp_tp_method === ETPMethod.ROYALTY) {
            updateRoyalty(data, counterpart, rule, tpa, currencyChange);
        }
        updateWithAccountingImpactDeclaring(data, rule, tpa, currencyChange);
        if (counterpart) {
            updateWithAccountingImpactCounterpart(counterpart, rule, tpa, currencyChange);
        }
    }
}

function updateActualModulation(data: IDataOutput, actualRuleApplicationModulation: ERuleApplicationModulation): void {
    if (data.atp_actual_rule_application_modulation === undefined) {
        data.atp_actual_rule_application_modulation = actualRuleApplicationModulation;
    }
}

function updateActualTarget(data: IDataOutput, actualTarget: number): void {
    if (data.atp_actual_target === undefined) {
        data.atp_actual_target = actualTarget;
    }
}

const KPI_NAMES: Record<ETPMethod, EKPIName> = {
    [ETPMethod.TNMM_ROA]: EKPIName.RETURN_ON_ASSET,
    [ETPMethod.TNMM_ROCE]: EKPIName.RETURN_ON_CAPITAL_EMPLOYED,
    [ETPMethod.TNMM_ROS]: EKPIName.RETURN_ON_SALES,
    [ETPMethod.TNMM_ROOGS]: EKPIName.RETURN_ON_OUT_OF_GROUP_SALES,
    [ETPMethod.TNMM_ROCOGS]: EKPIName.RETURN_ON_COSTS_OF_GOODS_SOLDS,
    [ETPMethod.TNMM_ROOE]: EKPIName.RETURN_ON_OPERATING_EXPENSES_BERRY_RATIO,
    [ETPMethod.TNMM_ROC]: EKPIName.RETURN_ON_COSTS,
    [ETPMethod.ROYALTY]: EKPIName.ROYALTY_RATE,
};

function updateKPI(data: IDataOutput, rule: IRules, kpi: BigNumber): void {
    if (data.atp_kpi_value === undefined) {
        data.atp_kpi_value = kpi.toNumber();
    }
    if (rule.atp_tp_method !== undefined) {
        data.atp_kpi_from_rule = KPI_NAMES[rule.atp_tp_method];
    }
}

function updateTPA(data: IDataOutput, counterpart: IDataOutput | undefined, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const homogenizeMoneyTPA = currencyChange.homogenizeMoney(data.local_currency, {dataTPA: data.atp_tpa_adj_amount, tpa});
    data.atp_tpa_adj_amount = new MoneyType(
        add(homogenizeMoneyTPA.convertedMoney.dataTPA.amount, homogenizeMoneyTPA.convertedMoney.tpa.amount),
        homogenizeMoneyTPA.sharedCurrency,
    );
    if (data.atp_tpa_adj_amount.amount.lt(0)) {
        data.atp_tpa_negative_adj_amount = data.atp_tpa_adj_amount;
    } else {
        data.atp_tpa_positive_adj_amount = data.atp_tpa_adj_amount;
    }
    if (counterpart) {
        const homogenizeMoneyTPACounter = currencyChange.homogenizeMoney(counterpart.local_currency, {counterTPA: counterpart.atp_tpa_adj_amount, tpa});
        counterpart.atp_tpa_adj_amount = new MoneyType(
            subtract(homogenizeMoneyTPACounter.convertedMoney.counterTPA.amount, homogenizeMoneyTPACounter.convertedMoney.tpa.amount),
            homogenizeMoneyTPACounter.sharedCurrency,
        );
        if (counterpart.atp_tpa_adj_amount.amount.lt(0)) {
            counterpart.atp_tpa_negative_adj_amount = counterpart.atp_tpa_adj_amount;
        } else {
            counterpart.atp_tpa_positive_adj_amount = counterpart.atp_tpa_adj_amount;
        }
    }
}

function updateProfitIndicator(data: IDataOutput, counterpart: IDataOutput | undefined, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const homogenizeMoneyIncomeTPA = currencyChange.homogenizeMoney(data.local_currency, {profit_indicator: data.atp_profit_indicator, tpa});
    data.atp_profit_indicator = new MoneyType(
        add(homogenizeMoneyIncomeTPA.convertedMoney.profit_indicator.amount, homogenizeMoneyIncomeTPA.convertedMoney.tpa.amount),
        homogenizeMoneyIncomeTPA.sharedCurrency,
    );
    if (counterpart) {
        const homogenizeMoneyCounterIncomeTPA = currencyChange.homogenizeMoney(counterpart.local_currency, {profit_indicator: counterpart.atp_profit_indicator, tpa}, true);
        counterpart.atp_profit_indicator = new MoneyType(
            subtract(homogenizeMoneyCounterIncomeTPA.convertedMoney.profit_indicator.amount, homogenizeMoneyCounterIncomeTPA.convertedMoney.tpa.amount),
            homogenizeMoneyCounterIncomeTPA.sharedCurrency,
        );
    }
}

function updateRoyalty(data: IDataOutput, counterpart: IDataOutput | undefined, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const homogenizeMoneyRoyaltyPaidTPA = currencyChange.homogenizeMoney(data.local_currency, {royalty_paid: data.atp_royalty_paid, tpa});
    data.atp_royalty_paid = new MoneyType(
        add(homogenizeMoneyRoyaltyPaidTPA.convertedMoney.royalty_paid.amount, homogenizeMoneyRoyaltyPaidTPA.convertedMoney.tpa.amount),
        homogenizeMoneyRoyaltyPaidTPA.sharedCurrency,
    );
    if (counterpart) {
        const homogenizeMoneyCounterRoyaltyReceivedTPA = currencyChange.homogenizeMoney(counterpart.local_currency, {royalty_received: counterpart.atp_royalty_received, tpa}, true);
        counterpart.atp_royalty_received = new MoneyType(
            subtract(homogenizeMoneyCounterRoyaltyReceivedTPA.convertedMoney.royalty_received.amount, homogenizeMoneyCounterRoyaltyReceivedTPA.convertedMoney.tpa.amount),
            homogenizeMoneyCounterRoyaltyReceivedTPA.sharedCurrency,
        );
        const homogenizeMoneyCounterRoyaltyReceived = currencyChange.homogenizeMoney(counterpart.local_currency, {
            atp_royalty_received_prod_specific_rate: counterpart.atp_royalty_received_prod_specific_rate,
            tpa,
        });
        counterpart.atp_royalty_received_prod_specific_rate = new MoneyType(
            add(
                homogenizeMoneyCounterRoyaltyReceived.convertedMoney.atp_royalty_received_prod_specific_rate.amount,
                prod(
                    bignumberOf(-1),
                    homogenizeMoneyCounterRoyaltyReceived.convertedMoney.tpa.amount,
                    bignumberOf(rule.atp_royalties_specific_rate),
                ),
            ),
            homogenizeMoneyCounterRoyaltyReceived.sharedCurrency,
        );
    }
}

function updateWithAccountingImpactDeclaring(data: IDataOutput, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    if (rule.atp_accounting_impact_for_declaring === EAccountingImpact.SALES) {
        const homogenizeMoneySalesTPA = currencyChange.homogenizeMoney(data.local_currency, {sales: data.atp_sales, tpa});
        data.atp_sales = new MoneyType(
            add(homogenizeMoneySalesTPA.convertedMoney.sales.amount, homogenizeMoneySalesTPA.convertedMoney.tpa.amount),
            homogenizeMoneySalesTPA.sharedCurrency,
        );
    } else if (rule.atp_accounting_impact_for_declaring === EAccountingImpact.COGS) {
        const homogenizeMoneyCOGSTPA = currencyChange.homogenizeMoney(data.local_currency, {cogs: data.atp_cogs, tpa});
        data.atp_cogs = new MoneyType(
            subtract(homogenizeMoneyCOGSTPA.convertedMoney.cogs.amount, homogenizeMoneyCOGSTPA.convertedMoney.tpa.amount),
            homogenizeMoneyCOGSTPA.sharedCurrency,
        );
    } else if (rule.atp_accounting_impact_for_declaring === EAccountingImpact.OPERATING_EXPENSES) {
        // Kept as computed until now: the result goes to atp_sales.
        const homogenizeMoneyOperatingExpensesTPA = currencyChange.homogenizeMoney(data.local_currency, {operating_expenses: data.atp_operating_expenses, tpa});
        data.atp_sales = new MoneyType(
            subtract(homogenizeMoneyOperatingExpensesTPA.convertedMoney.operating_expenses.amount, homogenizeMoneyOperatingExpensesTPA.convertedMoney.tpa.amount),
            homogenizeMoneyOperatingExpensesTPA.sharedCurrency,
        );
    }
}

function updateWithAccountingImpactCounterpart(counterpart: IDataOutput, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    if (rule.atp_accounting_impact_for_counterpart === EAccountingImpact.SALES) {
        const homogenizeMoneySalesTPA = currencyChange.homogenizeMoney(counterpart.local_currency, {sales: counterpart.atp_sales, tpa});
        counterpart.atp_sales = new MoneyType(
            subtract(homogenizeMoneySalesTPA.convertedMoney.sales.amount, homogenizeMoneySalesTPA.convertedMoney.tpa.amount),
            homogenizeMoneySalesTPA.sharedCurrency,
        );
    } else if (rule.atp_accounting_impact_for_counterpart === EAccountingImpact.COGS) {
        const homogenizeMoneyCOGSTPA = currencyChange.homogenizeMoney(counterpart.local_currency, {cogs: counterpart.atp_cogs, tpa});
        counterpart.atp_cogs = new MoneyType(
            add(homogenizeMoneyCOGSTPA.convertedMoney.cogs.amount, homogenizeMoneyCOGSTPA.convertedMoney.tpa.amount),
            homogenizeMoneyCOGSTPA.sharedCurrency,
        );
    } else if (rule.atp_accounting_impact_for_counterpart === EAccountingImpact.OPERATING_EXPENSES) {
        // Kept as computed until now: the result goes to atp_sales.
        const homogenizeMoneyOperatingExpensesTPA = currencyChange.homogenizeMoney(counterpart.local_currency, {operating_expenses: counterpart.atp_operating_expenses, tpa});
        counterpart.atp_sales = new MoneyType(
            add(homogenizeMoneyOperatingExpensesTPA.convertedMoney.operating_expenses.amount, homogenizeMoneyOperatingExpensesTPA.convertedMoney.tpa.amount),
            homogenizeMoneyOperatingExpensesTPA.sharedCurrency,
        );
    }
}
