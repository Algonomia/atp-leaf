// Hand-maintained: keep in step with IRules (rules.interface.ts).
import {z} from 'zod';
import {bignumberOf} from '../money/big.ts';
import {MoneyType} from '../money/money-type.ts';
import {EAccountingImpact, ERechargingMethod, ERuleApplicationModulation, ETPMethod} from './rules.interface.ts';

const singleOf = (value: unknown): unknown => (Array.isArray(value) && value.length === 1 ? value[0] : value);
const dateOf = (value: unknown): unknown => (isNaN(Number(value)) ? value : new Date(value as number));
const rechargingMethods = z.tuple([z.enum(ERechargingMethod), z.enum(ERechargingMethod), z.enum(ERechargingMethod)]);

export const rulesInterfaceSchema = z.object({
    atp_benchmark_first_quartil: z.number().optional(),
    atp_benchmark_third_quartil: z.number().optional(),
    atp_benchmark_target_below: z.number().optional(),
    atp_benchmark_target_in: z.number().optional(),
    atp_benchmark_target_above: z.number().optional(),
    atp_tp_method: z.any()
        .transform(singleOf)
        .pipe(z.enum(ETPMethod))
        .optional(),
    atp_date_inf: z.any()
        .transform(dateOf)
        .pipe(z.date())
        .optional(),
    atp_date_sup: z.any()
        .transform(dateOf)
        .pipe(z.date())
        .optional(),
    atp_accounting_impact_for_declaring: z.any()
        .transform(singleOf)
        .pipe(z.enum(EAccountingImpact))
        .optional(),
    atp_accounting_impact_for_counterpart: z.any()
        .transform(singleOf)
        .pipe(z.enum(EAccountingImpact))
        .optional(),
    atp_tax_losses_carryforward_depreciation: z.number().optional(),
    atp_tax_loss_carryforward_ceiling_for_use: z.object({
        amount: z.any().optional(),
        currency: z.any().transform(value => String(value)).pipe(z.string()).optional(),
    })
        .transform(ceiling => new MoneyType(bignumberOf(ceiling.amount), ceiling.currency))
        .optional(),
    atp_share_of_tax_losses_carryfoward: z.number().optional(),
    atp_in_scope: z.any()
        .transform(value => Boolean(value))
        .pipe(z.boolean())
        .optional(),
    atp_rule_application_modulation: z.any()
        .transform(value => (Array.isArray(value) ? value.map(item => Number(item)) : [Number(value)]))
        .pipe(z.enum(ERuleApplicationModulation).array())
        .optional(),
    atp_tax_rate: z.number().optional(),
    atp_royalties_wht_rates: z.number().optional(),
    atp_royalties_wht_base: z.number().optional(),
    atp_royalties_wht_deductibility: z.number().optional(),
    atp_royalties_specific_rate: z.number().optional(),
    atp_royalties_rate_of_exemption: z.number().optional(),
    atp_royalties_tax_credits: z.number().optional(),
    atp_recharging_method_kpi: z.any()
        .transform(singleOf)
        .pipe(z.string())
        .optional(),
    atp_recharging_method_tpa_negative: z.string()
        .transform(value => splitStr(value, ';', 3))
        .pipe(rechargingMethods)
        .optional(),
    atp_recharging_method_tpa_null: z.string()
        .transform(value => splitStr(value, ';', 3))
        .pipe(rechargingMethods)
        .optional(),
    atp_recharging_method_tpa_positive: z.string()
        .transform(value => splitStr(value, ';', 3))
        .pipe(rechargingMethods)
        .optional(),
});

function splitStr(input: string, separator: string, fillArrayLength = 1): string[] {
    const parts = input.split(separator);
    if (parts.length === 1) {
        return Array<string>(fillArrayLength).fill(parts[0]);
    }
    return parts;
}
