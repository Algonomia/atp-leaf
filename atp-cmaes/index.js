// CMA-ES on the unit cube [0, 1]^n (src/: C++ on Eigen, compiled to WebAssembly: Node and browsers),
// driven one generation at a time. Each search has its own random generator. See index.d.ts.
import createAtpCmaes from './dist/atp-cmaes.mjs';

const STOP_REASONS = ['', 'tolfun', 'tolfunhist', 'tolx', 'tolupsigma', 'conditioncov', 'noeffectaxis', 'noeffectcoord',
    'tolstagnation', 'tolflatfitness'];

let modulePromise;

/** The WebAssembly module, loaded once (a few milliseconds). */
export function loadCmaes() {
    modulePromise ??= createAtpCmaes().catch(error => {
        modulePromise = undefined;
        throw error;
    });
    return modulePromise;
}

function randomSeed() {
    const [low, high] = crypto.getRandomValues(new Uint32Array(2));
    return [low || 1, high & 0x1fffff];
}

export class CmaesSearch {
    #module;
    #handle;
    #n;
    #lambda;
    #buffer;

    /** Use createCmaesSearch. */
    constructor(module, handle) {
        this.#module = module;
        this.#handle = handle;
        this.#n = module._atp_cmaes_dimension(handle);
        this.#lambda = module._atp_cmaes_lambda(handle);
        this.#buffer = module._malloc(8 * this.#n * this.#lambda);
    }

    get dimension() {
        return this.#n;
    }

    get lambda() {
        return this.#lambda;
    }

    get evaluations() {
        return this.#module._atp_cmaes_evaluations(this.#live());
    }

    get iterations() {
        return this.#module._atp_cmaes_iterations(this.#live());
    }

    /** The next generation: lambda candidates in [0, 1]^n. */
    ask() {
        this.#module._atp_cmaes_ask(this.#live(), this.#buffer);
        const heap = this.#module.HEAPF64;
        const offset = this.#buffer / 8;
        return Array.from({length: this.#lambda}, (_, c) =>
            Array.from(heap.subarray(offset + c * this.#n, offset + (c + 1) * this.#n)));
    }

    /** The values of the last generation asked, in its order (all non-finite values count as +Infinity). */
    tell(values) {
        if (values.length !== this.#lambda) {
            throw new RangeError(`${values.length} values for ${this.#lambda} candidates`);
        }
        this.#module.HEAPF64.set(values, this.#buffer / 8);
        if (this.#module._atp_cmaes_tell(this.#live(), this.#buffer) !== 0) {
            throw new Error('tell() without ask()');
        }
    }

    /** The termination criterion met ('tolfun', 'tolx'...), or undefined to go on. */
    stopReason() {
        return STOP_REASONS[this.#module._atp_cmaes_stop(this.#live())] || undefined;
    }

    /** The best candidate told so far, and its value (Infinity and NaNs before any finite value). */
    best() {
        const value = this.#module._atp_cmaes_best(this.#live(), this.#buffer);
        const offset = this.#buffer / 8;
        return {x: Array.from(this.#module.HEAPF64.subarray(offset, offset + this.#n)), value};
    }

    /** The whole search (between a tell and the next ask), to resume it exactly with createCmaesSearch({state}). */
    state() {
        const size = this.#module._atp_cmaes_state_size(this.#live());
        if (size < 0) {
            throw new Error('state() between ask() and tell()');
        }
        const out = this.#module._malloc(8 * size);
        try {
            this.#module._atp_cmaes_state(this.#handle, out);
            return new Float64Array(this.#module.HEAPF64.subarray(out / 8, out / 8 + size));
        } finally {
            this.#module._free(out);
        }
    }

    /** Frees the search's memory; it cannot be used afterwards. */
    destroy() {
        if (this.#handle) {
            this.#module._free(this.#buffer);
            this.#module._atp_cmaes_destroy(this.#handle);
            this.#handle = 0;
        }
    }

    #live() {
        if (!this.#handle) {
            throw new Error('The search was destroyed');
        }
        return this.#handle;
    }
}

/** A new search from x0 (in [0, 1]^n) and sigma0, or one resumed from a state. */
export async function createCmaesSearch({x0, sigma0, seed, state}) {
    const module = await loadCmaes();
    let handle;
    if (state !== undefined) {
        const data = state instanceof Float64Array ? state : new Float64Array(state);
        const start = module._malloc(8 * Math.max(1, data.length));
        module.HEAPF64.set(data, start / 8);
        handle = module._atp_cmaes_restore(start, data.length);
        module._free(start);
        if (!handle) {
            throw new RangeError('Not a search state');
        }
        return new CmaesSearch(module, handle);
    }
    if (!Array.isArray(x0) || x0.length === 0 || x0.some(x => !(x >= 0 && x <= 1))) {
        throw new RangeError('x0 must be a non-empty vector of values in [0, 1]');
    }
    if (!(sigma0 > 0 && Number.isFinite(sigma0))) {
        throw new RangeError('sigma0 must be a positive number');
    }
    if (seed !== undefined && !(Number.isSafeInteger(seed) && seed > 0)) {
        throw new RangeError('seed must be a positive safe integer');
    }
    const [low, high] = seed === undefined ? randomSeed() : [seed % 2 ** 32, Math.floor(seed / 2 ** 32)];
    const start = module._malloc(8 * x0.length);
    module.HEAPF64.set(x0, start / 8);
    handle = module._atp_cmaes_create(x0.length, start, sigma0, low, high);
    module._free(start);
    if (!handle) {
        throw new RangeError('Invalid search settings');
    }
    return new CmaesSearch(module, handle);
}
