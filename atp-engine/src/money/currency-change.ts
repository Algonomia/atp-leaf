// Exchange rates between currencies, and conversion of several amounts to one currency.
import {type BigNumber, bignumberOf, divide, multiply} from './big.ts';
import type {IExchangesRates} from './exchanges-rates.ts';
import {MoneyType, type TCurrency} from './money-type.ts';

export interface IHomogenizedMoney<K extends string> {
    sharedCurrency: TCurrency;
    convertedMoney: Record<K, MoneyType>;
}

/** The exchange rates of one computation, and the conversions between currencies they allow. */
export class CurrencyChange {
    readonly _exchangesRates: IExchangesRates[];

    constructor(exchangesRates?: IExchangesRates[]) {
        this._exchangesRates = exchangesRates ?? [];
    }

    /**
     * Rate to go from currencyIn to currencyOut: direct, inverse, then through chains of rates (direct
     * links first, then inverse ones), never using a rate twice on one path.
     */
    getRates(currencyIn: TCurrency, currencyOut: TCurrency,
             branch: Set<IExchangesRates> = new Set<IExchangesRates>()): BigNumber | undefined {
        if (currencyIn === currencyOut) {
            return bignumberOf(1);
        }
        const fromIn = this._exchangesRates.filter(rate => rate.currency_in === currencyIn);
        const toIn = this._exchangesRates.filter(rate => rate.currency_out === currencyIn);
        const direct = fromIn.find(rate => rate.currency_out === currencyOut);
        if (direct) {
            return bignumberOf(direct.rate);
        }
        const inverse = toIn.find(rate => rate.currency_in === currencyOut);
        if (inverse) {
            return divide(bignumberOf(1), bignumberOf(inverse.rate));
        }
        const chained = fromIn.map(rate => {
            if (!branch.has(rate)) {
                const nextBranch = new Set(branch);
                nextBranch.add(rate);
                const next = this.getRates(rate.currency_out, currencyOut, nextBranch);
                if (next) {
                    return multiply(bignumberOf(rate.rate), next);
                }
            }
            return undefined;
        }).find(rate => rate !== undefined);
        if (chained) {
            return chained;
        }
        const inverseChained = toIn.map(rate => {
            if (!branch.has(rate)) {
                const nextBranch = new Set(branch);
                nextBranch.add(rate);
                const next = this.getRates(rate.currency_in, currencyOut, nextBranch);
                if (next) {
                    return multiply(divide(bignumberOf(1), bignumberOf(rate.rate)), next);
                }
            }
            return undefined;
        }).find(rate => rate !== undefined);
        return inverseChained || undefined;
    }

    /**
     * When every defined amount shares one currency (and, with forceLocalCurrency, that currency is the
     * local one), amounts are kept as they are. Otherwise each non-zero amount with a currency is
     * converted to localCurrency. A missing amount becomes 0 without currency.
     */
    homogenizeMoney<K extends string>(localCurrency: TCurrency, inputsMoney: Record<K, MoneyType | undefined>,
                                      forceLocalCurrency = false): IHomogenizedMoney<K> {
        const entries = Object.entries(inputsMoney) as [K, MoneyType | undefined][];
        const first = entries.find(([_key, money]) => money?.currency !== undefined);
        const firstCurrency = first ? first[1]?.currency : undefined;
        let isShared = entries.every(([_key, money]) => money?.currency === undefined || money.currency === firstCurrency);
        if (forceLocalCurrency && isShared && firstCurrency !== localCurrency && localCurrency) {
            isShared = false;
        }
        const converted = {} as Record<K, MoneyType>;
        entries.forEach(([key, money]) => {
            if (money !== undefined) {
                if (isShared || money.amount.equals(0) || money.currency === undefined) {
                    converted[key] = money;
                } else {
                    const rate = this.getRates(money.currency, localCurrency);
                    if (!rate) {
                        throw new Error(`Missing rate for moneys: ${localCurrency} | ${money.currency}`);
                    }
                    converted[key] = new MoneyType(divide(money.amount, rate), localCurrency);
                }
            } else {
                converted[key] = new MoneyType(bignumberOf(0));
            }
        });
        return {sharedCurrency: isShared ? firstCurrency : localCurrency, convertedMoney: converted};
    }
}
