const SCALE = 10 ** 4;

// Round to nearest, ties to even, as in numpy.rint.
function rounded(x: number): number {
    const scaled = x * SCALE;
    const r = Math.round(scaled);
    return (Math.abs(scaled - Math.trunc(scaled)) === 0.5 && r % 2 !== 0 ? r - 1 : r) / SCALE;
}

/** Inclusive endpoints of the four-decimal grid. Compare in target units: e.g. 0.0003 * 1e4 is just below 3. */
export function gridBounds(lower: number[], upper: number[]): {lower: number[]; upper: number[]} {
    const first: number[] = [];
    const last: number[] = [];
    lower.forEach((lo, i) => {
        const hi = upper[i];
        const l = Math.round(lo * SCALE);
        const h = Math.round(hi * SCALE);
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isSafeInteger(l) || !Number.isSafeInteger(h) || lo > hi) {
            throw new RangeError(`Invalid target bounds at index ${i}: [${lo}, ${hi}]`);
        }
        first[i] = (l / SCALE < lo ? l + 1 : l) / SCALE;
        last[i] = (h / SCALE > hi ? h - 1 : h) / SCALE;
        if (first[i] > last[i]) {
            throw new RangeError(`No four-decimal target at index ${i} in [${lo}, ${hi}]`);
        }
    });
    return {lower: first, upper: last};
}

/** Project a start or a candidate onto the feasible grid. Bounds must be grid endpoints. */
export function project(values: number[], lower: number[], upper: number[]): number[] {
    return values.map((value, i) => Math.min(upper[i], Math.max(lower[i], rounded(value))));
}

export function scale(values: number[], lower: number[], upper: number[]): number[] {
    return values.map((v, i) => lower[i] === upper[i] ? 0 : (v - lower[i]) / (upper[i] - lower[i]));
}

/** Expand a unit cube point, inserting fixed coordinates at their original indices. */
export function expand(scaled: number[], lower: number[], upper: number[]): number[] {
    let j = 0;
    return project(lower.map((lo, i) => lo === upper[i] ? lo : lo + scaled[j++] * (upper[i] - lo)), lower, upper);
}
