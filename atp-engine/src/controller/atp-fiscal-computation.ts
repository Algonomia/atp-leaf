import type {IDataOutputWHT, IDataTaxPayer} from '../interfaces/data.interface.ts';
import type {IRules} from '../interfaces/rules.interface.ts';
import {logger} from '../logger.ts';
import {add, type BigNumber, bignumberOf, divide, max, min, multiply, prod, subtract} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import {MoneyType, type TCurrency} from '../money/money-type.ts';

export interface IDataOutputWithRule {
    dataOutput: IDataOutputWHT;
    rule?: IRules;
}

interface IGroup {
    taxpayer: IDataTaxPayer;
    rateConflict?: string;
}

/** A candidate for which taxpayer tax cannot be attributed to the entities unambiguously. */
export class TaxAllocationError extends Error {}

/** The same pre-loss calculation applies to a whole taxpayer or to a single entity. */
export function taxBeforeLosses(data: IDataTaxPayer | IDataOutputWHT, deltaPbt: MoneyType | undefined,
                                taxRate: number, currencyChange: CurrencyChange, currency?: TCurrency): MoneyType {
    const {convertedMoney: amounts, sharedCurrency} = currencyChange.homogenizeMoney(currency, {
        deltaPbt,
        royalty: data.atp_royalty_received,
        royaltyTax: data.atp_royalty_received_prod_specific_rate,
        withheldTax: data.delta_tax_wht_royalty_received,
    }, true);
    const rate = bignumberOf(taxRate);
    const royaltyAdjustment = subtract(prod(amounts.royalty.amount, rate), amounts.royaltyTax.amount);
    return new MoneyType(
        subtract(multiply(amounts.deltaPbt.amount, rate), add(royaltyAdjustment, amounts.withheldTax.amount)),
        sharedCurrency,
    );
}

export class AtpFiscalComputation {

    private readonly _currencyChange: CurrencyChange;
    private readonly _atpFiscalComputations: IDataTaxPayer[];

    constructor(dataOutputWithRule: IDataOutputWithRule[], currencyChange: CurrencyChange) {
        this._currencyChange = currencyChange;
        this._atpFiscalComputations = this._aggregatesByTaxPayer(dataOutputWithRule).map(({taxpayer: dataTaxPayer, rateConflict}) => {
            this._setTLCFConsumedInit(dataTaxPayer);
            this._setUnexplainedConsumedTLCF(dataTaxPayer);
            this._setTLCFCreatedInit(dataTaxPayer);
            this._setUnexplainedCreatedTLCF(dataTaxPayer);
            this._setTLCFCreatedNew(dataTaxPayer);
            this._setTLCFConsumedNew(dataTaxPayer);
            this._setNewTLCFN(dataTaxPayer);
            dataTaxPayer.atp_delta_tax_init = taxBeforeLosses(dataTaxPayer, dataTaxPayer.atp_delta_pbt,
                dataTaxPayer.rule_atp_tax_rate ?? 0, this._currencyChange);
            this._setMeanTaxRate(dataTaxPayer);
            this._setDeltaTaxBis(dataTaxPayer, rateConflict);
            this._setConsummableTaxCredit(dataTaxPayer);
            this._setTaxFinal(dataTaxPayer);
            this._setFiscalOutput(dataTaxPayer);
            return dataTaxPayer;
        });
    }

    public getATPFiscalComputations(): IDataTaxPayer[] {
        return this._atpFiscalComputations;
    }

    private _aggregatesByTaxPayer(dataOutputWithRule: IDataOutputWithRule[]): IGroup[] {
        const dataTaxPayers: IGroup[] = [];
        const taxPayerDataOutputMap = new Map<string, IDataOutputWithRule[]>();
        dataOutputWithRule.forEach(data => {
            if (data.dataOutput.atp_taxpayer) {
                if (!taxPayerDataOutputMap.has(data.dataOutput.atp_taxpayer)) {
                    taxPayerDataOutputMap.set(data.dataOutput.atp_taxpayer, []);
                }
                taxPayerDataOutputMap.get(data.dataOutput.atp_taxpayer)?.push(data);
            }
        });
        taxPayerDataOutputMap.forEach((data, taxPayer) => {
            const dataTaxPayer: IDataTaxPayer = {atp_taxpayer: taxPayer, from_data_output: []};
            const rates = new Set<number>();
            const usePBT = data.some(datum => datum.dataOutput.atp_before_pbt !== undefined);
            data.forEach(datum => {
                dataTaxPayer.atp_pbt = dataTaxPayer.atp_pbt?.add([usePBT ? datum.dataOutput.atp_before_pbt : datum.dataOutput.atp_profit_indicator], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? (usePBT ? datum.dataOutput.atp_before_pbt : datum.dataOutput.atp_profit_indicator);
                dataTaxPayer.atp_delta_pbt = dataTaxPayer.atp_delta_pbt?.add([datum.dataOutput.atp_tpa_adj_amount], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.atp_tpa_adj_amount;
                dataTaxPayer.atp_tax_expenses = dataTaxPayer.atp_tax_expenses?.add([datum.dataOutput.atp_tax_expenses], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.atp_tax_expenses;
                dataTaxPayer.atp_tax_losses_carryforward_n = dataTaxPayer.atp_tax_losses_carryforward_n?.add([datum.dataOutput.atp_tax_losses_carryforward_n], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.atp_tax_losses_carryforward_n;
                dataTaxPayer.atp_tax_losses_carryforward_n1 = dataTaxPayer.atp_tax_losses_carryforward_n1?.add([datum.dataOutput.atp_tax_losses_carryforward_n1], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.atp_tax_losses_carryforward_n1;
                dataTaxPayer.delta_wht_royalty_received = dataTaxPayer.delta_wht_royalty_received?.add([datum.dataOutput.delta_wht_royalty_received], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.delta_wht_royalty_received;
                dataTaxPayer.delta_pbt_wht_royalty_received = dataTaxPayer.delta_pbt_wht_royalty_received?.add([datum.dataOutput.delta_pbt_wht_royalty_received], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.delta_pbt_wht_royalty_received;
                dataTaxPayer.delta_pbt_wht_royalty_paid = dataTaxPayer.delta_pbt_wht_royalty_paid?.add([datum.dataOutput.delta_pbt_wht_royalty_paid], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.delta_pbt_wht_royalty_paid;
                dataTaxPayer.possible_wht_royalty_tax_credits = dataTaxPayer.possible_wht_royalty_tax_credits?.add([datum.dataOutput.possible_wht_royalty_tax_credits], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.possible_wht_royalty_tax_credits;
                dataTaxPayer.delta_tax_wht_royalty_received = dataTaxPayer.delta_tax_wht_royalty_received?.add([datum.dataOutput.delta_tax_wht_royalty_received], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.delta_tax_wht_royalty_received;
                dataTaxPayer.atp_royalty_received = dataTaxPayer.atp_royalty_received?.add([datum.dataOutput.atp_royalty_received], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.atp_royalty_received;
                dataTaxPayer.atp_royalty_received_prod_specific_rate = dataTaxPayer.atp_royalty_received_prod_specific_rate?.add([datum.dataOutput.atp_royalty_received_prod_specific_rate], {currencyChange: this._currencyChange, targetCurrency: datum.dataOutput.local_currency}) ?? datum.dataOutput.atp_royalty_received_prod_specific_rate;
                dataTaxPayer.rule_atp_tax_losses_carryforward_depreciation = datum.rule?.atp_tax_losses_carryforward_depreciation; // TODO : test if unique
                dataTaxPayer.rule_atp_tax_loss_carryforward_ceiling_for_use = datum.rule?.atp_tax_loss_carryforward_ceiling_for_use; // TODO : test if unique
                dataTaxPayer.rule_atp_share_of_tax_losses_carryfoward = datum.rule?.atp_share_of_tax_losses_carryfoward; // TODO : test if unique
                if (datum.rule?.atp_tax_rate !== undefined) {
                    rates.add(datum.rule.atp_tax_rate);
                    dataTaxPayer.rule_atp_tax_rate = datum.rule.atp_tax_rate;
                }
                dataTaxPayer.from_data_output.push(datum.dataOutput);
            });
            const rateConflict = rates.size > 1 ? `Conflicting tax rates for taxpayer ${taxPayer}: ${[...rates].join(', ')}` : undefined;
            dataTaxPayers.push({taxpayer: dataTaxPayer, rateConflict});
        });
        return dataTaxPayers;
    }

    private _setTLCFConsumedInit(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined,
            {tlcfn1: data.atp_tax_losses_carryforward_n1, tlcfn: data.atp_tax_losses_carryforward_n});
        data.atp_tlcf_consumed_init = new MoneyType(
            max(bignumberOf(0), subtract(
                multiply(homogenizeMoney.convertedMoney.tlcfn1.amount, subtract(1, bignumberOf(data.rule_atp_tax_losses_carryforward_depreciation ?? 0))),
                homogenizeMoney.convertedMoney.tlcfn.amount)),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setUnexplainedConsumedTLCF(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            tlcf_consumed_init: data.atp_tlcf_consumed_init,
            tlcfn1: data.atp_tax_losses_carryforward_n1,
            tlcf_ceiling: data.rule_atp_tax_loss_carryforward_ceiling_for_use,
            atp_pbt: data.atp_pbt
        });
        data.atp_unexplained_consumed_tlcf = new MoneyType(
            subtract(
                homogenizeMoney.convertedMoney.tlcf_consumed_init.amount,
                min(
                    multiply(
                        homogenizeMoney.convertedMoney.tlcfn1.amount,
                        subtract(1, bignumberOf(data.rule_atp_tax_losses_carryforward_depreciation ?? 0))
                    ),
                    add(
                        max(0, min(homogenizeMoney.convertedMoney.tlcf_ceiling.amount, homogenizeMoney.convertedMoney.atp_pbt.amount)),
                        multiply(
                            bignumberOf(data.rule_atp_share_of_tax_losses_carryfoward ?? 0),
                            max(0, subtract(homogenizeMoney.convertedMoney.atp_pbt.amount, homogenizeMoney.convertedMoney.tlcf_ceiling.amount))
                        )
                    )
                )
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setTLCFCreatedInit(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined,
            {tlcfn1: data.atp_tax_losses_carryforward_n1, tlcfn: data.atp_tax_losses_carryforward_n});
        data.atp_tlcf_created_init = new MoneyType(
            multiply(
                bignumberOf(-1),
                min(
                    bignumberOf(0),
                    subtract(
                        multiply(
                            homogenizeMoney.convertedMoney.tlcfn1.amount,
                            subtract(bignumberOf(1), bignumberOf(data.rule_atp_tax_losses_carryforward_depreciation ?? 0))
                        ),
                        homogenizeMoney.convertedMoney.tlcfn.amount
                    )
                )
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setUnexplainedCreatedTLCF(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined,
            {tlcf_created_init: data.atp_tlcf_created_init, atp_pbt: data.atp_pbt});
        data.atp_unexplained_created_tlcf = new MoneyType(
            add(
                homogenizeMoney.convertedMoney.tlcf_created_init.amount,
                min(0, homogenizeMoney.convertedMoney.atp_pbt.amount)
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setTLCFCreatedNew(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            atp_delta_pbt: data.atp_delta_pbt,
            atp_pbt: data.atp_pbt,
            delta_pbt_wht_royalty_paid: data.delta_pbt_wht_royalty_paid,
            delta_pbt_wht_royalty_received: data.delta_pbt_wht_royalty_received,
            atp_unexplained_created_tlcf: data.atp_unexplained_created_tlcf
        });
        data.atp_tlcf_created_new = new MoneyType(
            max(
                bignumberOf(0),
                multiply(
                    -1,
                    min(
                        0,
                        add(
                            homogenizeMoney.convertedMoney.atp_pbt.amount,
                            add(
                                homogenizeMoney.convertedMoney.atp_delta_pbt.amount,
                                add(
                                    homogenizeMoney.convertedMoney.delta_pbt_wht_royalty_paid.amount,
                                    add(
                                        homogenizeMoney.convertedMoney.delta_pbt_wht_royalty_received.amount,
                                        homogenizeMoney.convertedMoney.atp_unexplained_created_tlcf.amount
                                    )
                                )
                            )
                        )
                    )
                )
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setTLCFConsumedNew(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            tlcfn1: data.atp_tax_losses_carryforward_n1,
            atp_delta_pbt: data.atp_delta_pbt,
            atp_pbt: data.atp_pbt,
            delta_pbt_wht_royalty_paid: data.delta_pbt_wht_royalty_paid,
            delta_pbt_wht_royalty_received: data.delta_pbt_wht_royalty_received,
            atp_unexplained_consumed_tlcf: data.atp_unexplained_consumed_tlcf,
            rule_atp_tax_loss_carryforward_ceiling_for_use: data.rule_atp_tax_loss_carryforward_ceiling_for_use
        });
        data.atp_tlcf_consumed_new = new MoneyType(
            max(
                0,
                min(
                    multiply(
                        homogenizeMoney.convertedMoney.tlcfn1.amount,
                        subtract(bignumberOf(1), bignumberOf(data.rule_atp_tax_losses_carryforward_depreciation ?? 0))
                    ),
                    add(
                        min(
                            homogenizeMoney.convertedMoney.rule_atp_tax_loss_carryforward_ceiling_for_use.amount,
                            add(
                                homogenizeMoney.convertedMoney.atp_pbt.amount,
                                add(
                                    homogenizeMoney.convertedMoney.atp_delta_pbt.amount,
                                    add(
                                        homogenizeMoney.convertedMoney.delta_pbt_wht_royalty_paid.amount,
                                        homogenizeMoney.convertedMoney.delta_pbt_wht_royalty_received.amount
                                    )
                                )
                            )
                        ),
                        add(
                            multiply(
                                bignumberOf(data.rule_atp_share_of_tax_losses_carryfoward ?? 0),
                                max(
                                    0,
                                    subtract(
                                        add(
                                            homogenizeMoney.convertedMoney.atp_pbt.amount,
                                            add(
                                                homogenizeMoney.convertedMoney.atp_delta_pbt.amount,
                                                add(
                                                    homogenizeMoney.convertedMoney.delta_pbt_wht_royalty_paid.amount,
                                                    homogenizeMoney.convertedMoney.delta_pbt_wht_royalty_received.amount
                                                )
                                            )
                                        ),
                                        homogenizeMoney.convertedMoney.rule_atp_tax_loss_carryforward_ceiling_for_use.amount
                                    )
                                )
                            ),
                            homogenizeMoney.convertedMoney.atp_unexplained_consumed_tlcf.amount
                        )
                    )
                )
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setNewTLCFN(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            tlcfn1: data.atp_tax_losses_carryforward_n1,
            atp_tlcf_created_new: data.atp_tlcf_created_new,
            atp_tlcf_consumed_new: data.atp_tlcf_consumed_new
        });
        data.atp_new_tlcf_n = new MoneyType(
            add(
                multiply(
                    homogenizeMoney.convertedMoney.tlcfn1.amount,
                    subtract(1, bignumberOf(data.rule_atp_tax_losses_carryforward_depreciation ?? 0))
                ),
                subtract(
                    homogenizeMoney.convertedMoney.atp_tlcf_created_new.amount,
                    homogenizeMoney.convertedMoney.atp_tlcf_consumed_new.amount
                )
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setMeanTaxRate(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            atp_delta_pbt: data.atp_delta_pbt,
            atp_delta_tax_init: data.atp_delta_tax_init
        });
        // This denominator excludes withholding adjustments, unlike the entity allocation key.
        const deltaPbt = homogenizeMoney.convertedMoney.atp_delta_pbt.amount;
        data.atp_mean_tax_rate = new MoneyType(
            deltaPbt.isZero() ? bignumberOf(data.rule_atp_tax_rate ?? 0)
                : divide(homogenizeMoney.convertedMoney.atp_delta_tax_init.amount, deltaPbt),
            homogenizeMoney.sharedCurrency
        );
    }

    private _checkRateConflict(data: IDataTaxPayer, conflict: string, lossAdjustment: BigNumber): void {
        if ((!data.atp_delta_pbt || data.atp_delta_pbt.amount.isZero()) && !lossAdjustment.isZero()) {
            throw new TaxAllocationError(`${conflict}. A single rate is required for losses at zero net TPA.`);
        }
        const hasTransfers = data.from_data_output.some(row => row.atp_tpa_adj_amount && !row.atp_tpa_adj_amount.amount.isZero());
        const adjustedPbt = data.atp_delta_pbt?.add(
            [data.delta_pbt_wht_royalty_paid, data.delta_pbt_wht_royalty_received],
            {currencyChange: this._currencyChange},
        );
        if (hasTransfers && adjustedPbt?.amount.isZero()) {
            throw new TaxAllocationError(`${conflict}. A single rate is required to allocate offsetting adjustments.`);
        }
        logger.warn(`${conflict}. Using the last defined rate (${data.rule_atp_tax_rate}).`);
    }

    private _setDeltaTaxBis(data: IDataTaxPayer, rateConflict?: string): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            atp_mean_tax_rate: data.atp_mean_tax_rate,
            atp_delta_tax_init: data.atp_delta_tax_init,
            atp_tlcf_consumed_new: data.atp_tlcf_consumed_new,
            atp_tlcf_consumed_init: data.atp_tlcf_consumed_init,
            atp_tlcf_created_new: data.atp_tlcf_created_new,
            atp_tlcf_created_init: data.atp_tlcf_created_init,
            atp_tax_expenses: data.atp_tax_expenses
        });
        const amounts = homogenizeMoney.convertedMoney;
        const lossAdjustment = add(amounts.atp_tlcf_consumed_new.amount, subtract(amounts.atp_tlcf_created_new.amount,
            add(amounts.atp_tlcf_consumed_init.amount, amounts.atp_tlcf_created_init.amount)));
        if (rateConflict) {
            this._checkRateConflict(data, rateConflict, lossAdjustment);
        }
        const adjustedTax = lossAdjustment.isZero() ? amounts.atp_delta_tax_init.amount :
            subtract(amounts.atp_delta_tax_init.amount, multiply(amounts.atp_mean_tax_rate.amount, lossAdjustment));
        data.atp_delta_tax_bis = new MoneyType(
            max(multiply(bignumberOf(-1), max(bignumberOf(0), amounts.atp_tax_expenses.amount)), adjustedTax),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setConsummableTaxCredit(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            atp_tax_expenses: data.atp_tax_expenses,
            atp_delta_tax_bis: data.atp_delta_tax_bis,
            possible_wht_royalty_tax_credits: data.possible_wht_royalty_tax_credits
        });
        data.atp_consummable_tax_credit = new MoneyType(
            max(
                bignumberOf(0),
                min(
                    homogenizeMoney.convertedMoney.possible_wht_royalty_tax_credits.amount,
                    add(
                        homogenizeMoney.convertedMoney.atp_delta_tax_bis.amount,
                        homogenizeMoney.convertedMoney.atp_tax_expenses.amount,
                    )
                )
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setTaxFinal(data: IDataTaxPayer): void {
        const homogenizeMoney = this._currencyChange.homogenizeMoney(undefined, {
            atp_delta_tax_bis: data.atp_delta_tax_bis,
            atp_consummable_tax_credit: data.atp_consummable_tax_credit,
            delta_wht_royalty_received: data.delta_wht_royalty_received,
        });
        data.atp_delta_tax = new MoneyType(
            add(
                subtract(
                    homogenizeMoney.convertedMoney.atp_delta_tax_bis.amount,
                    homogenizeMoney.convertedMoney.atp_consummable_tax_credit.amount
                ),
                homogenizeMoney.convertedMoney.delta_wht_royalty_received.amount
            ),
            homogenizeMoney.sharedCurrency
        );
    }

    private _setFiscalOutput(data: IDataTaxPayer): void {
        data.atp_pbt = data.atp_pbt?.add([data.atp_delta_pbt, data.delta_pbt_wht_royalty_received, data.delta_pbt_wht_royalty_paid], {currencyChange: this._currencyChange}) ??
            data.atp_delta_pbt?.add([data.delta_pbt_wht_royalty_received, data.delta_pbt_wht_royalty_paid], {currencyChange: this._currencyChange}) ??
            data.delta_pbt_wht_royalty_received?.add([data.delta_pbt_wht_royalty_paid], {currencyChange: this._currencyChange}) ??
            data.delta_pbt_wht_royalty_paid;
        data.atp_new_tlcf_n = data.atp_tax_losses_carryforward_n?.subtract([data.atp_new_tlcf_n], {currencyChange: this._currencyChange}) ?? data.atp_new_tlcf_n?.invert();
        data.atp_taxes_losses_generated_consumed = data.atp_tlcf_created_new?.subtract([data.atp_tlcf_consumed_new], {currencyChange: this._currencyChange});
        data.atp_wht_paid = data.delta_wht_royalty_received;
    }

}
