// The Optimizer: targets rounded within their bounds, the stopping rules and their messages, resume.
import {describe, expect, it} from 'vitest';
import {type IOptimizerOptions, type IOptimizerResult, type IOptimizerSettings, Optimizer} from '../src/optimization/optimizer.ts';

const SETTINGS: IOptimizerSettings = {maxTime: 60, maxIterations: 15, improvementThreshold: -1e300};
const LOWER = [0, 0, 0];
const UPPER = [0.3, 0.3, 0.3];
const X0 = [0.25, 0.25, 0.25];
const objective = (x: number[]): number => 1 + x.reduce((sum, v) => sum + (v - 0.1) ** 2, 0);

async function run(optimizer: Optimizer): Promise<IOptimizerResult> {
    try {
        while (optimizer.stopReason === undefined) {
            optimizer.tell(optimizer.ask().map(objective));
        }
        return optimizer.result();
    } finally {
        optimizer.destroy();
    }
}

type TOptions = Omit<Partial<IOptimizerOptions>, 'settings'> & {settings?: Partial<IOptimizerSettings>};
const create = (options: TOptions = {}): Promise<Optimizer> =>
    Optimizer.create(X0, LOWER, UPPER, {fbestRef: objective(X0), seed: 1, ...options, settings: {...SETTINGS, ...options.settings}});

describe('Optimizer', () => {
    it('asks targets rounded to 4 decimals within the bounds, and stops at the iteration limit', async () => {
        const optimizer = await create();
        for (const targets of optimizer.ask()) {
            targets.forEach((v, i) => {
                expect(v).toBeGreaterThanOrEqual(LOWER[i]);
                expect(v).toBeLessThanOrEqual(UPPER[i]);
                expect(Math.round(v * 1e4) / 1e4).toBe(v);
            });
        }
        expect(() => optimizer.ask()).not.toThrow(); // asking again replaces the pending generation
        const result = await run(optimizer);
        expect(result.iterations).toBe(15);
        expect(result.stopReason).toBe('Stopping early: iteration limit reached (15 iterations)');
        expect(objective(result.optimalValues)).toBe(result.optimalValue);
        expect(result.optimalValue).toBeLessThan(objective(X0));
    });

    it('logs each generation', async () => {
        const messages: string[] = [];
        await run(await create({settings: {maxIterations: 3}, log: message => messages.push(message)}));
        expect(messages.map(message => message.replace(/[\d.e+-]+, Time: .*/, ''))).toEqual(
            ['Iteration 0, Best result so far: ', 'Iteration 1, Best result so far: ', 'Iteration 2, Best result so far: ']);
    });

    it('runs one generation for one iteration, and needs at least one', async () => {
        expect((await run(await create({settings: {maxIterations: 1}}))).iterations).toBe(1);
        await expect(create({settings: {maxIterations: 0}})).rejects.toThrow('maxIterations must be at least 1');
    });

    it('stops when the improvement stalls', async () => {
        const result = await run(await create({seed: 2, settings: {maxIterations: 10_000, improvementThreshold: 50}}));
        expect(result.stopReason).toBe('Stopping early: improvement smaller than 50% over the last 10 iterations');
        expect(result.iterations).toBe(11);
    });

    it('stops at the time limit', async () => {
        const result = await run(await create({settings: {maxTime: 0, maxIterations: 10_000}}));
        expect(result.stopReason).toBe('Stopping early: time limit exceeded 0 seconds');
        expect(result.iterations).toBe(1);
    });

    it('stops on the search\'s own criteria', async () => {
        const result = await run(await create({settings: {maxIterations: 100_000}}));
        expect(result.stopReason).toMatch(/^cma: (tolfun|tolfunhist|tolx|tolflatfitness)$/);
    });

    it('is reproducible with a seed', async () => {
        const strip = ({timeElapsed: _time, ...rest}: IOptimizerResult): unknown => rest;
        expect(strip(await run(await create({seed: 4})))).toEqual(strip(await run(await create({seed: 4}))));
    });

    it('returns the start while no value is finite', async () => {
        const optimizer = await create({settings: {maxIterations: 2}});
        while (optimizer.stopReason === undefined) {
            optimizer.tell(optimizer.ask().map(() => Infinity));
        }
        expect(optimizer.result()).toMatchObject({optimalValues: X0, optimalValue: objective(X0)});
        optimizer.destroy();
    });

    it('rejects tell() without ask() and a starting point of the wrong size', async () => {
        const optimizer = await create();
        expect(() => optimizer.tell([1])).toThrow('tell() without ask()');
        optimizer.destroy();
        await expect(Optimizer.create([0.1], LOWER, UPPER, {fbestRef: 1, settings: SETTINGS})).rejects.toThrow(RangeError);
    });
});

describe('resume', () => {
    it('continues the search exactly', async () => {
        const whole = await create({settings: {maxIterations: 20}});
        const generations: number[][][] = [];
        while (whole.stopReason === undefined) {
            const asked = whole.ask();
            generations.push(asked);
            whole.tell(asked.map(objective));
        }
        const first = await create({settings: {maxIterations: 8}});
        await advance(first, 8);
        const state = first.state();
        first.destroy();
        const resumed = await create({seed: 99, state, settings: {maxIterations: 12}});
        for (let g = 8; g < 20; g++) {
            const asked = resumed.ask();
            expect(asked).toEqual(generations[g]);
            resumed.tell(asked.map(objective));
        }
        expect(resumed.result().iterations).toBe(20);
        expect(resumed.result().optimalValues).toEqual(whole.result().optimalValues);
        resumed.destroy();
        whole.destroy();
    });

    it('starts afresh, and says why, from a state it cannot read or one of other rules', async () => {
        const messages: string[] = [];
        const log = (message: string): void => {
            messages.push(message);
        };
        const fresh = await run(await create({settings: {maxIterations: 1}}));
        for (const state of [new Uint8Array([1, 2, 3]), new Uint8Array(64), new Uint8Array()]) {
            const result = await run(await create({state, log, settings: {maxIterations: 1}}));
            expect({...result, timeElapsed: 0}).toEqual({...fresh, timeElapsed: 0});
        }
        expect(messages.filter(message => message.startsWith('Cannot resume the previous optimization (Not a search state); starting afresh'))).toHaveLength(3);
        const other = await Optimizer.create([0.1, 0.1], [0, 0], [1, 1], {fbestRef: 1, settings: SETTINGS, seed: 1});
        other.tell(other.ask().map(() => 1));
        const state = other.state();
        other.destroy();
        await run(await create({state, log, settings: {maxIterations: 1}}));
        expect(messages).toContain('The previous optimization does not match these rules; starting afresh');
    });
});

async function advance(optimizer: Optimizer, generations: number): Promise<void> {
    for (let g = 0; g < generations && optimizer.stopReason === undefined; g++) {
        optimizer.tell(optimizer.ask().map(objective));
    }
}
