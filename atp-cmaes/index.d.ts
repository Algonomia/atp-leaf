// CMA-ES with active covariance update on the unit cube [0, 1]^n, driven one generation at a time: ask the
// candidates, evaluate them elsewhere, tell their values (minimized). Bounds are handled by a periodic
// linear-quadratic transformation: every candidate is in the cube, none is resampled.

export type TStopReason = 'tolfun' | 'tolfunhist' | 'tolx' | 'tolupsigma' | 'conditioncov' | 'noeffectaxis' | 'noeffectcoord'
    | 'tolstagnation' | 'tolflatfitness';

export interface ICmaesSearchOptions {
    /** The start, in [0, 1]^n. */
    x0?: number[];
    /** The initial step size, relative to the unit cube. */
    sigma0?: number;
    /** A positive safe integer; without one, a random seed. */
    seed?: number;
    /** A state() of an earlier search: it continues exactly (x0, sigma0 and seed are then ignored). */
    state?: ArrayLike<number>;
}

export declare class CmaesSearch {
    private constructor();
    readonly dimension: number;
    /** Candidates per generation: 4 + floor(3 ln n). */
    readonly lambda: number;
    readonly evaluations: number;
    /** Generations told. */
    readonly iterations: number;
    /** The next generation: lambda candidates in [0, 1]^n. */
    ask(): number[][];
    /** The values of the generation asked, in its order (all non-finite values count as +Infinity). */
    tell(values: number[]): void;
    /** The termination criterion met, or undefined to go on. */
    stopReason(): TStopReason | undefined;
    /** The best candidate told so far and its value (+Infinity, and NaN coordinates, before any finite value). */
    best(): {x: number[]; value: number};
    /** The whole search (between a tell and the next ask), to resume it exactly with createCmaesSearch({state}). */
    state(): Float64Array;
    /** Frees the search's memory; it cannot be used afterwards. */
    destroy(): void;
}

/** The WebAssembly module, loaded once per thread (a few milliseconds). */
export declare function loadCmaes(): Promise<unknown>;

/** A new search from x0 and sigma0, or one resumed from a state; RangeError on invalid options or state. */
export declare function createCmaesSearch(options: ICmaesSearchOptions): Promise<CmaesSearch>;
