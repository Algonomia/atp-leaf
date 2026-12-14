import type {IAtpInput} from '../compute.ts';
import {computeAtp} from '../compute.ts';
import {updateRulesWithParameters} from './targets.ts';

type TJson = null | boolean | number | string | TJson[] | {[key: string]: TJson};

// JSON text with object keys sorted at every level: equal values give equal text.
function canonicalJson(value: TJson): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(',')}]`;
    }
    if (value !== null && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

/**
 * The objective: the sum of atp_tax_expenses.amount over the output, read as JSON (as it is sent),
 * counting identical entries once and skipping missing amounts.
 */
export function sumTaxExpenses(dataOutput: unknown): number {
    const entries = JSON.parse(JSON.stringify(dataOutput)) as TJson;
    if (!Array.isArray(entries)) {
        throw new TypeError('The output to sum must be an array');
    }
    const seen = new Set<string>();
    let total = 0;
    for (const entry of entries) {
        const key = canonicalJson(entry);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
            const taxExpenses = entry.atp_tax_expenses;
            if (taxExpenses !== null && typeof taxExpenses === 'object' && !Array.isArray(taxExpenses)
                && taxExpenses.amount !== undefined && taxExpenses.amount !== null) {
                total += Number(taxExpenses.amount);
            }
        }
    }
    return total;
}

/**
 * The objective for one vector of targets (see updateRulesWithParameters): the total tax expense, as the
 * former optimizer computed it. A tax expense that is not a finite number (a taxpayer whose PBT change is 0
 * divides by 0 when its tax is shared out) is null in JSON and left out of the sum: such targets score
 * lower than their real tax. Kept as is until the specification of that case changes.
 */
export function evaluateTargets(input: IAtpInput, targets: number[]): number {
    const rules = updateRulesWithParameters(targets, input.rules);
    return sumTaxExpenses(computeAtp({...input, rules}).dataOutput);
}
