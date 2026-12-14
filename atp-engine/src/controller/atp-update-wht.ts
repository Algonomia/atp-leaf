import type {CurrencyChange} from '../money/currency-change.ts';
import type {IDataOutputWHT} from '../interfaces/data.interface.ts';
import {ETPMethod, type IRules} from '../interfaces/rules.interface.ts';
import {bignumberOf, prod, subtract} from '../money/big.ts';
import {MoneyType} from '../money/money-type.ts';

/** Withholding-tax effects of a royalty TPA, on the payer (`data`) and the receiver (`counterpart`). */
export function updateWHT(data: IDataOutputWHT, counterpart: IDataOutputWHT | undefined, tpa: MoneyType | undefined, rule: IRules, currencyChange: CurrencyChange): void {
    if (tpa !== undefined && !tpa.amount.equals(0) && rule.atp_tp_method === ETPMethod.ROYALTY) {
        updateDeltaWHTRoyaltyPaid(data, rule, tpa, currencyChange);
        updateDeltaPBTWHTRoyaltyPaid(data, rule, tpa, currencyChange);
        if (counterpart) {
            updateDeltaWHTRoyaltyRcv(counterpart, rule, tpa, currencyChange);
            updatePossibleWHTRoyaltyTaxCredits(counterpart, rule, tpa, currencyChange);
            updateDeltaPBTWHTRoyaltyRcv(counterpart, rule, tpa, currencyChange);
            updateDeltaTaxWHTRoyaltyRcv(counterpart, rule, tpa, currencyChange);
        }
    }
}

function updateDeltaWHTRoyaltyRcv(counterpart: IDataOutputWHT, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const toAdd = new MoneyType(
        prod(bignumberOf(-1), bignumberOf(rule.atp_royalties_wht_base), bignumberOf(rule.atp_royalties_wht_rates), bignumberOf(tpa.amount)),
        tpa.currency,
    );
    counterpart.delta_wht_royalty_received = counterpart.delta_wht_royalty_received?.add([toAdd], {currencyChange}) ?? toAdd;
}

function updateDeltaWHTRoyaltyPaid(data: IDataOutputWHT, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const toAdd = new MoneyType(
        prod(bignumberOf(-1), bignumberOf(rule.atp_royalties_wht_base), bignumberOf(rule.atp_royalties_wht_rates), bignumberOf(tpa.amount)),
        tpa.currency,
    );
    data.delta_wht_royalty_paid = data.delta_wht_royalty_paid?.add([toAdd], {currencyChange}) ?? toAdd;
}

function updatePossibleWHTRoyaltyTaxCredits(counterpart: IDataOutputWHT, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const toAdd = new MoneyType(
        prod(bignumberOf(-1), bignumberOf(rule.atp_royalties_wht_base), bignumberOf(rule.atp_royalties_wht_rates),
            bignumberOf(tpa.amount), bignumberOf(rule.atp_royalties_tax_credits), subtract(bignumberOf(1), bignumberOf(rule.atp_royalties_rate_of_exemption))),
        tpa.currency,
    );
    counterpart.possible_wht_royalty_tax_credits = counterpart.possible_wht_royalty_tax_credits?.add([toAdd], {currencyChange}) ?? toAdd;
}

function updateDeltaPBTWHTRoyaltyRcv(counterpart: IDataOutputWHT, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const toAdd = new MoneyType(
        prod(bignumberOf(rule.atp_royalties_wht_base ?? 0), bignumberOf(rule.atp_royalties_wht_rates ?? 0), bignumberOf(tpa.amount), bignumberOf(rule.atp_royalties_rate_of_exemption ?? 0)),
        tpa.currency,
    );
    counterpart.delta_pbt_wht_royalty_received = counterpart.delta_pbt_wht_royalty_received?.add([toAdd], {currencyChange}) ?? toAdd;
}

function updateDeltaPBTWHTRoyaltyPaid(data: IDataOutputWHT, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const toAdd = new MoneyType(
        prod(
            bignumberOf(rule.atp_royalties_wht_base ?? 0),
            bignumberOf(rule.atp_royalties_wht_rates ?? 0),
            bignumberOf(tpa.amount),
            subtract(bignumberOf(1), bignumberOf(rule.atp_royalties_wht_deductibility ?? 0)),
        ),
        tpa.currency,
    );
    data.delta_pbt_wht_royalty_paid = data.delta_pbt_wht_royalty_paid?.add([toAdd], {currencyChange}) ?? toAdd;
}

function updateDeltaTaxWHTRoyaltyRcv(counterpart: IDataOutputWHT, rule: IRules, tpa: MoneyType, currencyChange: CurrencyChange): void {
    const toAdd = new MoneyType(
        prod(bignumberOf(rule.atp_royalties_wht_base ?? 0), bignumberOf(rule.atp_royalties_wht_rates ?? 0),
            bignumberOf(rule.atp_royalties_specific_rate ?? 0), bignumberOf(tpa.amount), bignumberOf(rule.atp_royalties_rate_of_exemption ?? 0)),
        tpa.currency,
    );
    counterpart.delta_tax_wht_royalty_received = counterpart.delta_tax_wht_royalty_received?.add([toAdd], {currencyChange}) ?? toAdd;
}
