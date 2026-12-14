// Typed wrappers over the mathjs calls the engine makes. Each wrapper is one mathjs call with the same
// arguments as before (numbers stay numbers, BigNumbers stay BigNumbers), so results are unchanged:
// mathjs converts mixed operands to BigNumber (default precision 64), exactly as the untyped calls did.
import * as math from 'mathjs';
import type {BigNumber} from 'mathjs';

export type {BigNumber};
type TOperand = BigNumber | number;

/** math.bignumber on an unchecked input value (mathjs validates it at run time, as before). */
export function bignumberOf(value: unknown): BigNumber {
    return math.bignumber(value as BigNumber);
}

export function add(x: TOperand, y: TOperand): BigNumber {
    return math.add(x, y) as BigNumber;
}

export function subtract(x: TOperand, y: TOperand): BigNumber {
    return math.subtract(x, y) as BigNumber;
}

export function multiply(x: TOperand, y: TOperand): BigNumber {
    return math.multiply(x, y) as BigNumber;
}

export function divide(x: TOperand, y: TOperand): BigNumber {
    return math.divide(x, y) as BigNumber;
}

export function prod(...values: TOperand[]): BigNumber {
    return math.prod(...values) as BigNumber;
}

export function max(...values: TOperand[]): BigNumber {
    return math.max(...values) as BigNumber;
}

export function min(...values: TOperand[]): BigNumber {
    return math.min(...values) as BigNumber;
}

export function toNumber(value: BigNumber): number {
    return math.number(value);
}
