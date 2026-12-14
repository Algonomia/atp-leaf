import type {MoneyType, TCurrency} from '../money/money-type.ts';
import type {
    EKPIName,
    ENoTPARuleApplicationModulation,
    ERechargingMethod,
    ERuleApplicationModulation,
    IRules,
} from './rules.interface.ts';

export interface IData {
    id?: unknown;
    // null when the input value is null
    atp_taxpayer?: string | null;
    atp_assets?: MoneyType;
    atp_capital_employed?: MoneyType;
    atp_before_sales?: MoneyType;
    atp_og_sales?: MoneyType;
    atp_cogs?: MoneyType;
    atp_before_royalty_paid?: MoneyType;
    atp_operating_expenses?: MoneyType;
    atp_profit_indicator?: MoneyType;
    atp_before_pbt?: MoneyType;
    atp_before_tax_expenses?: MoneyType;
    atp_tax_losses_carryforward_n?: MoneyType;
    atp_tax_losses_carryforward_n1?: MoneyType;
    atp_tax?: MoneyType;
    atp_firm_creation_date?: Date | null;
    atp_base_royalty?: MoneyType;
    local_currency?: TCurrency;
    [atp_segmentation: string]: unknown;
}

export interface IDataOutput extends IData {
    atp_tpa_adj_amount?: MoneyType;
    atp_tpa_positive_adj_amount?: MoneyType;
    atp_tpa_negative_adj_amount?: MoneyType;
    atp_sales?: MoneyType;
    atp_pbt?: MoneyType;
    atp_tax_expenses?: MoneyType;
    atp_royalty_paid?: MoneyType;
    atp_royalty_received?: MoneyType;
    atp_royalty_received_prod_specific_rate?: MoneyType;
    atp_taxes_losses_generated_consumed?: MoneyType;
    atp_wht_paid?: MoneyType;

    atp_kpi_value?: number;
    atp_kpi_post_tpa_value?: number;
    atp_kpi_from_rule?: EKPIName;
    atp_actual_rule_application_modulation?: ERuleApplicationModulation | ENoTPARuleApplicationModulation;
    atp_actual_target?: number;
    atp_optimal_tax_expense?: MoneyType;
    atp_optimal_tpa_positive_adj_amount?: MoneyType;
    atp_optimal_tpa_negative_adj_amount?: MoneyType;
    atp_actual_recharging_method?: ERechargingMethod;
}

export interface IDataOutputWHT extends IDataOutput {
    delta_wht_royalty_received?: MoneyType;
    delta_wht_royalty_paid?: MoneyType;
    possible_wht_royalty_tax_credits?: MoneyType;
    delta_pbt_wht_royalty_received?: MoneyType;
    delta_pbt_wht_royalty_paid?: MoneyType;
    delta_tax_wht_royalty_received?: MoneyType;
}

export interface IDataTaxPayer {
    atp_taxpayer: string;
    atp_pbt?: MoneyType;
    atp_delta_pbt?: MoneyType;
    atp_tax_expenses?: MoneyType;
    atp_tax_losses_carryforward_n?: MoneyType;
    atp_tax_losses_carryforward_n1?: MoneyType;
    atp_tlcf_consumed_init?: MoneyType;
    atp_unexplained_consumed_tlcf?: MoneyType;
    atp_tlcf_created_init?: MoneyType;
    atp_unexplained_created_tlcf?: MoneyType;
    atp_tlcf_created_new?: MoneyType;
    atp_tlcf_consumed_new?: MoneyType;
    atp_new_tlcf_n?: MoneyType;
    atp_delta_tax_init?: MoneyType;
    atp_royalty_received?: MoneyType;
    atp_royalty_received_prod_specific_rate?: MoneyType;
    atp_mean_tax_rate?: MoneyType;
    atp_delta_tax_bis?: MoneyType;
    atp_consummable_tax_credit?: MoneyType;
    atp_tax_final?: MoneyType;
    atp_delta_tax?: MoneyType;
    atp_taxes_losses_generated_consumed?: MoneyType;
    atp_wht_paid?: MoneyType;

    delta_wht_royalty_received?: MoneyType;
    delta_pbt_wht_royalty_received?: MoneyType;
    delta_pbt_wht_royalty_paid?: MoneyType;
    possible_wht_royalty_tax_credits?: MoneyType;
    delta_tax_wht_royalty_received?: MoneyType;

    rule_atp_tax_losses_carryforward_depreciation?: number;
    rule_atp_tax_loss_carryforward_ceiling_for_use?: MoneyType;
    rule_atp_share_of_tax_losses_carryfoward?: number;
    rule_atp_tax_rate?: number;

    from_data_output: IDataOutputWHT[];
}

/** A data entry and the rule that applies to it, if any. */
export type TDataWithRule = [IData, IRules | undefined];

