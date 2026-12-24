// The search (WebAssembly): convergence on standard functions, reproducibility, independence of interleaved
// searches, bounds, infinite values, exact resume and termination.
import {describe, expect, it} from 'vitest';
import {type CmaesSearch, createCmaesSearch} from '../index.js';

type TFunction = (x: number[]) => number;

// Optimum inside the cube, away from the centre and different on each coordinate.
const optimum = (n: number): number[] => Array.from({length: n}, (_, i) => 0.2 + 0.6 * (i / Math.max(1, n - 1)));
const sphere = (n: number): TFunction => {
    const o = optimum(n);
    return x => x.reduce((sum, v, i) => sum + (v - o[i]) ** 2, 0);
};
const ellipsoid = (n: number): TFunction => {
    const o = optimum(n);
    return x => x.reduce((sum, v, i) => sum + 10 ** (6 * i / Math.max(1, n - 1)) * (v - o[i]) ** 2, 0);
};
const rosenbrock = (n: number): TFunction => {
    const o = optimum(n);
    return x => {
        const u = x.map((v, i) => 1 + 4 * (v - o[i]));
        let sum = 0;
        for (let i = 0; i < n - 1; i++) {
            sum += 100 * (u[i + 1] - u[i] ** 2) ** 2 + (1 - u[i]) ** 2;
        }
        return sum;
    };
};

async function minimize(f: TFunction, n: number, options: {seed?: number; generations?: number; x0?: number} = {}):
    Promise<{search: CmaesSearch; history: number[][][]}> {
    const search = await createCmaesSearch({x0: Array<number>(n).fill(options.x0 ?? 0.5), sigma0: 0.1, seed: options.seed ?? 1});
    const history: number[][][] = [];
    while (search.stopReason() === undefined && history.length < (options.generations ?? 5000)) {
        const candidates = search.ask();
        history.push(candidates);
        search.tell(candidates.map(f));
    }
    return {search, history};
}

describe('convergence', () => {
    it.each([
        ['sphere', sphere, 1, 1e-12],
        ['sphere', sphere, 10, 1e-12],
        ['ellipsoid (condition 1e6)', ellipsoid, 10, 1e-10],
        ['rosenbrock', rosenbrock, 10, 1e-10],
        ['sphere', sphere, 40, 1e-12],
    ] as const)('minimizes the %s in %i dimensions', async (_name, make, n, target) => {
        const {search} = await minimize(make(n), n);
        expect(search.best().value).toBeLessThan(target);
        expect(search.best().x.every((v, i) => Math.abs(v - optimum(n)[i]) < 1e-3)).toBe(true);
        expect(['tolfun', 'tolfunhist', 'tolx']).toContain(search.stopReason());
        search.destroy();
    });

    it('has the default population size 4 + 3 ln n', async () => {
        for (const n of [1, 2, 10, 111, 300]) {
            const search = await createCmaesSearch({x0: Array<number>(n).fill(0.5), sigma0: 0.1, seed: 1});
            expect(search.lambda).toBe(4 + Math.floor(3 * Math.log(n)));
            search.destroy();
        }
    });
});

describe('reproducibility and independence', () => {
    it('is reproducible with a seed', async () => {
        const run = async (seed: number): Promise<number[][][]> => (await minimize(sphere(20), 20, {seed, generations: 30})).history;
        expect(await run(7)).toEqual(await run(7));
        expect(await run(7)).not.toEqual(await run(8));
    });

    it('is not disturbed by another search interleaved with it', async () => {
        const f = sphere(20);
        const {history: alone} = await minimize(f, 20, {seed: 3, generations: 30});
        const first = await createCmaesSearch({x0: Array<number>(20).fill(0.5), sigma0: 0.1, seed: 3});
        const interleaved: number[][][] = [];
        for (let g = 0; g < 30; g++) {
            const candidates = first.ask();
            interleaved.push(candidates);
            const second = await createCmaesSearch({x0: Array<number>(5).fill(0.1), sigma0: 0.2, seed: 100 + g});
            second.tell(second.ask().map(sphere(5)));
            second.destroy();
            first.tell(candidates.map(f));
        }
        first.destroy();
        expect(interleaved).toEqual(alone);
    });

    it('resumes exactly from a state', async () => {
        const f = ellipsoid(12);
        const {search, history} = await minimize(f, 12, {seed: 9, generations: 60});
        const reference = await createCmaesSearch({x0: Array<number>(12).fill(0.5), sigma0: 0.1, seed: 9});
        for (let g = 0; g < 30; g++) {
            reference.tell(reference.ask().map(f));
        }
        const resumed = await createCmaesSearch({state: Array.from(reference.state())});
        reference.destroy();
        for (let g = 30; g < 60; g++) {
            const candidates = resumed.ask();
            expect(candidates).toEqual(history[g]);
            resumed.tell(candidates.map(f));
        }
        expect(resumed.best()).toEqual(search.best());
        expect(resumed.evaluations).toBe(search.evaluations);
        expect(resumed.iterations).toBe(60);
        resumed.destroy();
        search.destroy();
    });

    it('rejects what is not a state, and a state between ask and tell', async () => {
        await expect(createCmaesSearch({state: [1, 2, 3]})).rejects.toThrow('Not a search state');
        const search = await createCmaesSearch({x0: [0.5, 0.5], sigma0: 0.1, seed: 1});
        const state = search.state();
        state[2] = 3; // another dimension
        await expect(createCmaesSearch({state})).rejects.toThrow('Not a search state');
        search.ask();
        expect(() => search.state()).toThrow('between ask() and tell()');
        search.destroy();
    });

    it('rejects legacy checkpoints, inconsistent counters and damaged winners', async () => {
        const search = await createCmaesSearch({x0: [0.5], sigma0: 0.1, seed: 1});
        search.tell(search.ask().map(sphere(1)));
        for (const [index, value] of [
            [1, 1], // old plateau and score semantics
            [6, 2], // more generations than the recorded histories
            [8, 0], // evaluations missing
            [10, -Infinity], // non-finite winner
            [10, -1], // better than any evaluation in the history
            [12, 1.1], // winner outside the unit cube
        ]) {
            const state = search.state();
            state[index] = value;
            await expect(createCmaesSearch({state})).rejects.toThrow('Not a search state');
        }
        search.destroy();
    });
});

describe('bounds and values', () => {
    it('keeps candidates in the unit cube, even from a corner, and reaches an optimum on the bound', async () => {
        const n = 30;
        const f: TFunction = x => x.reduce((sum, v) => sum + v, 0); // minimum at the corner 0
        const search = await createCmaesSearch({x0: Array<number>(n).fill(1), sigma0: 0.1, seed: 3});
        for (let g = 0; g < 300; g++) {
            const candidates = search.ask();
            for (const x of candidates) {
                expect(x.every(v => v >= 0 && v <= 1)).toBe(true);
            }
            search.tell(candidates.map(f));
        }
        expect(search.best().value).toBeLessThan(1e-3);
        search.destroy();
    });

    it('starts exactly at x0 in the mean, bounds included', async () => {
        // A tiny step size: the candidates are x0 to within it.
        for (const x0 of [[0, 1, 0.5], [0.04, 0.93, 0.1]]) {
            const search = await createCmaesSearch({x0, sigma0: 1e-9, seed: 1});
            for (const candidate of search.ask()) {
                candidate.forEach((v, i) => expect(v).toBeCloseTo(x0[i], 6));
            }
            search.destroy();
        }
    });

    it('ranks infinite and NaN values last, and reports the best finite one', async () => {
        const f = sphere(6);
        // Half of the cube is infeasible.
        const g: TFunction = x => (x[0] > 0.5 ? Infinity : x[1] > 0.9 ? Number.NaN : f(x));
        const search = await createCmaesSearch({x0: Array<number>(6).fill(0.6), sigma0: 0.1, seed: 2});
        for (let k = 0; k < 200 && search.stopReason() === undefined; k++) {
            search.tell(search.ask().map(g));
        }
        expect(Number.isFinite(search.best().value)).toBe(true);
        expect(search.best().x[0]).toBeLessThanOrEqual(0.5);
        expect(search.best().value).toBeLessThan(1e-6);
        search.destroy();
    });

    it('has no best before any finite value', async () => {
        const search = await createCmaesSearch({x0: [0.5, 0.5], sigma0: 0.1, seed: 1});
        search.tell(search.ask().map(() => Infinity));
        expect(search.best().value).toBe(Infinity);
        search.destroy();
    });

    it('can recover after resuming an infeasible population with one free coordinate', async () => {
        const search = await createCmaesSearch({x0: [0.5], sigma0: 0.1, seed: 2});
        for (let g = 0; g < 3; g++) {
            search.ask();
            search.tell([NaN, Infinity, -Infinity, NaN]);
            expect(search.stopReason()).toBeUndefined();
            expect(search.best().value).toBe(Infinity);
        }
        const resumed = await createCmaesSearch({state: search.state()});
        const candidates = resumed.ask();
        expect(candidates).toEqual(search.ask());
        resumed.tell([-Infinity, NaN, 5, Infinity]);
        expect(resumed.best()).toEqual({x: candidates[2], value: 5});
        resumed.destroy();
        search.destroy();
    });
});

describe('termination', () => {
    it('keeps exploring when just the best two of seven tie', async () => {
        const search = await createCmaesSearch({x0: [0.5, 0.5, 0.5], sigma0: 0.1, seed: 4});
        for (let g = 0; g < 12; g++) {
            search.ask();
            search.tell([4, 1, 6, 3, 5, 1, 2]);
            expect(search.stopReason()).toBeUndefined();
        }
        search.ask();
        search.tell([4, 1, 6, 3, 5, 0, 2]);
        expect(search.best().value).toBe(0);
        search.destroy();
    });

    it('resets the plateau on progress and preserves its length across resume', async () => {
        const search = await createCmaesSearch({x0: [0.5, 0.5, 0.5], sigma0: 0.1, seed: 4});
        // Six of seven tie, but the tied score keeps falling until the last nine generations.
        for (let g = 0; g < 21; g++) {
            const best = Math.max(0, 11 - g);
            search.ask();
            search.tell([best, best, best, 20, best, best, best]);
            expect(search.stopReason()).toBeUndefined();
        }
        const resumed = await createCmaesSearch({state: search.state()});
        expect(resumed.ask()).toEqual(search.ask());
        resumed.tell([0, 0, 0, 20, 0, 0, 0]);
        expect(resumed.stopReason()).toBe('tolflatfitness');
        resumed.destroy();
        search.destroy();
    });

    it('stops after ten generations without improvement on a flat function', async () => {
        const {search, history} = await minimize(() => 42, 8, {seed: 1});
        expect(search.stopReason()).toBe('tolflatfitness');
        expect(history).toHaveLength(11);
        search.destroy();
    });

    it('stops when every value is infinite for long', async () => {
        const {search} = await minimize(() => Infinity, 4, {seed: 1});
        expect(search.stopReason()).toBeDefined();
        search.destroy();
    });

    it('stops on a function that stagnates', async () => {
        // Values that do not improve, but are not flat either.
        let k = 0;
        const {search, history} = await minimize(() => ((k++ * 7919) % 1000) / 1000, 4, {seed: 1});
        expect(search.stopReason()).toBeDefined();
        expect(history.length).toBeGreaterThan(10);
        search.destroy();
    });
});

describe('inputs', () => {
    it('rejects invalid settings and a generation of the wrong size', async () => {
        await expect(createCmaesSearch({x0: [1.5], sigma0: 0.1})).rejects.toThrow(RangeError);
        await expect(createCmaesSearch({x0: [], sigma0: 0.1})).rejects.toThrow(RangeError);
        await expect(createCmaesSearch({x0: [0.5], sigma0: 0})).rejects.toThrow(RangeError);
        await expect(createCmaesSearch({x0: [0.5], sigma0: 0.1, seed: 0})).rejects.toThrow(RangeError);
        const search = await createCmaesSearch({x0: [0.5, 0.5], sigma0: 0.1, seed: 1});
        expect(() => search.tell([1, 2, 3, 4, 5, 6])).toThrow('tell() without ask()');
        search.ask();
        expect(() => search.tell([1])).toThrow(RangeError);
        search.destroy();
    });

    it('draws a seed when none is given', async () => {
        const a = await createCmaesSearch({x0: [0.5, 0.5], sigma0: 0.1});
        const b = await createCmaesSearch({x0: [0.5, 0.5], sigma0: 0.1});
        expect(a.ask()).not.toEqual(b.ask());
        a.destroy();
        b.destroy();
    });
});

describe('lifetime', () => {
    it('cannot be used once destroyed', async () => {
        const search = await createCmaesSearch({x0: [0.5, 0.5], sigma0: 0.1, seed: 1});
        search.destroy();
        search.destroy();
        expect(() => search.ask()).toThrow('The search was destroyed');
    });
});
