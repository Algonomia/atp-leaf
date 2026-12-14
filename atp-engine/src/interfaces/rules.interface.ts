import type {MoneyType} from '../money/money-type.ts';

export type TRechargingMethods = [ERechargingMethod, ERechargingMethod, ERechargingMethod];

export interface IRules {
    atp_benchmark_first_quartil?: number;
    atp_benchmark_third_quartil?: number;
    atp_benchmark_target_below?: number;
    atp_benchmark_target_in?: number;
    atp_benchmark_target_above?: number;
    atp_tp_method?: ETPMethod;
    atp_date_inf?: Date;
    atp_date_sup?: Date;
    atp_accounting_impact_for_declaring?: EAccountingImpact;
    atp_accounting_impact_for_counterpart?: EAccountingImpact;
    atp_tax_losses_carryforward_depreciation?: number;
    atp_tax_loss_carryforward_ceiling_for_use?: MoneyType;
    atp_share_of_tax_losses_carryfoward?: number;
    atp_in_scope?: boolean;
    atp_rule_application_modulation?: ERuleApplicationModulation[];
    atp_tax_rate?: number;
    atp_royalties_wht_rates?: number;
    atp_royalties_wht_base?: number;
    atp_royalties_wht_deductibility?: number;
    atp_royalties_specific_rate?: number;
    atp_royalties_rate_of_exemption?: number;
    atp_royalties_tax_credits?: number;
    atp_recharging_method_kpi?: string;
    atp_recharging_method_tpa_negative?: TRechargingMethods;
    atp_recharging_method_tpa_null?: TRechargingMethods;
    atp_recharging_method_tpa_positive?: TRechargingMethods;
    [atp_segmentation: string]: unknown;
}

export enum ETPMethod {
    TNMM_ROA = 'TNMM ROA',
    TNMM_ROCE = 'TNMM ROCE',
    TNMM_ROS = 'TNMM ROS',
    TNMM_ROOGS = 'TNMM ROOGS',
    TNMM_ROCOGS = 'TNMM ROCOGS',
    TNMM_ROOE = 'TNMM ROOE',
    TNMM_ROC = 'TNMM ROC',
    ROYALTY = 'Royalty',
}

export enum ERuleApplicationModulation {
    APPLY_IF_INFERIOR = 1,
    APPLY_IF_SUPERIOR = 2,
    APPLY_IF_INSIDE = 3,
}

export enum ENoTPARuleApplicationModulation {
    NO_TPA = 4,
}

export enum EAccountingImpact {
    ONLY_PROFIT_INDICATOR = 1,
    OPERATING_EXPENSES = 2,
    SALES = 3,
    COGS = 4,
}

export enum EKPIName {
    RETURN_ON_ASSET = 1,
    RETURN_ON_CAPITAL_EMPLOYED = 2,
    RETURN_ON_SALES = 3,
    RETURN_ON_OUT_OF_GROUP_SALES = 4,
    RETURN_ON_COSTS_OF_GOODS_SOLDS = 5,
    RETURN_ON_OPERATING_EXPENSES_BERRY_RATIO = 6,
    RETURN_ON_COSTS = 7,
    ROYALTY_RATE = 8,
}

export enum ERechargingMethod {
    CREDIT_NOTE = 'Credit Note',
    DEBIT_NOTE = 'Debit Note',
    MARKET_SUBSIDY = 'Market Subsidy',
}
