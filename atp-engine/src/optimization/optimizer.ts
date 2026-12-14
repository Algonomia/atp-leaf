// The search of the targets: CMA-ES (@algonomia/atp-cmaes) on the targets scaled to [0, 1], with the stopping rules of
// the optimization (time, iterations, improvement) on top of the search's own.
import {type CmaesSearch, createCmaesSearch} from '@algonomia/atp-cmaes';

const SIGMA0 = 0.1;
/** Generations without an improvement above the threshold before stopping. */
const STALL_GENERATIONS = 10;
const TARGET_DECIMALS = 10 ** 4;

export interface IOptimizerSettings {
    /** Wall time, in seconds. */
    maxTime: number;
    /** CMA-ES generations, at least 1. */
    maxIterations: number;
    /** Percent of improvement of the best value under which, for STALL_GENERATIONS generations, the search stops. */
    improvementThreshold: number;
}

export interface IOptimizerResult {
    optimalValues: number[];
    optimalValue: number;
    evaluations: number;
    /** Generations, those of the resumed search included. */
    iterations: number;
    /** Seconds since the optimizer was created. */
    timeElapsed: number;
    stopReason: string;
}

export interface IOptimizerOptions {
    /** The value of x0: improvements are measured from it, and it is the result while no value is finite. */
    fbestRef: number;
    settings: IOptimizerSettings;
    seed?: number;
    /** A state() of an earlier optimizer on the same bounds, to continue its search (the seed is then ignored). */
    state?: Uint8Array;
    log?: (message: string) => void;
}

// To the nearest integer, ties to even (numpy's rint, as the former optimizer rounded).
function rint(x: number): number {
    const r = Math.round(x);
    return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function scale(values: number[], lower: number[], upper: number[]): number[] {
    return values.map((value, i) => (value - lower[i]) / (upper[i] - lower[i]));
}

/** The targets of a point of [0, 1]^n, rounded to 4 decimals (half to even). */
export function toTargets(scaled: number[], lower: number[], upper: number[]): number[] {
    return scaled.map((x, i) => rint((x * (upper[i] - lower[i]) + lower[i]) * TARGET_DECIMALS) / TARGET_DECIMALS);
}

// The state's bytes as the search's numbers, or undefined when they cannot be.
function stateValues(state: Uint8Array): Float64Array | undefined {
    return state.byteLength > 0 && state.byteLength % 8 === 0 ? new Float64Array(state.slice().buffer) : undefined;
}

/**
 * Asks targets (rounded to 4 decimals) and is told their values (minimized), one generation at a time,
 * until a stopping rule is met. The search learns from the candidates at full precision.
 */
export class Optimizer {
    stopReason: string | undefined;
    private _iteration = 0;
    private _stall = 0;
    private _pending = false;
    private readonly _start = performance.now();
    private _fbestRef: number;

    private constructor(private readonly _search: CmaesSearch, private readonly _x0: number[], private readonly _lower: number[],
                        private readonly _upper: number[], private readonly _startValue: number,
                        private readonly _settings: IOptimizerSettings, private readonly _log: (message: string) => void) {
        this._fbestRef = _startValue;
        const reason = _search.stopReason();
        this.stopReason = reason === undefined ? undefined : `cma: ${reason}`;
    }

    /** x0, lower and upper: targets; x0 within the bounds. */
    static async create(x0: number[], lower: number[], upper: number[], options: IOptimizerOptions): Promise<Optimizer> {
        if (!(options.settings.maxIterations >= 1)) {
            throw new RangeError('maxIterations must be at least 1');
        }
        if (x0.length !== lower.length || upper.length !== lower.length) {
            throw new RangeError(`The starting point has ${x0.length} values for ${lower.length} lower and ${upper.length} upper bounds`);
        }
        const log = options.log ?? (() => undefined);
        const search = (options.state && await Optimizer._resume(options.state, lower.length, log))
            ?? await createCmaesSearch({x0: scale(x0, lower, upper), sigma0: SIGMA0, seed: options.seed});
        return new Optimizer(search, x0, lower, upper, options.fbestRef, options.settings, log);
    }

    private static async _resume(state: Uint8Array, dimension: number, log: (message: string) => void): Promise<CmaesSearch | undefined> {
        let search: CmaesSearch;
        try {
            const values = stateValues(state);
            if (!values) {
                throw new RangeError('Not a search state');
            }
            search = await createCmaesSearch({state: values});
        } catch (error) {
            log(`Cannot resume the previous optimization (${error instanceof Error ? error.message : String(error)}); starting afresh`);
            return undefined;
        }
        if (search.dimension !== dimension) {
            search.destroy();
            log('The previous optimization does not match these rules; starting afresh');
            return undefined;
        }
        return search;
    }

    get evaluations(): number {
        return this._search.evaluations;
    }

    /** The next generation, as targets. */
    ask(): number[][] {
        if (this.stopReason !== undefined) {
            throw new Error(`The optimization has stopped: ${this.stopReason}`);
        }
        const candidates = this._search.ask();
        this._pending = true;
        return candidates.map(x => toTargets(x, this._lower, this._upper));
    }

    /** The values of the generation asked, in its order; returns why the optimization stops, or undefined to go on. */
    tell(values: number[]): string | undefined {
        if (!this._pending) {
            throw new Error('tell() without ask()');
        }
        this._search.tell(values);
        this._pending = false;
        const {maxTime, maxIterations, improvementThreshold} = this._settings;
        const elapsed = this._elapsed();
        const fbest = this._search.best().value;
        this._log(`Iteration ${this._iteration}, Best result so far: ${fbest}, Time: ${elapsed}`);
        if (elapsed > maxTime) {
            this.stopReason = `Stopping early: time limit exceeded ${maxTime} seconds`;
            return this.stopReason;
        }
        // Relative to the reference: not a number (no improvement) when the reference is 0 and fbest too.
        if ((this._fbestRef - fbest) / this._fbestRef > improvementThreshold / 100) {
            this._fbestRef = fbest;
            this._stall = 0;
        }
        if (this._stall >= STALL_GENERATIONS) {
            this.stopReason = `Stopping early: improvement smaller than ${improvementThreshold}% over the last ${STALL_GENERATIONS} iterations`;
            return this.stopReason;
        }
        this._iteration++;
        this._stall++;
        if (this._iteration >= maxIterations) {
            this.stopReason = `Stopping early: iteration limit reached (${maxIterations} iterations)`;
            return this.stopReason;
        }
        const reason = this._search.stopReason();
        this.stopReason = reason === undefined ? undefined : `cma: ${reason}`;
        return this.stopReason;
    }

    /** The best targets told and their value; the start and its value while none was finite. */
    result(): IOptimizerResult {
        const best = this._search.best();
        const hasBest = Number.isFinite(best.value);
        return {
            optimalValues: hasBest ? toTargets(best.x, this._lower, this._upper) : this._x0,
            optimalValue: hasBest ? best.value : this._startValue,
            evaluations: this._search.evaluations,
            iterations: this._search.iterations,
            timeElapsed: this._elapsed(),
            stopReason: this.stopReason ?? '',
        };
    }

    /** The search, to continue it later (options.state); between a tell and the next ask. */
    state(): Uint8Array {
        return new Uint8Array(this._search.state().buffer);
    }

    destroy(): void {
        this._search.destroy();
    }

    private _elapsed(): number {
        return (performance.now() - this._start) / 1000;
    }
}
