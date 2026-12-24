import {computeAtp, type IAtpInput} from '../compute.ts';
import {TaxAllocationError} from '../controller/atp-fiscal-computation.ts';
import {add, bignumberOf, divide} from '../money/big.ts';
import {CurrencyChange} from '../money/currency-change.ts';
import {exchangesRatesParser} from '../money/exchanges-rates.ts';
import {MoneyType} from '../money/money-type.ts';
import {updateRulesWithParameters} from './targets.ts';

/** Bump when objective values from earlier searches are no longer comparable. */
export const SCORING_VERSION = 2;

export interface IScoringOptions {
    exchangeRates?: IAtpInput['exchangeRates'];
    /** Same currency for the original rules, every trial and the stored result. */
    reportingCurrency?: string;
}

function code(value: unknown): string | undefined {
    return value == null || value === '' ? undefined : String(value);
}

// Prefer the common destination of the supplied rates. Otherwise choose a currency
// from the original input, independent of the target vector or entity order.
export function reportingCurrency(data: Record<string, unknown>[], options: IScoringOptions, rules: Record<string, unknown>[] = []): string | undefined {
    if (options.reportingCurrency !== undefined) {
        if (typeof options.reportingCurrency !== 'string' || !options.reportingCurrency.trim()) {
            throw new TypeError('reportingCurrency must be a non-empty string');
        }
        return options.reportingCurrency;
    }
    const destinations = new Set(options.exchangeRates?.map(rate => code(rate.currency_out)).filter(c => c !== undefined));
    if (destinations.size === 1) {
        return destinations.values().next().value;
    }
    const locals = data.map(row => code(row.local_currency)).filter(c => c !== undefined);
    if (locals.length) {
        return locals.sort()[0];
    }
    const currencies = [...data, ...rules].flatMap(row => Object.values(row).flatMap(value =>
        value && typeof value === 'object' && 'currency' in value ? [code(value.currency)] : []));
    return currencies.filter(c => c !== undefined).sort()[0];
}

/**
 * Sum the displayed tax once per output row, including rows without a taxpayer. The computation
 * already removes repeated references to counterparts. Distinct entities can have identical values.
 * Skip absent optional tax inputs. Reject failed computations, including serialized null amounts.
 */
export function sumTaxExpenses(dataOutput: unknown, options: IScoringOptions = {}): number {
    if (!Array.isArray(dataOutput)) {
        throw new TypeError('The output to sum must be an array');
    }
    const rows = dataOutput as Record<string, unknown>[];
    const currency = reportingCurrency(rows, options);
    const rates = new CurrencyChange(exchangesRatesParser(options.exchangeRates));
    let total = bignumberOf(0);
    for (const row of rows) {
        // A singular adjustment can leave the tax of an ungrouped entity unchanged while
        // making its reported TPA or PBT non-finite.
        if (Object.values(row).some(v => v instanceof MoneyType && !v.amount.isFinite())) {
            return Infinity;
        }
        const money = row.atp_tax_expenses;
        if (money === undefined && row.atp_before_tax_expenses === undefined) {
            continue;
        }
        if (!money || typeof money !== 'object' || !('amount' in money) || money.amount == null) {
            return Infinity;
        }
        const amount = money instanceof MoneyType ? money.amount : bignumberOf(money.amount);
        if (!amount.isFinite() || !Number.isFinite(amount.toNumber())) {
            return Infinity;
        }
        const source = code('currency' in money ? money.currency : undefined) ?? code(row.local_currency);
        if (source && currency && source !== currency && !amount.isZero()) {
            // Rates are quoted in input currency units per one output unit (as in homogenizeMoney).
            const rate = rates.getRates(source, currency);
            if (!rate || !rate.isFinite() || !rate.gt(0)) {
                throw new Error(`Missing rate or invalid exchange rate for ${source} to ${currency}`);
            }
            total = add(total, divide(amount, rate));
        } else {
            total = add(total, amount);
        }
    }
    const result = total.toNumber();
    return Number.isFinite(result) ? result : Infinity;
}

/** Only an invalid candidate is penalized. Input, exchange-rate and programming errors still propagate. */
export function evaluateTargets(input: IAtpInput & IScoringOptions, targets: number[]): number {
    const rules = updateRulesWithParameters(targets, input.rules);
    try {
        const rows = computeAtp({...input, rules}).dataOutput;
        return sumTaxExpenses(rows, {exchangeRates: input.exchangeRates, reportingCurrency: reportingCurrency(input.data, input, input.rules)});
    } catch (error) {
        if (error instanceof TaxAllocationError) {
            return Infinity;
        }
        throw error;
    }
}
