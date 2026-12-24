import {describe, expect, it, vi} from 'vitest';
import {computeAtp} from '../src/compute.ts';
import {AtpComputation} from '../src/controller/atp-computation.ts';
import {AtpFiscalComputation, TaxAllocationError} from '../src/controller/atp-fiscal-computation.ts';
import type {IDataOutputWHT} from '../src/interfaces/data.interface.ts';
import {logger} from '../src/logger.ts';
import {bignumberOf} from '../src/money/big.ts';
import {CurrencyChange} from '../src/money/currency-change.ts';
import {MoneyType} from '../src/money/money-type.ts';

const eur = (amount: number) => new MoneyType(bignumberOf(amount), 'EUR');
const entities = ['Services', 'Distrib', 'Holding'];
const data = entities.map(id => ({
    id,
    atp_declaring_entity_segmentation_1: id,
    atp_taxpayer: 'TP-FR',
    local_currency: 'EUR',
    atp_assets: 1_000_000,
    atp_profit_indicator: 0,
    atp_before_pbt: 200_000,
    atp_before_tax_expenses: 50_000,
}));
const rules = entities.map(id => ({
    atp_declaring_entity_segmentation_1: id,
    atp_counterpart_entity_segmentation_1: id,
    atp_tax_rate: 0.25,
}));
const transfer = {
    ...rules[0],
    atp_counterpart_entity_segmentation_1: 'Distrib',
    atp_tp_method: 'TNMM ROA',
    atp_benchmark_first_quartil: 0.05,
    atp_benchmark_third_quartil: 0.15,
    atp_benchmark_target_below: 0.1,
    atp_rule_application_modulation: [1],
};

describe('entity allocation when the net taxpayer change is zero', () => {
    it('applies the common rate to each transfer and preserves the opening total', () => {
        const {dataOutput} = computeAtp({data, rules: [transfer, ...rules.slice(1)]});
        expect(dataOutput.map(row => row.atp_tax_expenses?.amount.toNumber())).toEqual([75_000, 25_000, 50_000]);
        expect(dataOutput.map(row => row.atp_taxes_losses_generated_consumed?.amount.toNumber())).toEqual([0, 0, 0]);
    });

    it('reconciles row taxes in a common currency and detects inconsistent reverse rates', () => {
        const inputs = [
            {...data[0], atp_before_tax_expenses: {amount: 50_000, currency: 'EUR'}},
            {...data[1], atp_before_tax_expenses: {amount: 100_000, currency: 'USD'}},
            data[2],
        ];
        const exchangeRates = [{currency_in: 'USD', currency_out: 'EUR', rate: 2}];
        const input = {data: inputs, rules: [transfer, ...rules.slice(1)], exchangeRates};
        const {dataOutput} = computeAtp(input);
        expect(dataOutput[0].atp_tax_expenses?.toJSON()).toEqual({amount: 75_000, currency: 'EUR'});
        expect(dataOutput[1].atp_tax_expenses?.toJSON()).toEqual({amount: 50_000, currency: 'USD'});
        exchangeRates.push({currency_in: 'EUR', currency_out: 'USD', rate: 0.4});
        expect(() => computeAtp(input)).toThrow(/Unallocated tax change/);
    });

    it('honours a zero target, but leaves an absent one unset', () => {
        const inputs = [{...data[0], atp_assets: 1_000, atp_profit_indicator: 100}, data[1]];
        const rule = {...transfer, atp_benchmark_third_quartil: 0.08, atp_rule_application_modulation: [2]};
        const {dataOutput} = computeAtp({data: inputs, rules: [{...rule, atp_benchmark_target_above: 0}, rules[1]]});
        expect(dataOutput[0].atp_actual_target).toBe(0);
        expect(dataOutput[0].atp_tpa_adj_amount?.amount.toNumber()).toBe(-100);
        expect(dataOutput[0].atp_tax_expenses?.amount.toNumber()).toBe(49_975);
        expect(computeAtp({data: inputs, rules: [rule, rules[1]]}).dataOutput[0].atp_tpa_adj_amount).toBeUndefined();
    });

    it('uses the single specified rate even when the last row has none', () => {
        const partial = [transfer, ...rules.slice(1).map(rule => ({...rule, atp_tax_rate: undefined}))];
        for (const rows of [data, data.toReversed()]) {
            const {dataOutput} = computeAtp({data: rows, rules: partial});
            expect(dataOutput.find(row => row.id === 'Services')?.atp_tax_expenses?.amount.toNumber()).toBe(75_000);
        }
    });

    it('reports conflicting rates when an allocation needs a common rate', () => {
        expect(() => computeAtp({data, rules: [transfer, {...rules[1], atp_tax_rate: 0.3}, rules[2]]}))
            .toThrow(/Conflicting tax rates for taxpayer TP-FR: 0.25, 0.3/);
    });

    it('keeps the period loss level separate from the change in the closing balance', () => {
        const loss = {...data[0], atp_before_pbt: -1676, atp_tax_losses_carryforward_n: 1676};
        for (const rows of [[loss], [loss, {...data[1], atp_before_pbt: 0}]]) {
            const {dataOutput} = computeAtp({data: rows, rules});
            expect(dataOutput[0].atp_tax_losses_carryforward_n?.amount.toNumber()).toBe(1676);
            expect(dataOutput[0].atp_taxes_losses_generated_consumed?.amount.toNumber()).toBe(1676);
            expect(dataOutput[0].atp_tax_expenses?.amount.toNumber()).toBe(50_000);
        }
    });

    it('surfaces an unassigned closing loss adjustment instead of dropping it', () => {
        const rows = [{...data[0], atp_tax_losses_carryforward_n: 500}, data[1]];
        expect(() => computeAtp({data: rows, rules})).toThrow(/Unallocated closing loss adjustment.*500/);
    });

    it.each([
        {credit: 0, change: 10_000},
        {credit: 0.4, change: 6_000},
        {credit: 1, change: 0},
    ])('assigns royalty withholding and credit to the receiving entity, credit fraction $credit', ({credit, change}) => {
        const payer = {...data[1], atp_operating_expenses: 1_000_000, atp_base_royalty: 1_000_000, atp_before_royalty_paid: 0};
        const royalty = {
            ...transfer, ...rules[1],
            atp_counterpart_entity_segmentation_1: 'Services',
            atp_tp_method: 'Royalty',
            atp_royalties_wht_rates: 0.1,
            atp_royalties_wht_base: 1,
            atp_royalties_wht_deductibility: 1,
            atp_royalties_specific_rate: 0.25,
            atp_royalties_rate_of_exemption: 0,
            atp_royalties_tax_credits: credit,
        };
        const {dataOutput} = computeAtp({data: [data[0], payer, data[2]], rules: [rules[0], royalty, rules[2]]});
        expect(dataOutput.map(row => row.atp_tax_expenses?.amount.toNumber())).toEqual([75_000 + change, 25_000, 50_000]);
    });
});

describe('independent raw and withholding-adjusted PBT denominators', () => {
    const compute = (...rows: IDataOutputWHT[]) => new AtpComputation(rows.map(row => [
        {atp_taxpayer: 'TP', atp_before_pbt: eur(1_000), atp_before_tax_expenses: eur(500), ...row},
        {atp_tax_rate: 0.25},
    ]), new CurrencyChange()).getAtpComputations().map(row => row.atp_tax_expenses?.amount.toNumber());

    it('retains the pro-rata key when only raw TPA is zero', () => {
        expect(compute(
            {atp_tpa_adj_amount: eur(100), delta_pbt_wht_royalty_paid: eur(10)},
            {atp_tpa_adj_amount: eur(-100), delta_wht_royalty_received: eur(25), possible_wht_royalty_tax_credits: eur(5)},
        )).toEqual([720, 300]);
    });

    it('uses the direct tax components when only adjusted PBT is zero', () => {
        expect(compute({atp_tpa_adj_amount: eur(100), delta_pbt_wht_royalty_paid: eur(-100)}, {})).toEqual([525, 500]);
    });

    it('distributes capped credit in proportion to positive claims', () => {
        expect(compute(
            {delta_wht_royalty_received: eur(400), possible_wht_royalty_tax_credits: eur(400)},
            {delta_wht_royalty_received: eur(1_200), possible_wht_royalty_tax_credits: eur(1_200)},
        )).toEqual([650, 950]);
    });

    it('refuses to hide a tax floor residual', () => {
        expect(() => compute({atp_royalty_received: eur(5_000)}, {})).toThrow(TaxAllocationError);
    });

    it('warns about conflicting rates on the ordinary pro-rata path', () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
        try {
            const [group] = new AtpFiscalComputation([0.25, 0.3, undefined].map(atp_tax_rate => ({
                dataOutput: {atp_taxpayer: 'TP', atp_tpa_adj_amount: eur(100)}, rule: {atp_tax_rate},
            })), new CurrencyChange()).getATPFiscalComputations();
            expect(group.atp_delta_tax?.amount.toNumber()).toBe(90);
            expect(warn).toHaveBeenCalledWith('Conflicting tax rates for taxpayer TP: 0.25, 0.3. Using the last defined rate (0.3).');
        } finally {
            warn.mockRestore();
        }
    });
});
