import {getValueFromKeyIfTypeCompatibleMandatory} from '../parsing/parsing.ts';

export interface IExchangesRates {
    currency_in: string;
    currency_out: string;
    rate: number;
}

export function exchangesRatesParser(jsonData?: Record<string, unknown>[]): IExchangesRates[] | undefined {
    return jsonData?.map(entry => ({
        currency_in: getValueFromKeyIfTypeCompatibleMandatory('currency_in', entry, 'string'),
        currency_out: getValueFromKeyIfTypeCompatibleMandatory('currency_out', entry, 'string'),
        rate: getValueFromKeyIfTypeCompatibleMandatory('rate', entry, 'number'),
    }));
}
