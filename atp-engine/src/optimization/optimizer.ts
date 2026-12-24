// CMA-ES works on the unit cube of the movable coordinates. Only evaluations are rounded.
import {type CmaesSearch, createCmaesSearch} from '@algonomia/atp-cmaes';
import {expand, gridBounds, project, scale} from './bounds.ts';

const SIGMA0 = 0.1;
const STALL_GENERATIONS = 10;
const ZERO_TOLERANCE = 1e-12;
const STATE_VERSION = 2;

export interface IOptimizerSettings {
    /** Wall time, in seconds. */
    maxTime: number;
    /** CMA-ES generations, at least 1. */
    maxIterations: number;
    /** Percent improvement required over STALL_GENERATIONS. A negative value disables the test. */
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
    /** Objective evaluated at x0. Non-finite means the start is ineligible. */
    fbestRef: number;
    settings: IOptimizerSettings;
    seed?: number;
    /** A state() of an earlier optimizer on the same objective and bounds. */
    state?: Uint8Array;
    log?: (message: string) => void;
}

interface IPoint {
    x: number[];
    value: number;
}

/** Asks feasible targets and minimizes the values supplied for each generation. */
export class Optimizer {
    stopReason: string | undefined;
    private _iteration = 0;
    private _stall = 0;
    private _pending = false;
    private readonly _start = performance.now();
    private _fbestRef: number;

    private constructor(private readonly _search: CmaesSearch | undefined, private readonly _startPoint: IPoint,
                        private readonly _lower: number[], private readonly _upper: number[],
                        private readonly _settings: IOptimizerSettings, private readonly _log: (message: string) => void) {
        this._fbestRef = this._best().value;
        const reason = _search?.stopReason();
        if (!_search) {
            this.stopReason = 'All targets are fixed';
        } else if (reason !== undefined) {
            this.stopReason = `cma: ${reason}`;
        }
    }

    /** x0 and its score must describe the same feasible, four-decimal point. */
    static async create(x0: number[], lower: number[], upper: number[], options: IOptimizerOptions): Promise<Optimizer> {
        if (!(options.settings.maxIterations >= 1)) {
            throw new RangeError('maxIterations must be at least 1');
        }
        if (!x0.length || x0.length !== lower.length || upper.length !== lower.length) {
            throw new RangeError(`The starting point has ${x0.length} values for ${lower.length} lower and ${upper.length} upper bounds`);
        }
        const grid = gridBounds(lower, upper);
        const point = project(x0, grid.lower, grid.upper);
        if (point.some((v, i) => v !== x0[i])) {
            throw new RangeError('The starting point must be on the four-decimal grid within the target bounds');
        }
        const start = {x: point, value: Number.isFinite(options.fbestRef) ? options.fbestRef : Infinity};
        const log = options.log ?? (() => undefined);
        const free = scale(point, grid.lower, grid.upper).filter((_, i) => grid.lower[i] !== grid.upper[i]);
        let search: CmaesSearch | undefined;
        if (free.length) {
            if (options.state) {
                search = await Optimizer._resume(options.state, grid.lower, grid.upper, free.length, start, log);
            }
            search ??= await createCmaesSearch({x0: free, sigma0: SIGMA0, seed: options.seed});
        }
        return new Optimizer(search, start, grid.lower, grid.upper, options.settings, log);
    }

    private static async _resume(bytes: Uint8Array, lower: number[], upper: number[], dimension: number,
                                 start: IPoint, log: (message: string) => void): Promise<CmaesSearch | undefined> {
        const n = lower.length;
        try {
            // Copy only the supplied view (it may be an unaligned slice of a pooled Node Buffer).
            const state = bytes.byteLength % 8 ? undefined : new Float64Array(new Uint8Array(bytes).buffer);
            if (!state || state[0] !== STATE_VERSION) {
                throw new RangeError('Not a search state');
            }
            if (state[1] !== n || lower.some((v, i) => state[2 + i] !== v || state[2 + n + i] !== upper[i])) {
                log('The previous optimization does not match these rules; starting afresh');
                return undefined;
            }
            const x = Array.from(state.subarray(2 + 2 * n, 2 + 3 * n));
            const value = state[2 + 3 * n];
            if (x.length !== n || project(x, lower, upper).some((v, i) => v !== x[i])
                || !(Number.isFinite(value) || value === Infinity)) {
                throw new RangeError('Not a search state');
            }
            const search = await createCmaesSearch({state: state.subarray(3 + 3 * n)});
            if (search.dimension !== dimension) {
                search.destroy();
                throw new RangeError('Wrong number of free targets');
            }
            if (value < start.value) {
                start.x = x;
                start.value = value;
            }
            return search;
        } catch (error) {
            log(`Cannot resume the previous optimization (${error instanceof Error ? error.message : String(error)}); starting afresh`);
            return undefined;
        }
    }

    get evaluations(): number {
        return this._search?.evaluations ?? 0;
    }

    ask(): number[][] {
        if (!this._search || this.stopReason !== undefined) {
            throw new Error(`The optimization has stopped: ${this.stopReason}`);
        }
        const candidates = this._search.ask();
        this._pending = true;
        return candidates.map(x => expand(x, this._lower, this._upper));
    }

    tell(values: number[]): string | undefined {
        if (!this._pending || !this._search) {
            throw new Error('tell() without ask()');
        }
        this._search.tell(values);
        this._pending = false;
        const {maxTime, maxIterations, improvementThreshold} = this._settings;
        const elapsed = this._elapsed();
        const fbest = this._best().value;
        this._log(`Iteration ${this._iteration}, Best result so far: ${fbest}, Time: ${elapsed}`);
        if (elapsed > maxTime) {
            this.stopReason = `Stopping early: time limit exceeded ${maxTime} seconds`;
            return this.stopReason;
        }
        if (improvementThreshold >= 0 && Number.isFinite(fbest)) {
            const tolerance = this._fbestRef === 0 ? ZERO_TOLERANCE : Math.abs(this._fbestRef) * (improvementThreshold / 100);
            if (!Number.isFinite(this._fbestRef) || this._fbestRef - fbest > tolerance) {
                this._fbestRef = fbest;
                this._stall = 0;
            } else if (++this._stall >= STALL_GENERATIONS) {
                this.stopReason = `Stopping early: improvement smaller than ${improvementThreshold}% over the last ${STALL_GENERATIONS} iterations`;
                return this.stopReason;
            }
        }
        this._iteration++;
        if (this._iteration >= maxIterations) {
            this.stopReason = `Stopping early: iteration limit reached (${maxIterations} iterations)`;
            return this.stopReason;
        }
        const reason = this._search.stopReason();
        this.stopReason = reason === undefined ? undefined : `cma: ${reason}`;
        return this.stopReason;
    }

    private _best(): IPoint {
        const best = this._search?.best();
        return best && Number.isFinite(best.value) && best.value < this._startPoint.value
            ? {x: expand(best.x, this._lower, this._upper), value: best.value}
            : this._startPoint;
    }

    result(): IOptimizerResult {
        const best = this._best();
        if (!Number.isFinite(best.value)) {
            throw new Error('No feasible candidate with a finite objective value');
        }
        return {
            optimalValues: [...best.x],
            optimalValue: best.value,
            evaluations: this.evaluations,
            iterations: this._search?.iterations ?? 0,
            timeElapsed: this._elapsed(),
            stopReason: this.stopReason ?? '',
        };
    }

    /** CMA-ES stores only points it proposed. Save the starting incumbent and coordinate mapping too. */
    state(): Uint8Array {
        const search = this._search?.state();
        const header = [STATE_VERSION, this._lower.length, ...this._lower, ...this._upper, ...this._startPoint.x, this._startPoint.value];
        const state = new Float64Array(header.length + (search?.length ?? 0));
        state.set(header);
        if (search) {
            state.set(search, header.length);
        }
        return new Uint8Array(state.buffer);
    }

    destroy(): void {
        this._search?.destroy();
    }

    private _elapsed(): number {
        return (performance.now() - this._start) / 1000;
    }
}
