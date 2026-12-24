import type {IDataTaxPayer} from '../interfaces/data.interface.ts';
import {add, type BigNumber, bignumberOf, divide, max, multiply, subtract} from '../money/big.ts';
import type {CurrencyChange} from '../money/currency-change.ts';
import {MoneyType} from '../money/money-type.ts';
import {TaxAllocationError, taxBeforeLosses} from './atp-fiscal-computation.ts';

export type TTaxShare = Pick<IDataTaxPayer, 'atp_delta_tax' | 'atp_new_tlcf_n' | 'atp_taxes_losses_generated_consumed'>;

/**
 * There is no pro-rata key when the taxpayer's adjusted PBT change is zero.
 * Attribute the direct tax and withholding to their rows and distribute usable
 * credits among positive claims. A group-only residual needs an allocation policy.
 */
export function allocateAtZeroPbt(taxpayer: IDataTaxPayer, currencyChange: CurrencyChange): TTaxShare[] {
    const rows = taxpayer.from_data_output;
    if (rows.length === 1) {
        return [taxpayer];
    }

    const zero = bignumberOf(0);
    const currency = taxpayer.atp_delta_tax?.currency ?? taxpayer.atp_tax_expenses?.currency ?? rows[0].local_currency;
    const amount = (money?: MoneyType): BigNumber => {
        if (money?.currency && money.currency !== currency && !money.amount.isZero()) {
            if (!currency) {
                throw new TaxAllocationError(`Missing currency in zero-PBT allocation for taxpayer ${taxpayer.atp_taxpayer}`);
            }
            return currencyChange.homogenizeMoney(currency, {money}, true).convertedMoney.money.amount;
        }
        return money?.amount ?? zero;
    };
    const checkResidual = (field: string, residual: BigNumber): void => {
        // Ignore only decimal arithmetic noise from dividing the credit between rows.
        if (!residual.isFinite() || residual.abs().gt('1e-24')) {
            throw new TaxAllocationError(`Unallocated ${field} for taxpayer ${taxpayer.atp_taxpayer} at zero net PBT: ${residual}`);
        }
    };
    checkResidual('closing loss adjustment', amount(taxpayer.atp_new_tlcf_n));

    const claims = rows.map(row => max(zero, amount(row.possible_wht_royalty_tax_credits)));
    const totalClaims = claims.reduce(add, zero);
    const usable = amount(taxpayer.atp_consummable_tax_credit);
    const remaining = subtract(1, bignumberOf(taxpayer.rule_atp_tax_losses_carryforward_depreciation ?? 0));
    let taxSum = zero;
    let lossSum = zero;
    const shares = rows.map((row, i) => {
        const direct = taxBeforeLosses(row, row.atp_tpa_adj_amount, taxpayer.rule_atp_tax_rate ?? 0, currencyChange, currency);
        const credit = totalClaims.isZero() ? zero : divide(multiply(usable, claims[i]), totalClaims);
        const tax = add(subtract(amount(direct), credit), amount(row.delta_wht_royalty_received));
        // Check the allocation in the taxpayer's currency after conversion to each row's currency.
        const rowCurrency = row.atp_tax_expenses?.currency ?? row.local_currency ?? currency;
        const rowTax = currencyChange.homogenizeMoney(rowCurrency, {tax: new MoneyType(tax, currency)}, true).convertedMoney.tax;
        // The balance adjustment is zero, but generation less consumption need not be.
        const losses = subtract(amount(row.atp_tax_losses_carryforward_n), multiply(amount(row.atp_tax_losses_carryforward_n1), remaining));
        taxSum = add(taxSum, amount(rowTax));
        lossSum = add(lossSum, losses);
        return {
            atp_delta_tax: rowTax,
            atp_new_tlcf_n: new MoneyType(zero, currency),
            atp_taxes_losses_generated_consumed: new MoneyType(losses, currency),
        };
    });
    checkResidual('tax change', subtract(amount(taxpayer.atp_delta_tax), taxSum));
    checkResidual('period losses', subtract(amount(taxpayer.atp_taxes_losses_generated_consumed), lossSum));
    return shares;
}
