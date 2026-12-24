// An amount (BigNumber) and an optional currency.
import {add, type BigNumber, bignumberOf, prod, subtract, toNumber} from './big.ts';
import type {CurrencyChange} from './currency-change.ts';

/** A currency code; null when it comes from a null input value (kept as is, like undefined). */
export type TCurrency = string | null | undefined;

export interface IMoneyJson {
    amount: number;
    currency: TCurrency;
}

export interface IMoneyOptions {
    /** Converts the operands to one currency (the computation's exchange rates). */
    currencyChange: CurrencyChange;
    targetCurrency?: TCurrency;
}

export class MoneyType {
    amount: BigNumber;
    currency?: TCurrency;

    constructor(amount: BigNumber, currency?: TCurrency) {
        this.amount = amount;
        this.currency = currency;
    }

    /**
     * Reads `key` from an input object: a number (or numeric string) gives a MoneyType without currency,
     * an object with an `amount` uses its currency when supplied.
     */
    static moneyTypeParser(key: string, jsonObject: Record<string, unknown>): MoneyType | undefined {
        const value = jsonObject[key];
        if (value === undefined) {
            return undefined;
        }
        if (typeof value === 'number' || !isNaN(Number(value))) {
            return new MoneyType(bignumberOf(value));
        }
        if (isMoneyLike(value)) {
            return new MoneyType(bignumberOf(value.amount), value.currency == null ? undefined : String(value.currency));
        }
        throw new Error(`Wrong type for key "${key}", should be: MoneyType or number`);
    }

    toJSON(): IMoneyJson {
        return {amount: toNumber(this.amount), currency: this.currency};
    }

    copy(): MoneyType {
        return new MoneyType(this.amount, this.currency);
    }

    add(money: (MoneyType | undefined)[], options: IMoneyOptions): MoneyType {
        return this._modify((x, y) => add(x, y), options.currencyChange, options.targetCurrency, ...money);
    }

    subtract(money: (MoneyType | undefined)[], options: IMoneyOptions): MoneyType {
        return this._modify((x, y) => subtract(x, y), options.currencyChange, options.targetCurrency, ...money);
    }

    invert(): MoneyType {
        return new MoneyType(prod(bignumberOf(-1), this.amount), this.currency);
    }

    weight(coefficient: BigNumber): MoneyType {
        return new MoneyType(prod(coefficient, this.amount), this.currency);
    }

    // All operands must share the output currency, including the running taxpayer total.
    private _modify(operation: (x: BigNumber, y: BigNumber) => BigNumber, currencyChange: CurrencyChange,
                    targetCurrency: TCurrency, ...money: (MoneyType | undefined)[]): MoneyType {
        const inputs: Record<string, MoneyType | undefined> = {};
        [this, ...money].forEach((m, index) => {
            inputs[index] = m;
        });
        const homogenized = currencyChange.homogenizeMoney(targetCurrency ?? this.currency, inputs);
        let amount = bignumberOf(homogenized.convertedMoney[0].amount);
        Object.keys(homogenized.convertedMoney).slice(1).forEach(key => {
            amount = operation(amount, homogenized.convertedMoney[key].amount);
        });
        return new MoneyType(amount, homogenized.sharedCurrency);
    }
}

function isMoneyLike(value: unknown): value is {amount: unknown; currency?: unknown} {
    // Object.keys(value).includes('amount'), as before (a non-numeric string has no "amount" key).
    return Object.keys(value as object).includes('amount');
}
