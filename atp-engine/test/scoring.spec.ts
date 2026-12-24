import {describe, expect, it} from 'vitest';
import {CurrencyChange, MoneyType, sumTaxExpenses} from '../src/index.ts';
import {bignumberOf} from '../src/money/big.ts';

const row = (amount: number, currency?: string) => ({atp_tax_expenses: new MoneyType(bignumberOf(amount), currency)});

describe('objective', () => {
    it.each([NaN, Infinity, -Infinity])('disqualifies %s before or after a JSON round trip', invalid => {
        const output = [row(100), row(invalid), row(125)];
        expect(sumTaxExpenses(output)).toBe(Infinity);
        expect(sumTaxExpenses(JSON.parse(JSON.stringify(output)))).toBe(Infinity);
    });

    it('distinguishes a missing optional input from a lost tax amount', () => {
        expect(sumTaxExpenses([row(10), {}, row(5)])).toBe(15);
        expect(sumTaxExpenses([row(10), {atp_before_tax_expenses: 9}])).toBe(Infinity);
        expect(sumTaxExpenses([row(10), {atp_tax_expenses: {amount: null}}])).toBe(Infinity);
        expect(sumTaxExpenses([{...row(10), atp_tpa_adj_amount: new MoneyType(bignumberOf(NaN))}])).toBe(Infinity);
        expect(sumTaxExpenses([row(Number.MAX_VALUE), row(Number.MAX_VALUE)])).toBe(Infinity);
    });

    it('preserves the group total when large opposite allocations would cancel in double precision', () => {
        expect(sumTaxExpenses([row(1e20), row(5), row(-1e20)])).toBe(5);
    });

    it('compares in one currency, including ungrouped rows, regardless of entity order', () => {
        // 1 EUR = 160 JPY. The raw sum of 200 would reverse the ranking.
        const exchangeRates = [{currency_in: 'JPY', currency_out: 'EUR', rate: 160}];
        const rows = [row(100, 'EUR'), row(100, 'JPY')];
        expect(sumTaxExpenses(rows, {exchangeRates})).toBe(100.625);
        expect(sumTaxExpenses(rows.toReversed(), {exchangeRates})).toBeLessThan(sumTaxExpenses([row(101, 'EUR')]));
        expect(sumTaxExpenses(rows, {exchangeRates, reportingCurrency: 'JPY'})).toBe(16100);
        const local = {...row(100), local_currency: 'JPY'};
        expect(sumTaxExpenses([local, row(100)], {exchangeRates})).toBe(100.625);
        const parsed = MoneyType.moneyTypeParser('tax', {tax: {amount: 100}});
        expect(sumTaxExpenses([{atp_tax_expenses: parsed, local_currency: 'JPY'}], {exchangeRates})).toBe(0.625);
    });

    it('uses direct, inverse and chained rates consistently', () => {
        const exchangeRates = [
            {currency_in: 'JPY', currency_out: 'USD', rate: 100},
            {currency_in: 'EUR', currency_out: 'USD', rate: 0.8},
        ];
        const opts = {exchangeRates, reportingCurrency: 'EUR'};
        expect(sumTaxExpenses([row(100, 'JPY')], opts)).toBe(0.8);
        expect(sumTaxExpenses([row(1, 'USD')], opts)).toBe(0.8);
        expect(sumTaxExpenses([row(0.8, 'EUR')], opts)).toBe(0.8);
    });

    it('converts the running balance too, so mixed-currency taxpayer sums are order-independent', () => {
        const currencyChange = new CurrencyChange([{currency_in: 'USD', currency_out: 'EUR', rate: 2}]);
        const options = {currencyChange, targetCurrency: 'EUR'};
        const usd = row(100, 'USD').atp_tax_expenses;
        const eur = row(50, 'EUR').atp_tax_expenses;
        expect(usd.add([eur], options).toJSON()).toEqual({amount: 100, currency: 'EUR'});
        expect(eur.add([usd], options).toJSON()).toEqual({amount: 100, currency: 'EUR'});
        expect(usd.subtract([eur], options).toJSON()).toEqual({amount: 0, currency: 'EUR'});
    });

    it('rejects incomparable amounts and invalid conversions', () => {
        const rows = [row(10, 'EUR'), row(10, 'JPY')];
        expect(() => sumTaxExpenses(rows)).toThrow('Missing rate');
        for (const rate of [0, -1, Infinity, NaN]) {
            expect(() => sumTaxExpenses(rows, {exchangeRates: [{currency_in: 'JPY', currency_out: 'EUR', rate}]}))
                .toThrow(/invalid exchange rate/);
        }
    });
});
